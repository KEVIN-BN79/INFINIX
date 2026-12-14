package openvpn

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/tproxy"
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
	logLines    = 60
)

// Desired is the state the panel settings and clients ask for.
type Desired struct {
	Enable bool
	Port   int
	Proto  string
	// Users are the allowed logins, by username.
	Users map[string]User
}

// Status is what the panel shows about the server.
type Status struct {
	Supported bool     `json:"supported"`
	Installed bool     `json:"installed"`
	Running   bool     `json:"running"`
	Error     string   `json:"error"`
	Log       []string `json:"log"`
}

// Manager supervises one openvpn process.
type Manager struct {
	mu      sync.Mutex
	cmd     *exec.Cmd
	done    chan struct{}
	conf    string
	lastErr string
	out     *lineBuffer
	auth    *authServer
	// OnDevice persists a device (MAC) a user registered on first login.
	OnDevice func(email, hw string)

	routesMu   sync.Mutex
	lastRoutes []tproxy.Match
	// listenRule is the INPUT rule that accepts the server port while it runs.
	listenRule []string
}

// syncRoutes points sessions of users with an own outbound at its Xray inbound.
func (m *Manager) syncRoutes(auth *authServer) {
	m.routesMu.Lock()
	defer m.routesMu.Unlock()
	matches := auth.matches()
	if m.lastRoutes != nil && slices.Equal(matches, m.lastRoutes) {
		return
	}
	if err := redirect.SetUsers(matches); err != nil {
		logger.Warning("openvpn: per-user outbound redirect:", err)
		m.lastRoutes = nil
		return
	}
	m.lastRoutes = append([]tproxy.Match{}, matches...)
}

var (
	mgr     *Manager
	mgrOnce sync.Once
)

// GetManager returns the process-wide manager.
func GetManager() *Manager {
	mgrOnce.Do(func() { mgr = &Manager{out: &lineBuffer{}} })
	return mgr
}

// Supported reports whether this host can run the server.
func Supported() bool { return runtime.GOOS == "linux" }

// lineBuffer keeps the last lines the openvpn process printed.
type lineBuffer struct {
	mu      sync.Mutex
	partial string
	lines   []string
}

func (b *lineBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	parts := strings.Split(b.partial+string(p), "\n")
	b.partial = parts[len(parts)-1]
	for _, l := range parts[:len(parts)-1] {
		if l = strings.TrimRight(l, "\r"); l != "" {
			b.lines = append(b.lines, l)
		}
	}
	if len(b.lines) > logLines {
		b.lines = append([]string(nil), b.lines[len(b.lines)-logLines:]...)
	}
	return len(p), nil
}

func (b *lineBuffer) snapshot() []string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return append([]string(nil), b.lines...)
}

func serverProto(proto string) string {
	if proto == "tcp" {
		return "tcp"
	}
	return "udp"
}

