package openvpn

import (
	"bufio"
	"cmp"
	"context"
	"crypto/subtle"
	"fmt"
	"io"
	"net"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/tproxy"
)

// User is one client allowed to log in.
type User struct {
	Email    string
	Password string
	// LimitIP caps the sessions connected at once; 0 = no limit.
	LimitIP int
	// LimitDevices caps the distinct devices (MAC addresses); 0 = no limit.
	LimitDevices int
	// Devices are the MAC addresses already registered for this user.
	Devices []string
	// Port is the Xray inbound of the user's own outbound; 0 = the server's.
	Port int
}

type session struct {
	user  string
	email string
	ip    string
	hw    string
	seq   uint64
	vip   string // tunnel address
	// in and out are the byte counters last reported for this session.
	in, out int64
}

// Traffic is the bytes one client moved since the last collect.
type Traffic struct {
	Email    string
	Up, Down int64
}

// authServer answers OpenVPN's management-client-auth requests, so the
// panel decides every login with the user's current limits.
type authServer struct {
	mu       sync.Mutex
	users    map[string]User
	sessions map[string]session // by client id
	seq      uint64
	pending  map[string]Traffic // by email, until collected
	conn     net.Conn
	// onDevice persists a newly registered device of a user.
	onDevice func(email, hw string)
	// onRoutes runs when the per-session redirects may have changed.
	onRoutes func()
}

// matches returns the redirects of live sessions whose user has an own outbound.
func (a *authServer) matches() []tproxy.Match {
	a.mu.Lock()
	defer a.mu.Unlock()
	var out []tproxy.Match
	for _, s := range a.sessions {
		if p := a.users[s.user].Port; p > 0 && s.vip != "" {
			out = append(out, tproxy.Match{Src: s.vip, Port: p})
		}
	}
	slices.SortFunc(out, func(x, y tproxy.Match) int { return strings.Compare(x.Src, y.Src) })
	return out
}

func (a *authServer) setAddressLocked(cid, vip string) {
	if s, ok := a.sessions[cid]; ok && vip != "" && s.vip != vip {
		s.vip = vip
		a.sessions[cid] = s
		a.routesChangedLocked()
	}
}

func (a *authServer) routesChangedLocked() {
	if a.onRoutes != nil {
		go a.onRoutes()
	}
}

func newAuthServer() *authServer {
	return &authServer{sessions: map[string]session{}, pending: map[string]Traffic{}}
}

// setUsers replaces the allowed logins and kicks sessions they no longer allow.
func (a *authServer) setUsers(users map[string]User) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.users = users
	for _, cid := range a.kickListLocked(users) {
		a.sendLocked(fmt.Sprintf("client-kill %s\n", cid))
	}
}

// kickListLocked returns the sessions of removed users, and the newest
// sessions of users over their session limit.
func (a *authServer) kickListLocked(users map[string]User) []string {
	byUser := map[string][]string{}
	var kick []string
	for cid, s := range a.sessions {
		if _, ok := users[s.user]; !ok {
			kick = append(kick, cid)
			continue
		}
		byUser[s.user] = append(byUser[s.user], cid)
	}
	for name, cids := range byUser {
		limit := users[name].LimitIP
		if limit <= 0 || len(cids) <= limit {
			continue
		}
		slices.SortFunc(cids, func(x, y string) int { return cmp.Compare(a.sessions[x].seq, a.sessions[y].seq) })
		kick = append(kick, cids[limit:]...)
	}
	return kick
}

// countLocked folds a session's cumulative byte counters into the pending deltas.
func (a *authServer) countLocked(cid string, in, out int64) {
	s, ok := a.sessions[cid]
	if !ok {
		return
	}
	t := a.pending[s.email]
	t.Email = s.email
	t.Up += max(in-s.in, 0)
	t.Down += max(out-s.out, 0)
	a.pending[s.email] = t
	s.in, s.out = max(in, s.in), max(out, s.out)
	a.sessions[cid] = s
}

// collect returns the traffic since the last call and the emails online now.
func (a *authServer) collect() ([]Traffic, []string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	out := make([]Traffic, 0, len(a.pending))
	for _, t := range a.pending {
		if t.Up > 0 || t.Down > 0 {
			out = append(out, t)
		}
	}
	a.pending = map[string]Traffic{}
	seen := map[string]bool{}
	var online []string
	for _, s := range a.sessions {
		if !seen[s.email] {
			seen[s.email] = true
			online = append(online, s.email)
		}
	}
	return out, online
}

func (a *authServer) sendLocked(cmd string) {
	if a.conn == nil {
		return
	}
	_ = a.conn.SetWriteDeadline(time.Now().Add(3 * time.Second))
	if _, err := a.conn.Write([]byte(cmd)); err != nil {
		logger.Warning("openvpn: management write failed:", err)
	}
}

