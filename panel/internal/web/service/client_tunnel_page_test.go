package service

import (
	"fmt"
	"testing"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
)

// The users page of an OpenVPN server loads one page at a time, filtered by search.
func TestListTunnelPagePagesAndSearches(t *testing.T) {
	setupBulkDB(t)
	db := database.GetDB()
	list := ""
	for i := 0; i < 45; i++ {
		email := fmt.Sprintf("u%02d", i)
		db.Create(&model.ClientRecord{Email: email, Enable: true})
		list += fmt.Sprintf(",%q", email)
	}
	if err := (&SettingService{}).setString("openvpnClients", "["+list[1:]+"]"); err != nil {
		t.Fatal(err)
	}
	p, err := (&ClientService{}).ListTunnelPage("openvpn", 3, 20, "")
	if err != nil || p.Total != 45 || len(p.Items) != 5 {
		t.Fatalf("page 3 = total %d, %d items, %v", p.Total, len(p.Items), err)
	}
	p, _ = (&ClientService{}).ListTunnelPage("openvpn", 1, 20, "u4")
	if p.Total != 5 {
		t.Fatalf("search u4 matched %d, want 5", p.Total)
	}
}
