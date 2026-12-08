package service

import (
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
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
