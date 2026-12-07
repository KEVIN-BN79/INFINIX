package openvpn

import "testing"

func login(a *authServer, cid, user, pass, ip, hw string) string {
	return a.authorizeLocked(cid, map[string]string{
		"username": user, "password": pass, "untrusted_ip": ip, "IV_HWADDR": hw,
	})
}

func TestAuthorizeLimits(t *testing.T) {
	a := newAuthServer()
	a.users = map[string]User{
		"u1": {Email: "a", Password: "pw", LimitIP: 1},
		"u2": {Email: "b", Password: "pw", LimitDevices: 1},
	}
	if r := login(a, "1", "u1", "bad", "1.1.1.1", ""); r == "" {
		t.Fatal("wrong password accepted")
	}
	if r := login(a, "1", "u1", "pw", "1.1.1.1", ""); r != "" {
		t.Fatal("first login refused:", r)
	}
	if r := login(a, "2", "u1", "pw", "1.1.1.1", ""); r != "" {
		t.Fatal("same IP refused:", r)
	}
	if r := login(a, "3", "u1", "pw", "2.2.2.2", ""); r == "" {
		t.Fatal("second IP accepted with LimitIP 1")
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
	delete(a.sessions, "2")
	if r := login(a, "7", "u1", "pw", "2.2.2.2", ""); r != "" {
		t.Fatal("new IP refused after the old one left:", r)
	}
}
