package openvpn

import (
	"slices"
	"strings"
	"testing"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/tproxy"
)

func login(a *authServer, cid, user, pass, ip, hw string) string {
	return a.authorizeLocked(cid, map[string]string{
		"username": user, "password": pass, "untrusted_ip": ip, "IV_HWADDR": hw,
	})
}

func TestAuthorizeLimits(t *testing.T) {
	a := newAuthServer()
	a.users = map[string]User{
		"u1": {Email: "a", Password: "pw", LimitIP: 2},
		"u2": {Email: "b", Password: "pw", LimitDevices: 1},
	}
	if r := login(a, "1", "u1", "bad", "1.1.1.1", ""); r == "" {
		t.Fatal("wrong password accepted")
	}
	if r := login(a, "1", "u1", "pw", "1.1.1.1", ""); r != "" {
		t.Fatal("first login refused:", r)
	}
	if r := login(a, "2", "u1", "pw", "1.1.1.1", ""); r != "" {
		t.Fatal("second session refused with LimitIP 2:", r)
	}
	if r := login(a, "3", "u1", "pw", "1.1.1.1", ""); r != "IP limit reached" {
		t.Fatalf("third session from the same IP with LimitIP 2: got %q", r)
	}
	if r := login(a, "2", "u1", "pw", "1.1.1.1", ""); r != "" {
		t.Fatal("re-auth of a live session counted against its own limit:", r)
	}
	if r := login(a, "4", "u2", "pw", "1.1.1.1", "aa:bb"); r != "" {
		t.Fatal("first device refused:", r)
	}
	if r := login(a, "5", "u2", "pw", "3.3.3.3", "AA:BB"); r != "" {
		t.Fatal("registered device refused:", r)
	}
	if r := login(a, "6", "u2", "pw", "1.1.1.1", "cc:dd"); r == "" {
		t.Fatal("second device accepted with LimitDevices 1")
	}
	delete(a.sessions, "1")
	if r := login(a, "7", "u1", "pw", "2.2.2.2", ""); r != "" {
		t.Fatal("new session refused after an old one left:", r)
	}
}

func TestByteCountDeltas(t *testing.T) {
	a := newAuthServer()
	a.users = map[string]User{"u1": {Email: "Alice", Password: "pw"}}
	a.read(strings.NewReader(strings.Join([]string{
		">CLIENT:CONNECT,7,1",
		">CLIENT:ENV,username=u1",
		">CLIENT:ENV,password=pw",
		">CLIENT:ENV,untrusted_ip=1.1.1.1",
		">CLIENT:ENV,END",
		">BYTECOUNT_CLI:7,100,1000",
		">BYTECOUNT_CLI:7,150,3000",
		">BYTECOUNT_CLI:99,5,5",
	}, "\n") + "\n"))
	got, online := a.collect()
	if want := map[string]Traffic{"Alice": {Email: "Alice", Up: 150, Down: 3000}}; !equalTraffic(got, want) {
		t.Fatalf("first collect: got %+v, want %+v", got, want)
	}
	if !slices.Equal(online, []string{"Alice"}) {
		t.Fatalf("online: got %v", online)
	}
	a.read(strings.NewReader(strings.Join([]string{
		">BYTECOUNT_CLI:7,200,3500",
		">CLIENT:DISCONNECT,7",
		">CLIENT:ENV,bytes_received=260",
		">CLIENT:ENV,bytes_sent=3600",
		">CLIENT:ENV,END",
	}, "\n") + "\n"))
	got, online = a.collect()
	if want := map[string]Traffic{"Alice": {Email: "Alice", Up: 110, Down: 600}}; !equalTraffic(got, want) {
		t.Fatalf("after disconnect: got %+v, want %+v", got, want)
	}
	if len(online) != 0 {
		t.Fatalf("disconnected user still online: %v", online)
	}
	if got, _ = a.collect(); len(got) != 0 {
		t.Fatalf("deltas counted twice: %+v", got)
	}
}

func TestKickListRemovedAndOverLimit(t *testing.T) {
	a := newAuthServer()
	a.users = map[string]User{"u1": {Email: "a", Password: "pw"}, "u2": {Email: "b", Password: "pw"}}
	for _, cid := range []string{"1", "2", "3"} {
		if r := login(a, cid, "u1", "pw", "1.1.1.1", ""); r != "" {
			t.Fatal(r)
		}
	}
	if r := login(a, "4", "u2", "pw", "1.1.1.1", ""); r != "" {
		t.Fatal(r)
	}
	got := a.kickListLocked(map[string]User{"u1": {Email: "a", Password: "pw", LimitIP: 1}})
	slices.Sort(got)
	if want := []string{"2", "3", "4"}; !slices.Equal(got, want) {
		t.Fatalf("kicked %v, want %v", got, want)
	}
}

func TestUserMatchesFollowSessionAddresses(t *testing.T) {
	a := newAuthServer()
	a.users = map[string]User{"u1": {Email: "a", Password: "pw", Port: 62201}, "u2": {Email: "b", Password: "pw"}}
	a.read(strings.NewReader(strings.Join([]string{
		">CLIENT:CONNECT,1,1",
		">CLIENT:ENV,username=u1",
		">CLIENT:ENV,password=pw",
		">CLIENT:ENV,END",
		">CLIENT:CONNECT,2,1",
		">CLIENT:ENV,username=u2",
		">CLIENT:ENV,password=pw",
		">CLIENT:ENV,END",
		// OpenVPN learns the pool address before ESTABLISHED, so no ADDRESS line follows.
		">CLIENT:ESTABLISHED,1",
		">CLIENT:ENV,username=u1",
		">CLIENT:ENV,ifconfig_pool_remote_ip=10.66.0.7",
		">CLIENT:ENV,END",
		">CLIENT:ESTABLISHED,2",
		">CLIENT:ENV,username=u2",
		">CLIENT:ENV,ifconfig_pool_remote_ip=10.66.0.8",
		">CLIENT:ENV,END",
	}, "\n") + "\n"))
	if got, want := a.matches(), []tproxy.Match{{Src: "10.66.0.7", Port: 62201}}; !slices.Equal(got, want) {
		t.Fatalf("matches = %v, want %v (u2 has no own outbound)", got, want)
	}
	a.read(strings.NewReader(">CLIENT:DISCONNECT,1\n>CLIENT:ENV,END\n"))
	if got := a.matches(); len(got) != 0 {
		t.Fatalf("disconnected session still routed: %v", got)
	}
}

func equalTraffic(got []Traffic, want map[string]Traffic) bool {
	if len(got) != len(want) {
		return false
	}
	for _, g := range got {
		if want[g.Email] != g {
			return false
		}
	}
	return true
}
