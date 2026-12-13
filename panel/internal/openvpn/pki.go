// Package openvpn runs an OpenVPN server next to Xray. Clients connect with a
// certificate the panel issues (one per client email); their traffic is
// redirected with TPROXY into a loopback Xray inbound tagged "openvpn", so the
// panel's routing rules and outbounds decide where it goes.
package openvpn

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/hex"
	"encoding/pem"
	"errors"
	"fmt"
	"math/big"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/config"
)

// Dir is where the server keeps its PKI, config and client-config-dir.
func Dir() string {
	return filepath.Join(config.GetDBFolderPath(), "openvpn")
}

const certValidity = 20 * 365 * 24 * time.Hour

func serial() (*big.Int, error) {
	return rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 120))
}

func writePEM(path, kind string, der []byte) error {
	return os.WriteFile(path, pem.EncodeToMemory(&pem.Block{Type: kind, Bytes: der}), 0o600)
}

func newKey() (*ecdsa.PrivateKey, []byte, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, nil, err
	}
	der, err := x509.MarshalECPrivateKey(key)
	return key, der, err
}

func fileExists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

// pkiFiles are the PKI files a customer's profile and the server depend on.
var pkiFiles = []string{"ca.crt", "ca.key", "server.crt", "server.key", "tc.key"}

// PKILoad and PKISave mirror the PKI into the panel database, so a database backup
// (and a migration to a new server) keeps the CA: every profile already in a customer's
// hands stays valid. Nil means no mirror.
var (
	PKILoad func() map[string]string
	PKISave func(map[string]string)
)

// syncPKIFromStore makes the stored copy authoritative: a restored database brings its CA
// with it, even onto a server that already generated its own.
func syncPKIFromStore(dir string) {
	if PKILoad == nil {
		return
	}
	stored := PKILoad()
	if stored["ca.crt"] == "" || stored["ca.key"] == "" {
		return
	}
	if cur, err := os.ReadFile(filepath.Join(dir, "ca.crt")); err == nil && string(cur) == stored["ca.crt"] {
		return
	}
	for _, name := range pkiFiles {
		if body := stored[name]; body != "" {
			_ = os.WriteFile(filepath.Join(dir, name), []byte(body), 0o600)
		}
	}
}

// savePKIToStore records the PKI files when they differ from the stored copy.
func savePKIToStore(dir string) {
	if PKISave == nil {
		return
	}
	cur := map[string]string{}
	for _, name := range pkiFiles {
		if raw, err := os.ReadFile(filepath.Join(dir, name)); err == nil {
			cur[name] = string(raw)
		}
	}
	if PKILoad != nil {
		old := PKILoad()
		same := len(old) == len(cur)
		for k, v := range cur {
			same = same && old[k] == v
		}
		if same {
			return
		}
	}
	PKISave(cur)
}

var pkiSynced sync.Map

// EnsurePKI creates the CA, server certificate and tls-crypt key once.
func EnsurePKI(dir string) error {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	// The store is read and written once per process and directory: every profile download
	// goes through here, and a database read per request does not scale.
	if _, done := pkiSynced.Load(dir); !done {
		syncPKIFromStore(dir)
		defer func() {
			savePKIToStore(dir)
			pkiSynced.Store(dir, true)
		}()
	}
	caCrt, caKey := filepath.Join(dir, "ca.crt"), filepath.Join(dir, "ca.key")
	if !fileExists(caCrt) || !fileExists(caKey) {
		key, der, err := newKey()
		if err != nil {
			return err
		}
		sn, err := serial()
		if err != nil {
			return err
		}
		tmpl := &x509.Certificate{
			SerialNumber:          sn,
			Subject:               pkix.Name{CommonName: "INFINIX OpenVPN CA"},
			NotBefore:             time.Now().Add(-time.Hour),
			NotAfter:              time.Now().Add(certValidity),
			KeyUsage:              x509.KeyUsageCertSign | x509.KeyUsageCRLSign,
			BasicConstraintsValid: true,
			IsCA:                  true,
		}
		cert, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
		if err != nil {
			return err
		}
		if err := writePEM(caKey, "EC PRIVATE KEY", der); err != nil {
			return err
		}
		if err := writePEM(caCrt, "CERTIFICATE", cert); err != nil {
			return err
		}
		// A new CA invalidates the old server certificate.
		_ = os.Remove(filepath.Join(dir, "server.crt"))
	}
	if !fileExists(filepath.Join(dir, "server.crt")) || !fileExists(filepath.Join(dir, "server.key")) {
		crt, key, err := issue(dir, "server", true)
		if err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(dir, "server.key"), key, 0o600); err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(dir, "server.crt"), crt, 0o600); err != nil {
			return err
		}
	}
	tc := filepath.Join(dir, "tc.key")
	if !fileExists(tc) {
		buf := make([]byte, 256)
		if _, err := rand.Read(buf); err != nil {
			return err
		}
		var b strings.Builder
		b.WriteString("-----BEGIN OpenVPN Static key V1-----\n")
		h := hex.EncodeToString(buf)
		for i := 0; i < len(h); i += 32 {
			b.WriteString(h[i:i+32] + "\n")
		}
		b.WriteString("-----END OpenVPN Static key V1-----\n")
		if err := os.WriteFile(tc, []byte(b.String()), 0o600); err != nil {
			return err
		}
	}
	return nil
}

