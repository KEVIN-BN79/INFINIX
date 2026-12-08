package l2tp

import (
	"cmp"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/tproxy"
)

// User is one client allowed to log in.
type User struct {
	Email    string
	Password string
	// LimitIP caps the sessions connected at once; 0 = no limit.
	LimitIP int
	// Port is the Xray inbound of the user's own outbound; 0 = the server's.
	Port int
}

// userMatches reads the live sessions straight from the ip-up files, so a new
// session is redirected without waiting for the traffic poll.
func userMatches(dir string, users map[string]User) []tproxy.Match {
	entries, _ := os.ReadDir(dir)
	var out []tproxy.Match
	for _, e := range entries {
		if !strings.HasPrefix(e.Name(), "up.") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(dir, e.Name()))
		if err != nil {
			continue
		}
		if f := splitTab(raw, 3); f != nil && users[f[2]].Port > 0 {
			out = append(out, tproxy.Match{Iface: f[1], Port: users[f[2]].Port})
		}
	}
	slices.SortFunc(out, func(x, y tproxy.Match) int { return strings.Compare(x.Iface, y.Iface) })
	return out
}

// Traffic is the bytes one client moved since the last collect.
type Traffic struct {
	Email    string
	Up, Down int64
}

type session struct {
	user, email, ifname string
	seq                 uint64
	in, out             int64
}

// counterFunc reads an interface's rx/tx byte counters.
type counterFunc func(ifname string) (rx, tx int64, ok bool)

func sysCounters(ifname string) (int64, int64, bool) {
	read := func(name string) (int64, bool) {
		raw, err := os.ReadFile(filepath.Join("/sys/class/net", ifname, "statistics", name))
		if err != nil {
			return 0, false
		}
		n, err := strconv.ParseInt(strings.TrimSpace(string(raw)), 10, 64)
		return n, err == nil
	}
	rx, ok1 := read("rx_bytes")
	tx, ok2 := read("tx_bytes")
	return rx, tx, ok1 && ok2
}

// tracker meters pppd sessions from the files the ip-up/ip-down scripts leave.
type tracker struct {
	dir      string
	since    time.Time // sessions older than this predate the panel: not metered back
	counters counterFunc
	sessions map[int]session // by pppd pid
	seq      uint64
}

func newTracker(dir string, counters counterFunc) *tracker {
	return &tracker{dir: dir, since: time.Now(), counters: counters, sessions: map[int]session{}}
}

func splitTab(raw []byte, n int) []string {
	f := strings.SplitN(strings.TrimRight(string(raw), "\r\n"), "\t", n)
	if len(f) != n {
		return nil
	}
	return f
}

func (t *tracker) add(pending map[string]Traffic, email string, up, down int64) {
	if up <= 0 && down <= 0 {
		return
	}
	p := pending[email]
	p.Email = email
	p.Up += max(up, 0)
	p.Down += max(down, 0)
	pending[email] = p
}

// poll reads the session files and returns the traffic since the last poll.
// emailOf maps a login to its client email; logins it does not know are skipped.
func (t *tracker) poll(emailOf func(user string) string) []Traffic {
	pending := map[string]Traffic{}
	entries, _ := os.ReadDir(t.dir)
	live := map[int]bool{}
	for _, e := range entries {
		name := e.Name()
		pidStr, isUp := strings.CutPrefix(name, "up.")
		endStr, isEnd := strings.CutPrefix(name, "end.")
		path := filepath.Join(t.dir, name)
		raw, err := os.ReadFile(path)
		if err != nil {
			continue
		}
		switch {
		case isUp:
			f := splitTab(raw, 3)
			pid, err := strconv.Atoi(pidStr)
			if f == nil || err != nil {
				continue
			}
			live[pid] = true
			s, known := t.sessions[pid]
			if !known {
				email := emailOf(f[2])
				if email == "" {
					continue
				}
				t.seq++
				s = session{user: f[2], email: email, ifname: f[1], seq: t.seq}
				if info, err := e.Info(); err == nil && info.ModTime().Before(t.since) {
					s.in, s.out, _ = t.counters(s.ifname)
				}
			}
			if rx, tx, ok := t.counters(s.ifname); ok {
				t.add(pending, s.email, rx-s.in, tx-s.out)
				s.in, s.out = max(rx, s.in), max(tx, s.out)
			}
			t.sessions[pid] = s
		case isEnd:
			_ = os.Remove(path)
			f := splitTab(raw, 3)
			pid, err := strconv.Atoi(endStr)
			if f == nil || err != nil {
				continue
			}
			if s, ok := t.sessions[pid]; ok {
				in, _ := strconv.ParseInt(f[1], 10, 64)
				out, _ := strconv.ParseInt(f[2], 10, 64)
				t.add(pending, s.email, in-s.in, out-s.out)
				delete(t.sessions, pid)
			}
		}
	}
	for pid := range t.sessions {
		if !live[pid] {
			delete(t.sessions, pid)
		}
	}
	out := make([]Traffic, 0, len(pending))
	for _, p := range pending {
		out = append(out, p)
	}
	return out
}

func (t *tracker) online() []string {
	seen := map[string]bool{}
	var out []string
	for _, s := range t.sessions {
		if !seen[s.email] {
			seen[s.email] = true
			out = append(out, s.email)
		}
	}
	return out
}

// kickList returns the pppd pids of removed users, and the newest sessions
// of users over their session limit.
func (t *tracker) kickList(users map[string]User) []int {
	byUser := map[string][]int{}
	var kick []int
	for pid, s := range t.sessions {
		if _, ok := users[s.user]; !ok {
			kick = append(kick, pid)
			continue
		}
		byUser[s.user] = append(byUser[s.user], pid)
	}
	for name, pids := range byUser {
		limit := users[name].LimitIP
		if limit <= 0 || len(pids) <= limit {
			continue
		}
		slices.SortFunc(pids, func(x, y int) int { return cmp.Compare(t.sessions[x].seq, t.sessions[y].seq) })
		kick = append(kick, pids[limit:]...)
	}
	return kick
}
