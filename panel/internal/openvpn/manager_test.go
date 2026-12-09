package openvpn

import (
	"slices"
	"strings"
	"testing"
)

// Clients could not connect on hosts whose firewall drops by default (ufw with
// only SSH allowed): unlike L2TP, the OpenVPN port was never accepted in INPUT.
func TestListenPortFollowsServerLifecycle(t *testing.T) {
	var calls []string
	orig := iptables
	iptables = func(args ...string) error {
		calls = append(calls, strings.Join(args, " "))
		return nil
	}
	t.Cleanup(func() { iptables = orig })

	m := &Manager{}
	if err := m.openListenPort(Desired{Port: 1194, Proto: "udp"}); err != nil {
		t.Fatal(err)
	}
	if err := m.openListenPort(Desired{Port: 443, Proto: "tcp"}); err != nil {
		t.Fatal(err)
	}
	m.stopLocked()

	udp := "INPUT -p udp --dport 1194 -m comment --comment infinix-openvpn -j ACCEPT"
	tcp := "INPUT -p tcp --dport 443 -m comment --comment infinix-openvpn -j ACCEPT"
	want := []string{
		"-D " + udp,
		"-I INPUT 1 -p udp --dport 1194 -m comment --comment infinix-openvpn -j ACCEPT",
		"-D " + udp,
		"-D " + tcp,
		"-I INPUT 1 -p tcp --dport 443 -m comment --comment infinix-openvpn -j ACCEPT",
		"-D " + tcp,
	}
	if !slices.Equal(calls, want) {
		t.Errorf("iptables calls:\n%s\nwant:\n%s", strings.Join(calls, "\n"), strings.Join(want, "\n"))
	}
}
