// Package l2tp runs an L2TP server (strongSwan IKEv1 PSK transport mode,
// xl2tpd and pppd) whose traffic enters Xray on the "l2tp" inbound tag.
package l2tp

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/config"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/tproxy"
)

const (
	// InboundTag is the Xray inbound tag L2TP traffic arrives on.
	InboundTag = "l2tp"
	// TproxyPort is the loopback port of that Xray inbound.
	TproxyPort = 62195

	filterChain     = "INFINIX_L2TP"
	chapSecretsPath = "/etc/ppp/chap-secrets"
	logLines        = 80
)

var redirect = tproxy.Redirect{
	Chain: "INFINIX_L2TP_TP", Iface: "ppp+", Subnet: subnetCIDR,
	Port: TproxyPort, Mark: "0x1167", Table: "167",
}

// Desired is the state the panel settings and clients ask for.
type Desired struct {
	Enable     bool
	Port       int
	PSK        string
	AllowPlain bool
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

// Dir holds the generated configs and the session files.
func Dir() string { return filepath.Join(config.GetDBFolderPath(), "l2tp") }

// Supported reports whether this host can run the server.
func Supported() bool { return runtime.GOOS == "linux" }

type proc struct {
	cmd  *exec.Cmd
	done chan struct{}
}

func (p *proc) running() bool {
	if p == nil {
		return false
	}
	select {
	case <-p.done:
		return false
	default:
		return true
	}
}

func (p *proc) stop() {
	if !p.running() {
		return
	}
	_ = p.cmd.Process.Signal(syscall.SIGTERM)
	select {
	case <-p.done:
	case <-time.After(5 * time.Second):
		_ = p.cmd.Process.Kill()
		<-p.done
	}
}

// Manager supervises charon and xl2tpd and meters the pppd sessions.
type Manager struct {
	mu      sync.Mutex
	charon  *proc
	xl2tpd  *proc
	conf    string
	lastErr string
	out     *lineBuffer
	users   map[string]User
	track   *tracker
	stopW   chan struct{}

	routesMu   sync.Mutex
	lastRoutes []tproxy.Match
}

// syncRoutes points sessions of users with an own outbound at its Xray inbound.
func (m *Manager) syncRoutes(users map[string]User) {
	m.routesMu.Lock()
	defer m.routesMu.Unlock()
	matches := userMatches(filepath.Join(Dir(), sessionsRel), users)
	if m.lastRoutes != nil && slices.Equal(matches, m.lastRoutes) {
		return
	}
	if err := redirect.SetUsers(matches); err != nil {
		logger.Warning("l2tp: per-user outbound redirect:", err)
		m.lastRoutes = nil
		return
	}
	m.lastRoutes = append([]tproxy.Match{}, matches...)
}

// watchSessions redirects new sessions within a second instead of the next job tick.
func (m *Manager) watchSessions(stop chan struct{}) {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	for {
		select {
		case <-stop:
			return
		case <-tick.C:
			m.mu.Lock()
			users, stopped := m.users, m.stopW != stop
			m.mu.Unlock()
			if !stopped {
				m.syncRoutes(users)
			}
		}
	}
}

var (
	mgr     *Manager
	mgrOnce sync.Once
)

// GetManager returns the process-wide manager.
func GetManager() *Manager {
	mgrOnce.Do(func() {
		mgr = &Manager{out: &lineBuffer{}, track: newTracker(filepath.Join(Dir(), sessionsRel), sysCounters)}
	})
	return mgr
}

type binaries struct{ charon, swanctl, xl2tpd, pppd string }

func findFirst(paths ...string) string {
	for _, p := range paths {
		if strings.HasPrefix(p, "/") {
			if st, err := os.Stat(p); err == nil && !st.IsDir() {
				return p
			}
			continue
		}
		if found, err := exec.LookPath(p); err == nil {
			return found
		}
	}
	return ""
}

func findBinaries() (binaries, error) {
	b := binaries{
		charon: findFirst("/usr/lib/ipsec/charon", "/usr/libexec/ipsec/charon",
			"/usr/libexec/strongswan/charon", "/usr/lib/strongswan/charon", "charon-systemd"),
		swanctl: findFirst("swanctl", "/usr/sbin/swanctl"),
		xl2tpd:  findFirst("xl2tpd", "/usr/sbin/xl2tpd"),
		pppd:    findFirst("pppd", "/usr/sbin/pppd"),
	}
	var missing []string
	for name, p := range map[string]string{"charon (strongswan)": b.charon, "swanctl": b.swanctl, "xl2tpd": b.xl2tpd, "pppd": b.pppd} {
		if p == "" {
			missing = append(missing, name)
		}
	}
	if len(missing) > 0 {
		return b, fmt.Errorf("missing %s: run `infinix update` or install strongswan, strongswan-swanctl, xl2tpd and ppp", strings.Join(missing, ", "))
	}
	return b, nil
}

// Status reports the server state and its recent log.
func (m *Manager) Status() Status {
	m.mu.Lock()
	defer m.mu.Unlock()
	_, binErr := findBinaries()
	return Status{
		Supported: Supported(),
		Installed: binErr == nil,
		Running:   m.charon.running() && m.xl2tpd.running(),
		Error:     m.lastErr,
		Log:       m.out.snapshot(),
	}
}

func writeFiles(dir string, files map[string]string, mode os.FileMode) error {
	for name, body := range files {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), mode); err != nil {
			return err
		}
	}
	return nil
}