func loadCA(dir string) (*x509.Certificate, *ecdsa.PrivateKey, error) {
	crtPEM, err := os.ReadFile(filepath.Join(dir, "ca.crt"))
	if err != nil {
		return nil, nil, err
	}
	keyPEM, err := os.ReadFile(filepath.Join(dir, "ca.key"))
	if err != nil {
		return nil, nil, err
	}
	cb, _ := pem.Decode(crtPEM)
	kb, _ := pem.Decode(keyPEM)
	if cb == nil || kb == nil {
		return nil, nil, errors.New("openvpn: CA files are not PEM")
	}
	cert, err := x509.ParseCertificate(cb.Bytes)
	if err != nil {
		return nil, nil, err
	}
	key, err := x509.ParseECPrivateKey(kb.Bytes)
	if err != nil {
		return nil, nil, err
	}
	return cert, key, nil
}

// issue signs a new leaf certificate and returns (cert PEM, key PEM).
func issue(dir, cn string, server bool) ([]byte, []byte, error) {
	ca, caKey, err := loadCA(dir)
	if err != nil {
		return nil, nil, err
	}
	key, der, err := newKey()
	if err != nil {
		return nil, nil, err
	}
	sn, err := serial()
	if err != nil {
		return nil, nil, err
	}
	usage := x509.ExtKeyUsageClientAuth
	if server {
		usage = x509.ExtKeyUsageServerAuth
	}
	tmpl := &x509.Certificate{
		SerialNumber: sn,
		Subject:      pkix.Name{CommonName: cn},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(certValidity),
		KeyUsage:     x509.KeyUsageDigitalSignature | x509.KeyUsageKeyAgreement,
		ExtKeyUsage:  []x509.ExtKeyUsage{usage},
	}
	cert, err := x509.CreateCertificate(rand.Reader, tmpl, ca, &key.PublicKey, caKey)
	if err != nil {
		return nil, nil, err
	}
	return pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: cert}),
		pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: der}), nil
}

// ClientProfile builds the .ovpn file. Clients log in with their own
// username and password, so the file is the same for every client.
func ClientProfile(host string, port int, proto string) (string, error) {
	dir := Dir()
	if err := EnsurePKI(dir); err != nil {
		return "", err
	}
	ca, err := os.ReadFile(filepath.Join(dir, "ca.crt"))
	if err != nil {
		return "", err
	}
	tc, err := os.ReadFile(filepath.Join(dir, "tc.key"))
	if err != nil {
		return "", err
	}
	if proto != "tcp" {
		proto = "udp"
	}
	return fmt.Sprintf(`client
dev tun
proto %s
remote %s %d
resolv-retry infinite
nobind
persist-key
persist-tun
auth-user-pass
auth-nocache
push-peer-info
remote-cert-tls server
auth SHA256
cipher AES-128-GCM
data-ciphers AES-128-GCM:AES-256-GCM:CHACHA20-POLY1305
verb 3
<ca>
%s</ca>
<tls-crypt>
%s</tls-crypt>
`, proto, host, port, ca, tc), nil
}
