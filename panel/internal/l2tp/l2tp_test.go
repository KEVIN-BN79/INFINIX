package l2tp

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/tproxy"
)

func TestChapSecretsKeepsForeignLinesAndReplacesBlock(t *testing.T) {
	existing := "# isp login\n\"isp\" * \"secret\" *\n" + chapBegin + "\n\"old\" infinix \"gone\" *\n" + chapEnd + "\n"
	got := chapSecrets(existing, map[string]User{
		"u2": {Password: `p"w\x`},
		"u1": {Password: "pw"},
	})
	want := "# isp login\n\"isp\" * \"secret\" *\n" + chapBegin + "\n" +
		"\"u1\" infinix \"pw\" *\n" +
		"\"u2\" infinix \"p\\\"w\\x\" *\n" +
		chapEnd + "\n"
	if got != want {
		t.Fatalf("chap-secrets:\n%s\nwant:\n%s", got, want)
	}
	if again := chapSecrets(got, map[string]User{}); again != "# isp login\n\"isp\" * \"secret\" *\n"+chapBegin+"\n"+chapEnd+"\n" {
		t.Fatalf("emptied block:\n%s", again)
	}
}

type fakeCounters map[string][2]int64

func (f fakeCounters) read(ifname string) (int64, int64, bool) {
	c, ok := f[ifname]
	return c[0], c[1], ok
}

func writeFile(t *testing.T, dir, name, body string, mod time.Time) {
	t.Helper()
	p := filepath.Join(dir, name)
	if err := os.WriteFile(p, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(p, mod, mod); err != nil {
		t.Fatal(err)
	}
}

func trafficOf(got []Traffic) map[string]Traffic {
	m := map[string]Traffic{}
	for _, g := range got {
		m[g.Email] = g
	}
	return m
}

func TestTrackerMetersSessions(t *testing.T) {
	dir := t.TempDir()
	c := fakeCounters{}
	tr := newTracker(dir, c.read)
	emails := map[string]string{"u1": "alice", "u2": "bob"}
	emailOf := func(u string) string { return emails[u] }
	now := time.Now().Add(time.Second)

	// bob's session predates the panel: its earlier bytes were already counted.
	writeFile(t, dir, "up.200", "200\tppp1\tu2\n", tr.since.Add(-time.Hour))
	c["ppp1"] = [2]int64{5000, 9000}
	writeFile(t, dir, "up.100", "100\tppp0\tu1\n", now)
	c["ppp0"] = [2]int64{100, 1000}
	writeFile(t, dir, "up.300", "300\tppp2\tstranger\n", now)

	got := trafficOf(tr.poll(emailOf))
	if len(got) != 1 || got["alice"] != (Traffic{"alice", 100, 1000}) {
		t.Fatalf("first poll: %+v", got)
	}
	on := tr.online()
	slices.Sort(on)
	if !slices.Equal(on, []string{"alice", "bob"}) {
		t.Fatalf("online: %v", on)
	}

	c["ppp0"] = [2]int64{150, 1600}
	c["ppp1"] = [2]int64{5010, 9020}
	got = trafficOf(tr.poll(emailOf))
	if got["alice"] != (Traffic{"alice", 50, 600}) || got["bob"] != (Traffic{"bob", 10, 20}) {
		t.Fatalf("second poll: %+v", got)
	}

	// alice hangs up: ip-down leaves the final counters and removes up.100.
	_ = os.Remove(filepath.Join(dir, "up.100"))
	writeFile(t, dir, "end.100", "100\t170\t1700\n", now)
	got = trafficOf(tr.poll(emailOf))
	if got["alice"] != (Traffic{"alice", 20, 100}) {
		t.Fatalf("final poll: %+v", got)
	}
	if _, err := os.Stat(filepath.Join(dir, "end.100")); !os.IsNotExist(err) {
		t.Fatal("end file not consumed")
	}
	if on := tr.online(); !slices.Equal(on, []string{"bob"}) {
		t.Fatalf("online after hang-up: %v", on)
	}
}

func TestTrackerKickList(t *testing.T) {
	dir := t.TempDir()
	c := fakeCounters{"ppp0": {}, "ppp1": {}, "ppp2": {}, "ppp3": {}}
	tr := newTracker(dir, c.read)
	now := time.Now().Add(time.Second)
	emailOf := func(u string) string { return u + "@x" }
	for _, f := range []struct{ name, body string }{
		{"up.10", "10\tppp0\tu1\n"},
		{"up.11", "11\tppp1\tu1\n"},
		{"up.12", "12\tppp2\tu1\n"},
		{"up.13", "13\tppp3\tu2\n"},
	} {
		writeFile(t, dir, f.name, f.body, now)
		tr.poll(emailOf) // one at a time, so the seq order is the login order
	}
	got := tr.kickList(map[string]User{"u1": {LimitIP: 1}})
	slices.Sort(got)
	if want := []int{11, 12, 13}; !slices.Equal(got, want) {
		t.Fatalf("kicked %v, want %v", got, want)
	}
}

func TestUserMatchesFollowLiveSessions(t *testing.T) {
	dir := t.TempDir()
	now := time.Now()
	writeFile(t, dir, "up.10", "10\tppp0\tu1\n", now)
	writeFile(t, dir, "up.11", "11\tppp1\tu2\n", now)
	writeFile(t, dir, "up.12", "12\tppp2\tgone\n", now)
	users := map[string]User{"u1": {Email: "a", Port: 62201}, "u2": {Email: "b"}}
	got := userMatches(dir, users)
	if want := []tproxy.Match{{Iface: "ppp0", Port: 62201}}; !slices.Equal(got, want) {
		t.Fatalf("matches = %v, want %v (u2 uses the server outbound, gone is unknown)", got, want)
	}
}