func writeChapSecrets(users map[string]User) error {
	raw, err := os.ReadFile(chapSecretsPath)
	if errors.Is(err, os.ErrNotExist) && len(users) == 0 {
		return nil
	}
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	next := chapSecrets(string(raw), users)
	if next == string(raw) {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(chapSecretsPath), 0o755); err != nil {
		return err
	}
	tmp := chapSecretsPath + ".infinix"
	if err := os.WriteFile(tmp, []byte(next), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, chapSecretsPath)
}

// Reconcile starts, restarts or stops the server, syncs the logins and
// kicks the sessions they no longer allow.
func (m *Manager) Reconcile(d Desired) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !d.Enable || !Supported() {
		m.stopLocked()
		m.lastErr = ""
		if Supported() {
			_ = writeChapSecrets(nil)
		}
		return
	}
	bin, err := findBinaries()
	if err != nil {
		m.lastErr = err.Error()
		m.stopLocked()
		return
	}
	m.users = d.Users
	if err := writeChapSecrets(d.Users); err != nil {
		m.lastErr = "write " + chapSecretsPath + ": " + err.Error()
		logger.Warning("l2tp:", m.lastErr)
	}
	m.kickLocked()
	if m.stopW != nil {
		m.syncRoutes(d.Users)
	}
	dir := Dir()
	conf := strconv.Itoa(d.Port) + "\x00" + d.PSK + "\x00" + strconv.FormatBool(d.AllowPlain)
	if m.charon.running() && m.xl2tpd.running() && conf == m.conf {
		return
	}
	m.stopLocked()
	if err := m.startLocked(dir, bin, d); err != nil {
		m.lastErr = err.Error()
		logger.Warning("l2tp:", m.lastErr)
		m.stopLocked()
		return
	}
	m.conf = conf
	m.lastErr = ""
	m.routesMu.Lock()
	m.lastRoutes = nil
	m.routesMu.Unlock()
	if err := redirect.Setup(); err != nil {
		m.lastErr = "traffic redirect into Xray failed: " + err.Error()
		logger.Warning("l2tp:", m.lastErr)
	}
	m.stopW = make(chan struct{})
	go m.watchSessions(m.stopW)
	if err := setupFilter(d.Port, d.AllowPlain); err != nil {
		m.lastErr = "firewall rules failed: " + err.Error()
		logger.Warning("l2tp:", m.lastErr)
	}
	logger.Info("l2tp: server started on udp", d.Port)
}

func (m *Manager) startLocked(dir string, bin binaries, d Desired) error {
	if err := os.MkdirAll(filepath.Join(dir, sessionsRel), 0o700); err != nil {
		return fmt.Errorf("create %s: %w", dir, err)
	}
	if err := writeFiles(dir, map[string]string{
		"strongswan.conf": strongswanConf(dir),
		"swanctl.conf":    swanctlConf(d.Port, d.PSK),
		"xl2tpd.conf":     xl2tpdConf(dir, d.Port),
		"options.xl2tpd":  pppOptions(dir),
	}, 0o600); err != nil {
		return fmt.Errorf("write config: %w", err)
	}
	if err := writeFiles(dir, map[string]string{"ip-up": ipUpScript(dir), "ip-down": ipDownScript(dir)}, 0o700); err != nil {
		return fmt.Errorf("write scripts: %w", err)
	}
	killStale(filepath.Join(dir, "xl2tpd.pid"), "xl2tpd")
	vici := filepath.Join(dir, "charon.vici")
	_ = os.Remove(vici)

	charon := exec.CommandContext(context.Background(), bin.charon)
	charon.Env = append(os.Environ(), "STRONGSWAN_CONF="+filepath.Join(dir, "strongswan.conf"))
	var err error
	if m.charon, err = m.spawn("charon", charon); err != nil {
		return err
	}
	if err := m.loadSwanctl(bin.swanctl, dir, vici); err != nil {
		return err
	}
	control := filepath.Join(dir, "l2tp-control")
	_ = os.Remove(control)
	xl := exec.CommandContext(context.Background(), bin.xl2tpd, "-D", "-c", filepath.Join(dir, "xl2tpd.conf"),
		"-p", filepath.Join(dir, "xl2tpd.pid"), "-C", control)
	m.xl2tpd, err = m.spawn("xl2tpd", xl)
	return err
}

