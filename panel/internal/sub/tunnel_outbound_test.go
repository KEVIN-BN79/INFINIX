package sub

import (
	"encoding/json"
	"strconv"
	"testing"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
)

// An OpenVPN/L2TP user routed through an inbound must dial that inbound on this
// server with the user's own credentials, not the CDN address its sub link uses.
func TestTunnelOutboundDialsTheInboundAsTheClient(t *testing.T) {
	seedSubDB(t)
	stream := `{"network":"ws","security":"tls","wsSettings":{"path":"/base","host":"base.host"},` +
		`"tlsSettings":{"serverName":"base.sni"},"externalProxy":[{"forceTls":"same","dest":"cdn.example.com","port":443}]}`
	ib := seedSubInbound(t, "s1", "via", 4701, 1, stream)
	if err := database.GetDB().Model(ib).Update("listen", "").Error; err != nil {
		t.Fatal(err)
	}
	seedSubInbound(t, "s2", "other", 4702, 1, wsTLSStream)

	out, err := TunnelOutbound(ib.Id, "VIA@e", "tunnel-out-0-via")
	if err != nil {
		t.Fatalf("TunnelOutbound: %v", err)
	}
	raw, _ := json.Marshal(out)
	var got struct {
		Tag      string `json:"tag"`
		Protocol string `json:"protocol"`
		Settings struct {
			Address string `json:"address"`
			Port    int    `json:"port"`
			ID      string `json:"id"`
		} `json:"settings"`
		Stream struct {
			TLS struct {
				ServerName string `json:"serverName"`
			} `json:"tlsSettings"`
		} `json:"streamSettings"`
	}
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatal(err)
	}
	want := "tunnel-out-0-via vless 127.0.0.1:4701 11111111-2222-4333-8444-000000004701 base.sni"
	if s := got.Tag + " " + got.Protocol + " " + got.Settings.Address + ":" + strconv.Itoa(got.Settings.Port) + " " +
		got.Settings.ID + " " + got.Stream.TLS.ServerName; s != want {
		t.Fatalf("outbound = %s\nwant       %s\n%s", s, want, raw)
	}

	if _, err := TunnelOutbound(ib.Id, "other@e", "x"); err == nil {
		t.Fatal("a client not on the inbound must not get an outbound for it")
	}
}
