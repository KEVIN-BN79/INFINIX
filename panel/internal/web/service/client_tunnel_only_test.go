package service

import (
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/tproxy"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/xray"
)

func accessList(t *testing.T, key string) []string {
	t.Helper()
	settings := SettingService{}
	raw, err := settings.getString(key)
	if err != nil {
		t.Fatal(err)
	}
	var list []string
	for _, e := range strings.Split(strings.Trim(raw, "[]"), ",") {
		if e = strings.Trim(e, `"`); e != "" {
			list = append(list, e)
		}
	}
	return list
}

// An OpenVPN/L2TP-only client has no inbound, yet must get a traffic row the
// depletion loop disables, and keep its access through rename and delete.
func TestTunnelOnlyClientLifecycle(t *testing.T) {
	setupBulkDB(t)
	svc := &ClientService{}
	inboundSvc := &InboundService{}
	settings := SettingService{}
	if err := settings.setString("l2tpEnable", "true"); err != nil {
		t.Fatal(err)
	}

	if _, err := svc.Create(inboundSvc, &ClientCreatePayload{
		Client: model.Client{Email: "nowhere", Enable: true},
	}); err == nil || !strings.Contains(err.Error(), "at least one inbound") {
		t.Fatalf("client with no inbound and no tunnel access: err = %v", err)
	}

	expiry := time.Now().Add(24 * time.Hour).UnixMilli()
	if _, err := svc.Create(inboundSvc, &ClientCreatePayload{
		Client:  model.Client{Email: "solo", Enable: true, TotalGB: 1000, ExpiryTime: expiry, LimitIP: 2},
		Openvpn: true,
		L2tp:    true,
	}); err != nil {
		t.Fatalf("create tunnel-only client: %v", err)
	}
	rec := lookupClientRecord(t, "solo")
	if rec.SubID == "" || rec.LimitIP != 2 || rec.TotalGB != 1000 {
		t.Fatalf("record = %+v", rec)
	}
	var row xray.ClientTraffic
	if err := database.GetDB().Where("email = ?", "solo").First(&row).Error; err != nil {
		t.Fatalf("traffic row: %v", err)
	}
	if !row.Enable || row.Total != 1000 || row.ExpiryTime != expiry {
		t.Fatalf("traffic row = %+v", row)
	}
	for _, key := range tunnelAccessKeys {
		if got := accessList(t, key); !slices.Equal(got, []string{"solo"}) {
			t.Fatalf("%s = %v", key, got)
		}
	}
	d, err := (&L2TPService{}).Desired()
	if err != nil {
		t.Fatal(err)
	}
	if len(d.Users) != 1 {
		t.Fatalf("l2tp users = %+v", d.Users)
	}
	var login string
	for name, u := range d.Users {
		if u.Email != "solo" || u.LimitIP != 2 {
			t.Fatalf("l2tp user %s = %+v", name, u)
		}
		login = name
	}

	if _, _, err := inboundSvc.AddTraffic(nil, []*xray.ClientTraffic{{Email: "solo", Up: 600, Down: 500}}); err != nil {
		t.Fatalf("add traffic: %v", err)
	}
	if rec := lookupClientRecord(t, "solo"); rec.Enable {
		t.Fatal("over-quota tunnel-only client still enabled")
	}
	if d, _ = (&L2TPService{}).Desired(); len(d.Users) != 0 {
		t.Fatalf("over-quota client still allowed: %+v", d.Users)
	}

	updated := rec.ToClient()
	updated.Email = "solo2"
	updated.TotalGB = 0
	if _, err := svc.Update(inboundSvc, rec.Id, *updated, 0); err != nil {
		t.Fatalf("rename: %v", err)
	}
	for _, key := range tunnelAccessKeys {
		if got := accessList(t, key); !slices.Equal(got, []string{"solo2"}) {
			t.Fatalf("after rename %s = %v", key, got)
		}
	}
	if d, _ = (&L2TPService{}).Desired(); d.Users[login].Email != "solo2" {
		t.Fatalf("renamed client lost its login %s: %+v", login, d.Users)
	}

	if _, err := svc.Delete(inboundSvc, rec.Id, false); err != nil {
		t.Fatalf("delete: %v", err)
	}
	for _, key := range tunnelAccessKeys {
		if got := accessList(t, key); len(got) != 0 {
			t.Fatalf("after delete %s = %v", key, got)
		}
	}
	if creds := (&OpenVPNService{}).loadCreds(); len(creds) != 0 {
		t.Fatalf("deleted client's login kept: %+v", creds)
	}
}