func serverConf(d Desired) string {
	proto := serverProto(d.Proto)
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
verify-client-cert none
username-as-common-name
`)
	b.WriteString(`duplicate-cn
max-clients 16384
keepalive 10 60
persist-key
persist-tun
push "redirect-gateway def1 bypass-dhcp"
push "dhcp-option DNS 1.1.1.1"
push "dhcp-option DNS 8.8.8.8"
push "block-outside-dns"
push "block-ipv6"
management mgmt.sock unix
management-client-auth
verb 3
`)
	if proto == "udp" {
		b.WriteString("explicit-exit-notify 1\n")
	}
	return b.String()
}

// Status reports the server state and its recent log.
func (m *Manager) Status() Status {
	m.mu.Lock()
	defer m.mu.Unlock()
	_, binErr := exec.LookPath("openvpn")
	return Status{
		Supported: Supported(),
		Installed: binErr == nil,
		Running:   m.runningLocked(),
		Error:     m.lastErr,
		Log:       m.out.snapshot(),
	}
}

// Reconcile starts, restarts or stops the server and syncs the allowed users.
func (m *Manager) Reconcile(d Desired) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !d.Enable || !Supported() {
		m.stopLocked()
		m.lastErr = ""
		return
	}
	bin, err := exec.LookPath("openvpn")
	if err != nil {
		m.lastErr = "openvpn is not installed: run `apt install openvpn` (or `infinix update`)"
		m.stopLocked()
		return
	}
	dir := Dir()
	if err := EnsurePKI(dir); err != nil {
		m.lastErr = "create certificates: " + err.Error()
		logger.Warning("openvpn:", m.lastErr)
		return
	}
	if m.auth != nil {
		m.auth.setUsers(d.Users)
		m.syncRoutes(m.auth)
	}
	conf := serverConf(d)
	if m.runningLocked() && conf == m.conf {
		return
	}
	m.stopLocked()
	if err := os.WriteFile(filepath.Join(dir, "server.conf"), []byte(conf), 0o600); err != nil {
		m.lastErr = "write server.conf: " + err.Error()
		return
	}
	killStale(dir)
	cmd := exec.CommandContext(context.Background(), bin, "--cd", dir, "--config", "server.conf", "--writepid", "openvpn.pid")
	cmd.Stdout, cmd.Stderr = m.out, m.out
	if err := cmd.Start(); err != nil {
		m.lastErr = "start openvpn: " + err.Error()
		return
	}
	done := make(chan struct{})
	m.cmd, m.done, m.conf = cmd, done, conf
	auth := newAuthServer()
	auth.onDevice = m.OnDevice
	auth.onRoutes = func() { m.syncRoutes(auth) }
	auth.setUsers(d.Users)
	m.auth = auth
	go m.auth.serve(dir, done)
	go func() {
		err := cmd.Wait()
		close(done)
		logger.Warning("openvpn: process exited:", err)
	}()
	m.routesMu.Lock()
	m.lastRoutes = nil
	m.routesMu.Unlock()
	m.lastErr = ""
	if err := m.openListenPort(d); err != nil {
		m.lastErr = "open the server port in iptables: " + err.Error()
		logger.Warning("openvpn:", m.lastErr)
	}
	if err := redirect.Setup(); err != nil {
		m.lastErr = "traffic redirect into Xray failed: " + err.Error()
		logger.Warning("openvpn:", m.lastErr)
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
		redirect.Teardown()
	}
	m.closeListenPort()
	m.cmd, m.done, m.conf, m.auth = nil, nil, "", nil
}

// CollectTraffic returns each client's bytes since the last call and the
// emails with a live session.
func (m *Manager) CollectTraffic() ([]Traffic, []string) {
	m.mu.Lock()
	auth := m.auth
	m.mu.Unlock()
	if auth == nil {
		return nil, nil
	}
	return auth.collect()
}

// StopAll stops the server; used on panel shutdown.
func (m *Manager) StopAll() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.stopLocked()
}

var iptables = func(args ...string) error { return run("iptables", args...) }

// openListenPort accepts the server port ahead of a host DROP or ufw deny, as L2TP
// does; a rule a crashed panel left behind is deleted first so none pile up.
func (m *Manager) openListenPort(d Desired) error {
	m.closeListenPort()
	rule := []string{
		"INPUT", "-p", serverProto(d.Proto), "--dport", strconv.Itoa(d.Port),
		"-m", "comment", "--comment", "infinix-openvpn", "-j", "ACCEPT",
	}
	_ = iptables(append([]string{"-D"}, rule...)...)
	if err := iptables(append([]string{"-I", rule[0], "1"}, rule[1:]...)...); err != nil {
		return err
	}
	m.listenRule = rule
	return nil
}

func (m *Manager) closeListenPort() {
	if m.listenRule != nil {
		_ = iptables(append([]string{"-D"}, m.listenRule...)...)
		m.listenRule = nil
	}
}

func run(name string, args ...string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, name, args...).CombinedOutput()
	if err != nil {
		return fmt.Errorf("%s %s: %w: %s", name, strings.Join(args, " "), err, strings.TrimSpace(string(out)))
	}
	return nil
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

// redirect sends the tunnel's traffic into the "openvpn" Xray inbound.
var redirect = tproxy.Redirect{
	Chain: chain, Iface: tunDevice, Subnet: subnetCIDR,
	Port: TproxyPort, Mark: fwmark, Table: routeTable,
}
