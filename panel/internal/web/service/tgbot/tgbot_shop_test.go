package tgbot

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/mymmrac/telego"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/dbtest"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/locale"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"
)

type shopTestLang struct{}

func (shopTestLang) GetTgLang() (string, error) { return "en-US", nil }

type shopSentMessage struct {
	ChatID  int64  `json:"chat_id"`
	Text    string `json:"text"`
	Caption string `json:"caption"`
}

// recordingTelegram answers every send and keeps what was sent, by chat.
func recordingTelegram(t *testing.T) func(chat int64) string {
	t.Helper()
	var mu sync.Mutex
	sent := map[int64][]string{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var m shopSentMessage
		if strings.HasPrefix(r.Header.Get("Content-Type"), "multipart/") {
			// A photo upload carries its fields as form values.
			if r.ParseMultipartForm(8<<20) == nil {
				m.ChatID, _ = strconv.ParseInt(r.FormValue("chat_id"), 10, 64)
				m.Caption = r.FormValue("caption")
			}
		} else {
			body, _ := io.ReadAll(r.Body)
			_ = json.Unmarshal(body, &m)
		}
		mu.Lock()
		sent[m.ChatID] = append(sent[m.ChatID], m.Text+m.Caption)
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true,"result":{"message_id":1,"date":0,"chat":{"id":1,"type":"private"}}}`))
	}))
	t.Cleanup(srv.Close)
	swapTestBot(t, srv.URL)
	origRunning, origAdmins := isRunning, adminIds
	isRunning, adminIds = true, []int64{900}
	t.Cleanup(func() { isRunning, adminIds = origRunning, origAdmins })
	return func(chat int64) string {
		mu.Lock()
		defer mu.Unlock()
		return strings.Join(sent[chat], "\n---\n")
	}
}

func shopTap(chat, from int64, data string) *telego.CallbackQuery {
	return &telego.CallbackQuery{ID: "q", From: telego.User{ID: from}, Data: data, Message: &telego.Message{Chat: telego.Chat{ID: chat}}}
}

// A stranger buys an OpenVPN plan, the receipt reaches the admin, and only the
// admin's approval delivers the subscription link and the tunnel login.
func TestShopPurchaseFromReceiptToDelivery(t *testing.T) {
	dbtest.InitDB(t, filepath.Join(t.TempDir(), "infinix.db"))
	prev := locale.SwapBotLocalizer(nil)
	locale.SwapBotLocalizer(prev)
	if err := locale.InitLocalizer(os.DirFS("../.."), shopTestLang{}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { locale.SwapBotLocalizer(prev) })
	sent := recordingTelegram(t)
	shop := &service.ShopService{}
	if err := shop.SetConfig(service.ShopConfig{Enabled: true, CardNumber: "6037-1111", CardHolder: "Ali"}); err != nil {
		t.Fatal(err)
	}
	if err := database.GetDB().Create(&model.Setting{Key: "openvpnEnable", Value: "true"}).Error; err != nil {
		t.Fatal(err)
	}
	plan, err := shop.SavePlan(&model.ShopPlan{Name: "ovpn-30", Kind: "openvpn", Days: 30, PriceToman: 90000, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	tb := &Tgbot{}
	const customer = int64(555)

	tb.handleShopCallback(shopTap(customer, customer, "shop:pay:"+strconv.Itoa(plan.Id)+":card"))
	if got := sent(customer); !strings.Contains(got, "6037-1111") || !strings.Contains(got, "90000 Toman") {
		t.Fatalf("payment instructions = %q", got)
	}
	state, ok := userStateMgr.get(chatUser{chatID: customer, userID: customer})
	if !ok {
		t.Fatal("the bot is not waiting for a receipt")
	}
	tb.handleShopReceipt(&telego.Message{
		Chat: telego.Chat{ID: customer}, From: &telego.User{ID: customer, FirstName: "Sara"},
		Photo: []telego.PhotoSize{{FileID: "small"}, {FileID: "receipt-file"}},
	}, state)
	if got := sent(900); !strings.Contains(got, "ovpn-30") || !strings.Contains(got, "Sara") {
		t.Fatalf("admin was not shown the order: %q", got)
	}

	tb.handleShopCallback(shopTap(customer, customer, "shop:ok:1"))
	if order, _ := shop.GetOrder(1); order.Status != "pending" {
		t.Fatalf("a customer approved their own order: %s", order.Status)
	}

	tb.handleShopCallback(shopTap(900, 900, "shop:ok:1"))
	order, _ := shop.GetOrder(1)
	rec, err := (&service.ClientService{}).GetRecordByEmail(nil, order.ClientEmail)
	if err != nil {
		t.Fatalf("approval created no client: %v", err)
	}
	info, _ := (&service.OpenVPNService{}).ClientInfo(order.ClientEmail, "")
	got := sent(customer)
	if !strings.Contains(got, rec.SubID) || info.Username == "" || !strings.Contains(got, info.Username) {
		t.Fatalf("delivery lacks the sub link %q or login %q:\n%s", rec.SubID, info.Username, got)
	}
}
