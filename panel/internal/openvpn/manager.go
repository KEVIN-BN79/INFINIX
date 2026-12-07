package openvpn

import (
	"bytes"
	"errors"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
)

const (
	// InboundTag is the Xray inbound tag OpenVPN traffic arrives on.
	InboundTag = "openvpn"
	// TproxyPort is the loopback port of that Xray inbound.
	TproxyPort = 62194

	tunDevice   = "ixovpn0"
	subnet      = "10.66.0.0"
	subnetMask  = "255.255.0.0"
	subnetCIDR  = "10.66.0.0/16"
	chain       = "INFINIX_OVPN"
	routeTable  = "166"
	fwmark      = "0x1166"
	mgmtSockRel = "mgmt.sock"
)

// Desired is the state the panel settings and clients ask for.
type Desired struct {
	Enable bool
	Port   int
	Proto  string
	// CNs are the certificate common names allowed to connect.
	CNs []string
}

// Manager supervises one openvpn process.
type Manager struct {
	mu        sync.Mutex
	cmd       *exec.Cmd
	done      chan struct{}
	conf      string
	warnedBin bool
}

var (
	mgr     *Manager
	mgrOnce sync.Once
)

// GetManager returns the process-wide manager.
func GetManager() *Manager {
	mgrOnce.Do(func() { mgr = &Manager{} })
	return mgr
}

// Supported reports whether this host can run the server.
func Supported() bool { return runtime.GOOS == "linux" }

func serverConf(d Desired) string {
	proto := "udp"
	if d.Proto == "tcp" {
		proto = "tcp"
	}
	var b strings.Builder
	fmt.Fprintf(&b, "port %d\nproto %s\ndev %s\ndev-type tun\ntopology subnet\n", d.Port, proto, tunDevice)
	fmt.Fprintf(&b, "server %s %s\n", subnet, subnetMask)
	b.WriteString(`ca ca.crt
cert server.crt
key server.key
dh none
ecdh-curve prime256v1
tls-crypt tc.key
tls-version-min 1.2
auth SHA256
data-ciphers AES-128-GCM:AES-256-GCM:CHACHA20-POLY1305
remote-cert-tls client
client-config-dir ccd
ccd-exclusive
duplicate-cn
keepalive 10 60
persist-key
persist-tun
push "redirect-gateway def1 bypass-dhcp"
push "dhcp-option DNS 1.1.1.1"
push "dhcp-option DNS 8.8.8.8"
push "block-outside-dns"
management mgmt.sock unix
verb 3
`)
	if proto == "udp" {
		b.WriteString("explicit-exit-notify 1\n")
	}
	return b.String()
}

// Reconcile starts, restarts or stops the server and syncs the allowed clients.
func (m *Manager) Reconcile(d Desired) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !d.Enable || !Supported() {
		m.stopLocked()
		return
	}
	bin, err := exec.LookPath("openvpn")
	if err != nil {
		if !m.warnedBin {
			logger.Warning("openvpn: binary not found; install it with `apt install openvpn`")
			m.warnedBin = true
		}
		m.stopLocked()
		return
	}
	m.warnedBin = false
	dir := Dir()
	if err := EnsurePKI(dir); err != nil {
		logger.Warning("openvpn: create certificates failed:", err)
		return
	}
	if err := syncCCD(dir, d.CNs); err != nil {
		logger.Warning("openvpn: sync clients failed:", err)
	}
	conf := serverConf(d)
	if m.runningLocked() && conf == m.conf {
		return
	}
	m.stopLocked()
	if err := os.WriteFile(filepath.Join(dir, "server.conf"), []byte(conf), 0o600); err != nil {
		logger.Warning("openvpn: write config failed:", err)
		return
	}
	killStale(dir)
	cmd := exec.Command(bin, "--cd", dir, "--config", "server.conf", "--writepid", "openvpn.pid")
	var out bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &out
	if err := cmd.Start(); err != nil {
		logger.Warning("openvpn: start failed:", err)
		return
	}
	done := make(chan struct{})
	m.cmd, m.done, m.conf = cmd, done, conf
	go func() {
		err := cmd.Wait()
		close(done)
		tail := out.String()
		if len(tail) > 2000 {
			tail = tail[len(tail)-2000:]
		}
		logger.Warning("openvpn: process exited:", err, "\n", tail)
	}()
	if err := setupRedirect(); err != nil {
		logger.Warning("openvpn: traffic redirect setup failed:", err)
	}
	logger.Info("openvpn: server started on", d.Proto, d.Port)
}

