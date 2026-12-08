package discord

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"
)

func discordCommand(gw *GatewayClient, author, content string) {
	gw.handleMessage(context.Background(), MessageCreateData{
		ID: "m", ChannelID: "ch-1", Content: content,
		Author: struct {
			ID       string `json:"id"`
			Username string `json:"username"`
			Bot      bool   `json:"bot"`
		}{ID: author},
	})
}

// A Discord admin's !approve must create the bought client and hand the outcome
// to the buyer's deliverer; a non-admin's must change nothing.
func TestDiscordAdminApprovesAShopOrder(t *testing.T) {
	settingService := setupTestDB(t)
	_ = settingService.SetDiscordBotToken("test-bot-token")
	_ = settingService.SetDiscordChannelId("ch-1")
	_ = settingService.SetDiscordAdminIds("admin-1")
	if err := database.GetDB().Create(&model.Setting{Key: "openvpnEnable", Value: "true"}).Error; err != nil {
		t.Fatal(err)
	}
	shop := &service.ShopService{}
	if err := shop.SetConfig(service.ShopConfig{Enabled: true, CardNumber: "6037"}); err != nil {
		t.Fatal(err)
	}
	plan, err := shop.SavePlan(&model.ShopPlan{Name: "ovpn", Kind: "openvpn", Days: 30, PriceToman: 1000, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	order, err := shop.CreateOrder(77, "Sara", plan.Id, "card", "file", "photo")
	if err != nil {
		t.Fatal(err)
	}
	var delivered []model.ShopOrder
	service.SetShopDeliverer(func(o model.ShopOrder) { delivered = append(delivered, o) })
	t.Cleanup(func() { service.SetShopDeliverer(nil) })

	rest := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"id":"1"}`))
	}))
	t.Cleanup(rest.Close)
	svc := NewDiscordService(settingService)
	svc.SetBaseURL(rest.URL)
	svc.SetHTTPClient(rest.Client())
	gw := NewGatewayClient(svc, settingService, nil, nil, nil)

	discordCommand(gw, "stranger", "!approve 1")
	if got, _ := shop.GetOrder(order.Id); got.Status != "pending" || len(delivered) != 0 {
		t.Fatalf("a non-admin decided the order: status %s, delivered %d", got.Status, len(delivered))
	}

	discordCommand(gw, "admin-1", "!approve #1")
	got, _ := shop.GetOrder(order.Id)
	if got.Status != "approved" || got.ClientEmail == "" {
		t.Fatalf("order after !approve = %s / %q", got.Status, got.ClientEmail)
	}
	if len(delivered) != 1 || delivered[0].TgUserID != 77 || delivered[0].ClientEmail != got.ClientEmail {
		t.Fatalf("buyer was not handed the approved order: %+v", delivered)
	}
}