// loadSwanctl waits for charon's vici socket, then loads the PSK and policy.
func (m *Manager) loadSwanctl(swanctl, dir, vici string) error {
	deadline := time.Now().Add(10 * time.Second)
	for {
		if _, err := os.Stat(vici); err == nil {
			break
		}
		if !m.charon.running() {
			return errors.New("charon exited on start; see the log")
		}
		if time.Now().After(deadline) {
			return errors.New("charon did not open its control socket")
		}
		time.Sleep(200 * time.Millisecond)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, swanctl, "--load-all", "--noprompt",
		"--file", filepath.Join(dir, "swanctl.conf"), "--uri", "unix://"+vici).CombinedOutput()
	_, _ = m.out.Write(out)
	if err != nil {
		return fmt.Errorf("swanctl --load-all: %w", err)
	}
	return nil
}

func (m *Manager) spawn(name string, cmd *exec.Cmd) (*proc, error) {
	cmd.Stdout, cmd.Stderr = m.out, m.out
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("start %s: %w", name, err)
	}
	p := &proc{cmd: cmd, done: make(chan struct{})}
	go func() {
		err := cmd.Wait()
		close(p.done)
		logger.Warning("l2tp:", name, "exited:", err)
	}()
	return p, nil
}

// kickLocked hangs up the sessions the current logins no longer allow.
func (m *Manager) kickLocked() {
	for _, pid := range m.track.kickList(m.users) {
		raw, err := os.ReadFile(fmt.Sprintf("/proc/%d/comm", pid))
		if err != nil || strings.TrimSpace(string(raw)) != "pppd" {
			continue
		}
		terminate(pid)
	}
}

// CollectTraffic returns each client's bytes since the last call and the
// emails with a live session.
func (m *Manager) CollectTraffic() ([]Traffic, []string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.users == nil {
		return nil, nil
	}
	deltas := m.track.poll(func(user string) string { return m.users[user].Email })
	return deltas, m.track.online()
}

func (m *Manager) stopLocked() {
	if m.xl2tpd != nil || m.charon != nil {
		m.xl2tpd.stop()
		m.charon.stop()
		redirect.Teardown()
		teardownFilter()
	}
	if m.stopW != nil {
		close(m.stopW)
		m.stopW = nil
	}
	m.xl2tpd, m.charon, m.conf = nil, nil, ""
}

// StopAll stops the server; used on panel shutdown.
func (m *Manager) StopAll() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.stopLocked()
}

// killStale stops a process a crashed panel left behind.
func killStale(pidFile, comm string) {
	raw, err := os.ReadFile(pidFile)
	if err != nil {
		return
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(raw)))
	if err != nil || pid <= 1 {
		return
	}
	c, err := os.ReadFile(fmt.Sprintf("/proc/%d/comm", pid))
	if err != nil || !strings.HasPrefix(strings.TrimSpace(string(c)), comm) {
		return
	}
	terminate(pid)
	time.Sleep(500 * time.Millisecond)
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

// setupFilter opens IKE/NAT-T/ESP and the L2TP port; plain (non-IPsec)
// L2TP is dropped unless allowed.
func setupFilter(port int, allowPlain bool) error {
	teardownFilter()
	p := strconv.Itoa(port)
	plain := "DROP"
	if allowPlain {
		plain = "ACCEPT"
	}
	steps := [][]string{
		{"-N", filterChain},
		{"-A", filterChain, "-p", "udp", "--dport", "500", "-j", "ACCEPT"},
		{"-A", filterChain, "-p", "udp", "--dport", "4500", "-j", "ACCEPT"},
		{"-A", filterChain, "-p", "esp", "-j", "ACCEPT"},
		{"-A", filterChain, "-p", "udp", "--dport", p, "-m", "policy", "--dir", "in", "--pol", "ipsec", "-j", "ACCEPT"},
		{"-A", filterChain, "-p", "udp", "--dport", p, "-j", plain},
		{"-I", "INPUT", "1", "-j", filterChain},
	}
	var errs []error
	for _, s := range steps {
		if err := run("iptables", s...); err != nil {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

func teardownFilter() {
	_ = run("iptables", "-D", "INPUT", "-j", filterChain)
	_ = run("iptables", "-F", filterChain)
	_ = run("iptables", "-X", filterChain)
}

// lineBuffer keeps the last lines the server processes printed.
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

func terminate(pid int) {
	if p, err := os.FindProcess(pid); err == nil {
		_ = p.Signal(syscall.SIGTERM)
	}
}
