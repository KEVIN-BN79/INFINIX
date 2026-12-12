package tgbot

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/mymmrac/telego"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/dbtest"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/locale"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"
)

func supportTestEnv(t *testing.T) func(chat int64) string {
	t.Helper()
	dbtest.InitDB(t, filepath.Join(t.TempDir(), "infinix.db"))
	prev := locale.SwapBotLocalizer(nil)
	locale.SwapBotLocalizer(prev)
	if err := locale.InitLocalizer(os.DirFS("../.."), shopTestLang{}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { locale.SwapBotLocalizer(prev) })
	return recordingTelegram(t)
}

// A sales admin hears of every order, may approve or reject it, and the other
// staff are told who decided; a stranger may do none of it.
func TestSalesAdminDecidesOrders(t *testing.T) {
	sent := supportTestEnv(t)
	shop := &service.ShopService{}
	if err := shop.SetConfig(service.ShopConfig{Enabled: true, CardNumber: "6037-1111", CardHolder: "Ali"}); err != nil {
		t.Fatal(err)
	}
	plan, err := shop.SavePlan(&model.ShopPlan{Name: "ovpn", Kind: "openvpn", Days: 30, PriceToman: 1000, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	tgBotMutex.Lock()
	salesIds = []int64{800}
	tgBotMutex.Unlock()
	t.Cleanup(func() { tgBotMutex.Lock(); salesIds = nil; tgBotMutex.Unlock() })

	order, err := shop.CreateOrder(555, "Sara", plan.Id, "card", "receipt text", "text")
	if err != nil {
		t.Fatal(err)
	}
	tb := &Tgbot{}
	tb.notifyAdminsOfOrder(order)
	if !strings.Contains(sent(800), "Sara") || !strings.Contains(sent(900), "Sara") {
		t.Fatalf("sales %q / admin %q did not get the order", sent(800), sent(900))
	}

	tb.handleShopCallback(shopTap(555, 555, "shop:ok:"+strconv.Itoa(order.Id)))
	if o, _ := shop.GetOrder(order.Id); o.Status != "pending" {
		t.Fatalf("a stranger decided an order: %s", o.Status)
	}

	query := shopTap(800, 800, "shop:ok:"+strconv.Itoa(order.Id))
	query.From.FirstName = "Reza"
	tb.handleShopCallback(query)
	if o, _ := shop.GetOrder(order.Id); o.Status != "approved" {
		t.Fatalf("the sales admin could not approve: %s", o.Status)
	}
	if !strings.Contains(sent(900), "Reza") {
		t.Fatalf("the admin was not told who approved: %q", sent(900))
	}
}

// A customer's line reaches the admins with action buttons, the admin's answer
// reaches the customer, and only admins may use the buttons.
func TestSupportChatReachesAdminsAndBack(t *testing.T) {
	sent := supportTestEnv(t)
	tb := &Tgbot{}
	const customer = int64(555)

	tb.handleSupportCallback(shopTap(customer, customer, "sup:start"))
	if state, ok := userStateMgr.get(chatUser{chatID: customer, userID: customer}); !ok || state != supportChatState {
		t.Fatalf("customer is not in the chat: %q %v", state, ok)
	}
	tb.handleSupportMessage(&telego.Message{Chat: telego.Chat{ID: customer}, From: &telego.User{ID: customer, FirstName: "Sara"}, Text: "my config is slow"})
	// The announcer runs in a goroutine; wait for it through the recorder.
	waitFor(t, func() bool { return strings.Contains(sent(900), "my config is slow") })

	threads, _ := (&service.SupportService{}).ListOpen(5)
	if len(threads) != 1 {
		t.Fatalf("threads = %d", len(threads))
	}
	id := strconv.Itoa(threads[0].Id)

	// A customer may not use the admin buttons.
	tb.handleSupportCallback(shopTap(customer, customer, "sup:d:"+id))
	if _, err := (&service.SupportService{}).Get(threads[0].Id); err != nil {
		t.Fatal("a customer deleted a chat")
	}

	tb.handleSupportCallback(shopTap(900, 900, "sup:r:"+id))
	state, _ := userStateMgr.get(chatUser{chatID: 900, userID: 900})
	tb.handleSupportReply(&telego.Message{Chat: telego.Chat{ID: 900}, From: &telego.User{ID: 900}, Text: "try another server"}, state)
	waitFor(t, func() bool { return strings.Contains(sent(customer), "try another server") })

	tb.handleSupportCallback(shopTap(900, 900, "sup:d:"+id))
	if _, err := (&service.SupportService{}).Get(threads[0].Id); err == nil {
		t.Fatal("the admin could not delete the chat")
	}
}

func waitFor(t *testing.T, ok func() bool) {
	t.Helper()
	for i := 0; i < 100; i++ {
		if ok() {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("condition not met in time")
}
