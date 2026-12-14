package service

import (
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
)

func seedShop(t *testing.T) (*ShopService, *model.Inbound) {
	t.Helper()
	setupBulkDB(t)
	shop := &ShopService{}
	if err := shop.SetConfig(ShopConfig{Enabled: true, CardNumber: "6037-0000-0000-0000", CardHolder: "Ali"}); err != nil {
		t.Fatal(err)
	}
	return shop, mkInbound(t, 4801, model.VLESS, `{"clients":[],"decryption":"none"}`)
}

// Approving an "all" order creates one client with the plan's quota on its
// inbounds and on both tunnel servers; a second approval must not create another.
func TestShopApproveCreatesTheBoughtClientOnce(t *testing.T) {
	shop, ib := seedShop(t)
	plan, err := shop.SavePlan(&model.ShopPlan{Name: "all", Kind: "all", TotalGB: 50, Days: 30, PriceToman: 1000, InboundIds: []int{ib.Id}, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	order, err := shop.CreateOrder(777, "@ali", plan.Id, "card", "file-id", "photo")
	if err != nil {
		t.Fatal(err)
	}
	approved, err := shop.Approve(order.Id)
	if err != nil {
		t.Fatal(err)
	}
	rec, err := (&ClientService{}).GetRecordByEmail(nil, approved.ClientEmail)
	if err != nil {
		t.Fatalf("bought client %q missing: %v", approved.ClientEmail, err)
	}
	wantExpiry := time.Now().AddDate(0, 0, 30).UnixMilli()
	if rec.TotalGB != 50<<30 || rec.TgID != 777 || rec.ExpiryTime < wantExpiry-60000 || rec.ExpiryTime > wantExpiry+60000 {
		t.Fatalf("client = total %d tg %d expiry %d, want %d / 777 / ~%d", rec.TotalGB, rec.TgID, rec.ExpiryTime, int64(50<<30), wantExpiry)
	}
	ids, _ := (&ClientService{}).GetInboundIdsForRecord(rec.Id)
	if !slices.Equal(ids, []int{ib.Id}) {
		t.Fatalf("inbounds = %v, want [%d]", ids, ib.Id)
	}
	for _, key := range []string{"openvpnClients", "l2tpClients"} {
		if !slices.Contains(accessList(t, key), approved.ClientEmail) {
			t.Fatalf("%s lacks %s", key, approved.ClientEmail)
		}
	}
	if _, err := shop.Approve(order.Id); !errors.Is(err, ErrShopOrderDecided) {
		t.Fatalf("second approval = %v, want ErrShopOrderDecided", err)
	}
}

// A single-protocol plan grants only that protocol, with no inbound.
func TestShopOpenVPNPlanGrantsOnlyOpenVPN(t *testing.T) {
	shop, _ := seedShop(t)
	plan, err := shop.SavePlan(&model.ShopPlan{Name: "ovpn", Kind: "openvpn", Days: 10, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	order, err := shop.CreateOrder(778, "", plan.Id, "card", "tx text", "text")
	if err != nil {
		t.Fatal(err)
	}
	approved, err := shop.Approve(order.Id)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(accessList(t, "openvpnClients"), approved.ClientEmail) || slices.Contains(accessList(t, "l2tpClients"), approved.ClientEmail) {
		t.Fatalf("openvpn=%v l2tp=%v", accessList(t, "openvpnClients"), accessList(t, "l2tpClients"))
	}
}

// Orders that cannot be paid or fulfilled are refused before an admin sees them.
func TestShopRefusesUnpayableOrders(t *testing.T) {
	shop, ib := seedShop(t)
	off, _ := shop.SavePlan(&model.ShopPlan{Name: "off", Kind: "v2ray", InboundIds: []int{ib.Id}, Enabled: false})
	on, _ := shop.SavePlan(&model.ShopPlan{Name: "on", Kind: "v2ray", InboundIds: []int{ib.Id}, Enabled: true})
	if _, err := shop.SavePlan(&model.ShopPlan{Name: "bad", Kind: "v2ray", Enabled: true}); err == nil {
		t.Fatal("a v2ray plan without inbounds was saved")
	}
	for name, tc := range map[string]struct {
		plan   int
		method string
	}{
		"disabled plan":     {off.Id, "card"},
		"no usdt address":   {on.Id, "usdt"},
		"unknown method":    {on.Id, "cash"},
		"plan that is gone": {999, "card"},
	} {
		if _, err := shop.CreateOrder(1, "", tc.plan, tc.method, "r", "text"); !errors.Is(err, ErrShopUnavailable) {
			t.Errorf("%s: err = %v, want ErrShopUnavailable", name, err)
		}
	}
	for range shopMaxPending {
		if _, err := shop.CreateOrder(2, "", on.Id, "card", "r", "text"); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := shop.CreateOrder(2, "", on.Id, "card", "r", "text"); !errors.Is(err, ErrShopTooManyPending) {
		t.Fatalf("order past the pending cap = %v", err)
	}
}

// Clearing the history must keep orders that still wait for money to be checked or a client
// to be created, the bought clients, and the id sequence the client emails are built from.
func TestShopClearOrdersKeepsUnfinishedOrders(t *testing.T) {
	shop, _ := seedShop(t)
	plan, err := shop.SavePlan(&model.ShopPlan{Name: "ovpn", Kind: "openvpn", Days: 10, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	order := func(tgID int64) int {
		t.Helper()
		o, err := shop.CreateOrder(tgID, "", plan.Id, "card", "tx", "text")
		if err != nil {
			t.Fatal(err)
		}
		return o.Id
	}
	pending, inFlight, rejected, bought := order(1), order(2), order(3), order(4)
	if _, err := shop.claim(inFlight, "approved"); err != nil {
		t.Fatal(err)
	}
	if _, err := shop.Reject(rejected); err != nil {
		t.Fatal(err)
	}
	approved, err := shop.Approve(bought)
	if err != nil {
		t.Fatal(err)
	}
	if err := shop.ClearOrders(); err != nil {
		t.Fatal(err)
	}
	left, err := shop.ListOrders(10)
	if err != nil {
		t.Fatal(err)
	}
	var ids []int
	for _, o := range left {
		ids = append(ids, o.Id)
	}
	if !slices.Equal(ids, []int{inFlight, pending}) {
		t.Fatalf("orders left = %v, want [%d %d]", ids, inFlight, pending)
	}
	if _, err := (&ClientService{}).GetRecordByEmail(nil, approved.ClientEmail); err != nil {
		t.Fatalf("bought client was removed: %v", err)
	}
	if next := order(4); next <= bought {
		t.Fatalf("order id %d was reused after the clear", next)
	}
}