// A tunnel user's own outbound must reach both servers as the port of its Xray
// inbound, and setting one asks for an Xray restart so that inbound exists.
func TestTunnelUserOutbound(t *testing.T) {
	setupBulkDB(t)
	settings := SettingService{}
	for _, k := range []string{"l2tpEnable", "openvpnEnable"} {
		if err := settings.setString(k, "true"); err != nil {
			t.Fatal(err)
		}
	}
	restart, err := (&ClientService{}).Create(&InboundService{}, &ClientCreatePayload{
		Client:         model.Client{Email: "routed", Enable: true},
		Openvpn:        true,
		L2tp:           true,
		TunnelOutbound: "warp",
	})
	if err != nil {
		t.Fatal(err)
	}
	if !restart {
		t.Fatal("a new per-user outbound did not ask for an Xray restart")
	}
	want := tproxy.UserRoutes([]string{"warp"})["warp"].Port
	l2, err := (&L2TPService{}).Desired()
	if err != nil {
		t.Fatal(err)
	}
	ov, err := (&OpenVPNService{}).Desired()
	if err != nil {
		t.Fatal(err)
	}
	for _, u := range l2.Users {
		if u.Port != want {
			t.Fatalf("l2tp port = %d, want %d", u.Port, want)
		}
	}
	for _, u := range ov.Users {
		if u.Port != want {
			t.Fatalf("openvpn port = %d, want %d", u.Port, want)
		}
	}
	ovpn := OpenVPNService{}
	if changed, err := ovpn.SetTunnelOutbound("routed", ""); err != nil || !changed {
		t.Fatalf("clearing the outbound: changed=%v err=%v", changed, err)
	}
	if got := ovpn.TunnelOutbound("routed"); got != "" {
		t.Fatalf("outbound after clear = %q", got)
	}
}

// An admin-chosen login replaces the generated one for both servers; a clash
// or a value chap-secrets/OpenVPN cannot carry is refused and changes nothing.
func TestSetTunnelLogin(t *testing.T) {
	setupBulkDB(t)
	settings := SettingService{}
	for _, k := range []string{"l2tpEnable", "openvpnEnable"} {
		if err := settings.setString(k, "true"); err != nil {
			t.Fatal(err)
		}
	}
	for _, email := range []string{"ali", "sara"} {
		if _, err := (&ClientService{}).Create(&InboundService{}, &ClientCreatePayload{
			Client: model.Client{Email: email, Enable: true}, Openvpn: true, L2tp: true,
		}); err != nil {
			t.Fatal(err)
		}
	}
	svc := &OpenVPNService{}
	if err := svc.SetLogin("ali", "ali.home", "S3cret-pass"); err != nil {
		t.Fatal(err)
	}
	l2, err := (&L2TPService{}).Desired()
	if err != nil {
		t.Fatal(err)
	}
	if u := l2.Users["ali.home"]; u.Email != "ali" || u.Password != "S3cret-pass" {
		t.Fatalf("L2TP login = %+v, want ali / S3cret-pass", u)
	}
	ov, err := svc.Desired()
	if err != nil {
		t.Fatal(err)
	}
	if u := ov.Users["ali.home"]; u.Email != "ali" || u.Password != "S3cret-pass" {
		t.Fatalf("OpenVPN login = %+v", u)
	}
	for _, tc := range []struct{ user, pass string }{
		{"ali.home", "another-pass"},
		{"bad user", "another-pass"},
		{"sara2", "has space"},
		{"sara2", `quo"te`},
		{"sara2", "abc"},
	} {
		if err := svc.SetLogin("sara", tc.user, tc.pass); !errors.Is(err, ErrTunnelLogin) {
			t.Errorf("SetLogin(sara, %q, %q) = %v, want ErrTunnelLogin", tc.user, tc.pass, err)
		}
	}
	if err := svc.SetLogin("nobody", "x1234", "valid-pass"); !errors.Is(err, ErrTunnelLogin) {
		t.Errorf("SetLogin for a client without access = %v, want ErrTunnelLogin", err)
	}
}

