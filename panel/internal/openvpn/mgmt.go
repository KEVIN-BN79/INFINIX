package openvpn

import (
	"bufio"
	"crypto/subtle"
	"fmt"
	"net"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
)

// User is one client allowed to log in.
type User struct {
	Email    string
	Password string
	// LimitIP caps the distinct source IPs connected at once; 0 = no limit.
	LimitIP int
	// LimitDevices caps the distinct devices (MAC addresses); 0 = no limit.
	LimitDevices int
	// Devices are the MAC addresses already registered for this user.
	Devices []string
}

type session struct {
	user string
	ip   string
	hw   string
}

// authServer answers OpenVPN's management-client-auth requests, so the
// panel decides every login with the user's current limits.
type authServer struct {
	mu       sync.Mutex
	users    map[string]User
	sessions map[string]session // by client id
	conn     net.Conn
	// onDevice persists a newly registered device of a user.
	onDevice func(email, hw string)
}

func newAuthServer() *authServer {
	return &authServer{sessions: map[string]session{}}
}

func (a *authServer) setUsers(users map[string]User) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.users = users
	for cid, s := range a.sessions {
		if _, ok := users[s.user]; !ok {
			a.sendLocked(fmt.Sprintf("client-kill %s\n", cid))
		}
	}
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
		conn, err := net.DialTimeout("unix", sock, 2*time.Second)
		if err != nil {
			time.Sleep(500 * time.Millisecond)
			continue
		}
		a.mu.Lock()
		a.conn = conn
		a.sessions = map[string]session{}
		a.mu.Unlock()
		a.read(conn)
		a.mu.Lock()
		a.conn = nil
		a.mu.Unlock()
		_ = conn.Close()
	}
}

func (a *authServer) read(conn net.Conn) {
	sc := bufio.NewScanner(conn)
	sc.Buffer(make([]byte, 64*1024), 1024*1024)
	var event string
	var args []string
	env := map[string]string{}
	for sc.Scan() {
		line := strings.TrimRight(sc.Text(), "\r")
		if !strings.HasPrefix(line, ">CLIENT:") {
			continue
		}
		body := strings.TrimPrefix(line, ">CLIENT:")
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
	case "DISCONNECT":
		if len(args) >= 1 {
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
	ips := map[string]bool{}
	hws := map[string]bool{}
	others := 0
	for id, s := range a.sessions {
		if s.user != name || id == cid {
			continue
		}
		others++
		ips[s.ip] = true
		if s.hw != "" {
			hws[s.hw] = true
		}
	}
	if u.LimitIP > 0 && !ips[ip] && len(ips) >= u.LimitIP {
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
	a.sessions[cid] = session{user: name, ip: ip, hw: hw}
	return ""
}