// serve connects to the management socket and handles events until done closes.
func (a *authServer) serve(dir string, done <-chan struct{}) {
	sock := filepath.Join(dir, mgmtSockRel)
	for {
		select {
		case <-done:
			return
		default:
		}
		conn, err := (&net.Dialer{Timeout: 2 * time.Second}).DialContext(context.Background(), "unix", sock)
		if err != nil {
			time.Sleep(500 * time.Millisecond)
			continue
		}
		a.mu.Lock()
		a.conn = conn
		a.sessions = map[string]session{}
		a.sendLocked("bytecount 5\n")
		a.mu.Unlock()
		a.read(conn)
		a.mu.Lock()
		a.conn = nil
		a.mu.Unlock()
		_ = conn.Close()
	}
}

func (a *authServer) read(conn io.Reader) {
	sc := bufio.NewScanner(conn)
	sc.Buffer(make([]byte, 64*1024), 1024*1024)
	var event string
	var args []string
	env := map[string]string{}
	for sc.Scan() {
		line := strings.TrimRight(sc.Text(), "\r")
		if body, ok := strings.CutPrefix(line, ">BYTECOUNT_CLI:"); ok {
			if f := strings.Split(body, ","); len(f) == 3 {
				in, _ := strconv.ParseInt(f[1], 10, 64)
				out, _ := strconv.ParseInt(f[2], 10, 64)
				a.mu.Lock()
				a.countLocked(f[0], in, out)
				a.mu.Unlock()
			}
			continue
		}
		if !strings.HasPrefix(line, ">CLIENT:") {
			continue
		}
		body := strings.TrimPrefix(line, ">CLIENT:")
		if addr, ok := strings.CutPrefix(body, "ADDRESS,"); ok {
			// ADDRESS carries no ENV block: cid,addr,primary.
			if f := strings.Split(addr, ","); len(f) >= 2 {
				a.mu.Lock()
				a.setAddressLocked(f[0], f[1])
				a.mu.Unlock()
			}
			continue
		}
		if strings.HasPrefix(body, "ENV,") {
			kv := strings.TrimPrefix(body, "ENV,")
			if kv != "END" {
				if k, v, ok := strings.Cut(kv, "="); ok {
					env[k] = v
				}
				continue
			}
			a.handle(event, args, env)
			event, args, env = "", nil, map[string]string{}
			continue
		}
		parts := strings.Split(body, ",")
		event, args = parts[0], parts[1:]
	}
}

func (a *authServer) handle(event string, args []string, env map[string]string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	switch event {
	case "CONNECT", "REAUTH":
		if len(args) < 2 {
			return
		}
		cid, kid := args[0], args[1]
		if reason := a.authorizeLocked(cid, env); reason != "" {
			logger.Info("openvpn: login refused for", env["username"], "-", reason)
			a.sendLocked(fmt.Sprintf("client-deny %s %s %q %q\n", cid, kid, reason, reason))
			return
		}
		a.sendLocked(fmt.Sprintf("client-auth-nt %s %s\n", cid, kid))
	case "ESTABLISHED":
		// The pool address is learned before this event, so ADDRESS never reports it.
		if len(args) >= 1 {
			a.setAddressLocked(args[0], env["ifconfig_pool_remote_ip"])
		}
	case "DISCONNECT":
		if len(args) >= 1 {
			if in, err := strconv.ParseInt(env["bytes_received"], 10, 64); err == nil {
				out, _ := strconv.ParseInt(env["bytes_sent"], 10, 64)
				a.countLocked(args[0], in, out)
			}
			if a.sessions[args[0]].vip != "" {
				a.routesChangedLocked()
			}
			delete(a.sessions, args[0])
		}
	}
}

// authorizeLocked returns "" to allow the login, or why it is refused.
func (a *authServer) authorizeLocked(cid string, env map[string]string) string {
	name, pass := env["username"], env["password"]
	u, ok := a.users[name]
	if !ok || subtle.ConstantTimeCompare([]byte(u.Password), []byte(pass)) != 1 {
		return "wrong username or password"
	}
	ip := env["untrusted_ip"]
	if ip == "" {
		ip = env["untrusted_ip6"]
	}
	hw := strings.ToLower(env["IV_HWADDR"])
	others := 0
	for id, s := range a.sessions {
		if s.user == name && id != cid {
			others++
		}
	}
	if u.LimitIP > 0 && others >= u.LimitIP {
		return "IP limit reached"
	}
	if u.LimitDevices > 0 {
		if hw == "" {
			// No MAC sent: hold the device limit as a cap on sessions.
			if others >= u.LimitDevices {
				return "device limit reached"
			}
		} else if !slices.Contains(u.Devices, hw) {
			if len(u.Devices) >= u.LimitDevices {
				return "device limit reached"
			}
			u.Devices = append(u.Devices, hw)
			a.users[name] = u
			if a.onDevice != nil {
				go a.onDevice(u.Email, hw)
			}
		}
	}
	if prev, ok := a.sessions[cid]; ok {
		prev.user, prev.email, prev.ip, prev.hw = name, u.Email, ip, hw
		a.sessions[cid] = prev
		return ""
	}
	a.seq++
	a.sessions[cid] = session{user: name, email: u.Email, ip: ip, hw: hw, seq: a.seq}
	return ""
}