// Routing through an inbound dials it as each user, so two users on one inbound
// need their own route and outbound; an unusable inbound is refused up front.
func TestTunnelUsersRoutedThroughAnInbound(t *testing.T) {
	setupBulkDB(t)
	settings := SettingService{}
	if err := settings.setString("openvpnEnable", "true"); err != nil {
		t.Fatal(err)
	}
	built := map[string]bool{}
	prev := TunnelInboundOutbound
	TunnelInboundOutbound = func(id int, email, tag string) (map[string]any, error) {
		if id != 7 {
			return nil, errors.New("not on inbound")
		}
		built[email] = true
		return map[string]any{"tag": tag, "protocol": "vless", "settings": map[string]any{"id": email}}, nil
	}
	t.Cleanup(func() { TunnelInboundOutbound = prev })
	svc := &OpenVPNService{}
	for _, email := range []string{"ali", "sara"} {
		if _, err := (&ClientService{}).Create(&InboundService{}, &ClientCreatePayload{
			Client: model.Client{Email: email, Enable: true}, Openvpn: true,
		}); err != nil {
			t.Fatal(err)
		}
		if _, err := svc.SetTunnelOutbound(email, "inbound:7"); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := svc.SetTunnelOutbound("ali", "inbound:8"); err == nil {
		t.Fatal("an inbound the client cannot use was accepted")
	}
	ov, err := svc.Desired()
	if err != nil {
		t.Fatal(err)
	}
	ports := map[int]string{}
	for _, u := range ov.Users {
		if u.Port == 0 || ports[u.Port] != "" {
			t.Fatalf("users %v share or lack a route port", ov.Users)
		}
		ports[u.Port] = u.Email
	}

	cfg := &xray.Config{OutboundConfigs: []byte(`[{"tag":"direct","protocol":"freedom"}]`), RouterConfig: []byte(`{"rules":[]}`)}
	injectTunnelRoutes(cfg, tunnelRoutes())
	for port, email := range ports {
		var inTag string
		for _, in := range cfg.InboundConfigs {
			if in.Port == port {
				inTag = in.Tag
			}
		}
		rule := `{"inboundTag":["` + inTag + `"],"outboundTag":"` + inTag + `-via","type":"field"}`
		if inTag == "" || !strings.Contains(string(cfg.RouterConfig), rule) ||
			!strings.Contains(string(cfg.OutboundConfigs), `"id":"`+email+`"},"tag":"`+inTag+`-via"`) {
			t.Fatalf("%s is not routed through its own outbound:\n%s\n%s", email, cfg.RouterConfig, cfg.OutboundConfigs)
		}
	}

	if _, err := (&ClientService{}).Create(&InboundService{}, &ClientCreatePayload{
		Client: model.Client{Email: "reza", Enable: true}, Openvpn: true,
	}); err != nil {
		t.Fatal(err)
	}
	// The traffic jobs skip exactly these users, or their bytes count twice.
	if got := svc.XrayMetered(); len(got) != 2 || !got["ali"] || !got["sara"] {
		t.Fatalf("XrayMetered = %v, want ali and sara only", got)
	}
}

// Picking Direct sent OpenVPN/L2TP through the shared "direct" outbound; each
// protocol now gets its own freedom outbound, added to the template only once.
func TestTunnelDirectGetsItsOwnOutbound(t *testing.T) {
	setupBulkDB(t)
	settings := SettingService{}
	for k, v := range map[string]string{
		"l2tpEnable":         "true",
		"openvpnEnable":      "true",
		"xrayTemplateConfig": `{"outbounds":[{"tag":"direct","protocol":"freedom"},{"tag":"proxy","protocol":"vless"}]}`,
	} {
		if err := settings.setString(k, v); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := (&ClientService{}).Create(&InboundService{}, &ClientCreatePayload{
		Client:         model.Client{Email: "l2only", Enable: true},
		L2tp:           true,
		TunnelOutbound: "direct",
	}); err != nil {
		t.Fatal(err)
	}
	if got := (&OpenVPNService{}).TunnelOutbound("l2only"); got != "l2tp" {
		t.Fatalf("L2TP user's Direct outbound = %q, want l2tp", got)
	}
	for _, tc := range []struct{ in, want string }{{"direct", "openvpn"}, {"direct", "openvpn"}, {"proxy", "proxy"}, {"", ""}} {
		if got, err := TunnelServerOutbound("openvpn", tc.in); err != nil || got != tc.want {
			t.Fatalf("TunnelServerOutbound(openvpn, %q) = %q, %v; want %q", tc.in, got, err, tc.want)
		}
	}
	raw, err := settings.GetXrayConfigTemplate()
	if err != nil {
		t.Fatal(err)
	}
	var tmpl struct {
		Outbounds []struct{ Tag, Protocol string } `json:"outbounds"`
	}
	if err := json.Unmarshal([]byte(raw), &tmpl); err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, o := range tmpl.Outbounds {
		got = append(got, o.Tag+"/"+o.Protocol)
	}
	if want := []string{"direct/freedom", "proxy/vless", "l2tp/freedom", "openvpn/freedom"}; !slices.Equal(got, want) {
		t.Fatalf("template outbounds = %v, want %v", got, want)
	}
}