func (m *Manager) runningLocked() bool {
	if m.cmd == nil {
		return false
	}
	select {
	case <-m.done:
		return false
	default:
		return true
	}
}

func (m *Manager) stopLocked() {
	if m.runningLocked() {
		_ = m.cmd.Process.Kill()
		select {
		case <-m.done:
		case <-time.After(5 * time.Second):
		}
	}
	if m.cmd != nil {
		teardownRedirect()
	}
	m.cmd, m.done, m.conf = nil, nil, ""
}

// StopAll stops the server; used on panel shutdown.
func (m *Manager) StopAll() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.stopLocked()
}

// killStale stops an openvpn left behind by a crashed panel.
func killStale(dir string) {
	raw, err := os.ReadFile(filepath.Join(dir, "openvpn.pid"))
	if err != nil {
		return
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(raw)))
	if err != nil || pid <= 1 {
		return
	}
	comm, err := os.ReadFile(fmt.Sprintf("/proc/%d/comm", pid))
	if err != nil || strings.TrimSpace(string(comm)) != "openvpn" {
		return
	}
	if p, err := os.FindProcess(pid); err == nil {
		_ = p.Kill()
		time.Sleep(500 * time.Millisecond)
	}
}

// syncCCD writes one empty ccd file per allowed CN (ccd-exclusive rejects the
// rest) and disconnects clients that lost access.
func syncCCD(dir string, cns []string) error {
	ccd := filepath.Join(dir, "ccd")
	if err := os.MkdirAll(ccd, 0o700); err != nil {
		return err
	}
	want := make(map[string]bool, len(cns))
	for _, cn := range cns {
		want[cn] = true
		path := filepath.Join(ccd, cn)
		if !fileExists(path) {
			if err := os.WriteFile(path, nil, 0o600); err != nil {
				return err
			}
		}
	}
	entries, err := os.ReadDir(ccd)
	if err != nil {
		return err
	}
	for _, e := range entries {
		if want[e.Name()] {
			continue
		}
		_ = os.Remove(filepath.Join(ccd, e.Name()))
		killClient(dir, e.Name())
	}
	return nil
}

func killClient(dir, cn string) {
	conn, err := net.DialTimeout("unix", filepath.Join(dir, mgmtSockRel), 2*time.Second)
	if err != nil {
		return
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(2 * time.Second))
	_, _ = conn.Write([]byte("kill " + cn + "\nquit\n"))
	buf := make([]byte, 512)
	_, _ = conn.Read(buf)
}

func run(name string, args ...string) error {
	out, err := exec.Command(name, args...).CombinedOutput()
	if err != nil {
		return fmt.Errorf("%s %s: %v: %s", name, strings.Join(args, " "), err, strings.TrimSpace(string(out)))
	}
	return nil
}

// setupRedirect sends every TCP/UDP packet from the tunnel into Xray's
// loopback TPROXY inbound, so the panel's routing picks the outbound.
func setupRedirect() error {
	teardownRedirect()
	port := strconv.Itoa(TproxyPort)
	steps := [][]string{
		{"iptables", "-t", "mangle", "-N", chain},
		{"iptables", "-t", "mangle", "-A", chain, "-d", subnetCIDR, "-j", "RETURN"},
		{"iptables", "-t", "mangle", "-A", chain, "-p", "tcp", "-j", "TPROXY", "--on-ip", "127.0.0.1", "--on-port", port, "--tproxy-mark", fwmark},
		{"iptables", "-t", "mangle", "-A", chain, "-p", "udp", "-j", "TPROXY", "--on-ip", "127.0.0.1", "--on-port", port, "--tproxy-mark", fwmark},
		{"iptables", "-t", "mangle", "-A", "PREROUTING", "-i", tunDevice, "-j", chain},
		{"ip", "rule", "add", "fwmark", fwmark, "lookup", routeTable},
		{"ip", "route", "add", "local", "0.0.0.0/0", "dev", "lo", "table", routeTable},
	}
	var errs []error
	for _, s := range steps {
		if err := run(s[0], s[1:]...); err != nil {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

func teardownRedirect() {
	_ = run("iptables", "-t", "mangle", "-D", "PREROUTING", "-i", tunDevice, "-j", chain)
	_ = run("iptables", "-t", "mangle", "-F", chain)
	_ = run("iptables", "-t", "mangle", "-X", chain)
	_ = run("ip", "rule", "del", "fwmark", fwmark, "lookup", routeTable)
	_ = run("ip", "route", "del", "local", "0.0.0.0/0", "dev", "lo", "table", routeTable)
}
