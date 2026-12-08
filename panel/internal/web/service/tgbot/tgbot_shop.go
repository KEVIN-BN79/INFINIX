package tgbot

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/mymmrac/telego"
	tu "github.com/mymmrac/telego/telegoutil"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"
)

// Shop buttons carry raw data under this prefix: strangers have no hash storage
// slot, and every payload stays far below Telegram's 64-byte cap.
const shopCallbackPrefix = "shop:"

const shopReceiptState = "shop_receipt:"

func isShopCallback(data string) bool { return strings.HasPrefix(data, shopCallbackPrefix) }

func shopOpen() bool {
	cfg, err := (&service.ShopService{}).GetConfig()
	return err == nil && cfg.Enabled && len(cfg.PaymentMethods()) > 0
}

func (t *Tgbot) shopKindLabel(kind string) string {
	switch kind {
	case "v2ray":
		return t.I18nBot("tgbot.shop.kindV2ray")
	case "openvpn":
		return t.I18nBot("tgbot.shop.kindOpenvpn")
	case "l2tp":
		return t.I18nBot("tgbot.shop.kindL2tp")
	}
	return t.I18nBot("tgbot.shop.kindAll")
}

// screenShop lists the plans on sale; a closed shop says so instead.
func (t *Tgbot) screenShop(chatID int64) {
	shop := service.ShopService{}
	cfg, err := shop.GetConfig()
	if err != nil || !cfg.Enabled || len(cfg.PaymentMethods()) == 0 {
		t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.shop.closed"))
		return
	}
	plans, err := shop.ListPlans(true)
	if err != nil || len(plans) == 0 {
		t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.shop.noPlans"))
		return
	}
	rows := make([][]telego.InlineKeyboardButton, 0, len(plans))
	for _, p := range plans {
		label := p.Name + " · " + t.shopKindLabel(p.Kind)
		rows = append(rows, tu.InlineKeyboardRow(tu.InlineKeyboardButton(label).
			WithCallbackData(shopCallbackPrefix+"plan:"+strconv.Itoa(p.Id))))
	}
	rows = append(rows, tu.InlineKeyboardRow(tu.InlineKeyboardButton(t.I18nBot("tgbot.buttons.language")).WithCallbackData(cbLanguages)))
	t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.shop.title"), tu.InlineKeyboard(rows...))
}

func (t *Tgbot) shopPlanText(p *model.ShopPlan) string {
	traffic, days := t.I18nBot("tgbot.shop.unlimited"), t.I18nBot("tgbot.shop.unlimited")
	if p.TotalGB > 0 {
		traffic = strconv.Itoa(p.TotalGB) + " GB"
	}
	if p.Days > 0 {
		days = t.I18nBot("tgbot.shop.days", "Days=="+strconv.Itoa(p.Days))
	}
	return t.I18nBot("tgbot.shop.plan",
		"Name=="+p.Name, "Kind=="+t.shopKindLabel(p.Kind), "Traffic=="+traffic, "Days=="+days,
		"Card=="+service.PlanPrice(p, "card"), "Usdt=="+service.PlanPrice(p, "usdt"))
}

func (t *Tgbot) handleShopCallback(query *telego.CallbackQuery) {
	chatID := query.Message.GetChat().ID
	parts := strings.Split(strings.TrimPrefix(query.Data, shopCallbackPrefix), ":")
	t.answerSilent(query.ID)
	shop := service.ShopService{}
	switch {
	case parts[0] == "list":
		t.screenShop(chatID)
	case parts[0] == "plan" && len(parts) == 2:
		id, _ := strconv.Atoi(parts[1])
		plan, err := shop.GetPlan(id)
		cfg, cfgErr := shop.GetConfig()
		if err != nil || cfgErr != nil || !plan.Enabled || !cfg.Enabled {
			t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.shop.unavailable"))
			return
		}
		var row []telego.InlineKeyboardButton
		for _, m := range cfg.PaymentMethods() {
			label := t.I18nBot("tgbot.shop.payByCard")
			if m == "usdt" {
				label = t.I18nBot("tgbot.shop.payByUsdt")
			}
			row = append(row, tu.InlineKeyboardButton(label).WithCallbackData(shopCallbackPrefix+"pay:"+parts[1]+":"+m))
		}
		back := tu.InlineKeyboardRow(tu.InlineKeyboardButton(t.I18nBot("tgbot.shop.back")).WithCallbackData(shopCallbackPrefix + "list"))
		t.SendMsgToTgbot(chatID, t.shopPlanText(plan)+"\n\n"+t.I18nBot("tgbot.shop.choosePayment"), tu.InlineKeyboard(row, back))
	case parts[0] == "pay" && len(parts) == 3:
		id, _ := strconv.Atoi(parts[1])
		plan, err := shop.GetPlan(id)
		cfg, cfgErr := shop.GetConfig()
		if err != nil || cfgErr != nil || !plan.Enabled {
			t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.shop.unavailable"))
			return
		}
		var text string
		switch parts[2] {
		case "card":
			text = t.I18nBot("tgbot.shop.payCard", "Amount=="+service.PlanPrice(plan, "card"), "Card=="+cfg.CardNumber, "Holder=="+cfg.CardHolder)
		case "usdt":
			text = t.I18nBot("tgbot.shop.payUsdt", "Amount=="+service.PlanPrice(plan, "usdt"), "Address=="+cfg.UsdtAddress, "Network=="+cfg.UsdtNetwork)
		default:
			return
		}
		userStateMgr.set(callbackActor(query), shopReceiptState+parts[1]+":"+parts[2])
		t.SendMsgToTgbot(chatID, text)
	case (parts[0] == "ok" || parts[0] == "no") && len(parts) == 2:
		if !checkAdmin(query.From.ID) {
			return
		}
		id, _ := strconv.Atoi(parts[1])
		t.decideShopOrder(chatID, id, parts[0] == "ok")
	}
}

// handleShopReceipt turns the customer's receipt (photo, file or text) into an
// order and shows it to every admin with approve / reject buttons.
func (t *Tgbot) handleShopReceipt(message *telego.Message, state string) {
	userStateMgr.clear(messageActor(*message))
	parts := strings.Split(strings.TrimPrefix(state, shopReceiptState), ":")
	if len(parts) != 2 {
		return
	}
	planID, _ := strconv.Atoi(parts[0])
	receipt, kind := strings.TrimSpace(message.Text), "text"
	switch {
	case len(message.Photo) > 0:
		receipt, kind = message.Photo[len(message.Photo)-1].FileID, "photo"
	case message.Document != nil:
		receipt, kind = message.Document.FileID, "document"
	}
	if receipt == "" {
		t.SendMsgToTgbot(message.Chat.ID, t.I18nBot("tgbot.shop.unavailable"))
		return
	}
	name := strings.TrimSpace(message.From.FirstName + " " + message.From.LastName)
	if message.From.Username != "" {
		name += " @" + message.From.Username
	}
	order, err := (&service.ShopService{}).CreateOrder(message.From.ID, name, planID, parts[1], receipt, kind)
	switch {
	case errors.Is(err, service.ErrShopTooManyPending):
		t.SendMsgToTgbot(message.Chat.ID, t.I18nBot("tgbot.shop.tooMany"))
		return
	case err != nil:
		logger.Warning("shop: order failed:", err)
		t.SendMsgToTgbot(message.Chat.ID, t.I18nBot("tgbot.shop.unavailable"))
		return
	}
	t.SendMsgToTgbot(message.Chat.ID, t.I18nBot("tgbot.shop.orderSent", "Id=="+strconv.Itoa(order.Id)))
	t.notifyAdminsOfOrder(order)
}

func (t *Tgbot) notifyAdminsOfOrder(order *model.ShopOrder) {
	method := t.I18nBot("tgbot.shop.payByCard")
	if order.Method == "usdt" {
		method = t.I18nBot("tgbot.shop.payByUsdt")
	}
	receipt := ""
	if order.ReceiptKind == "text" {
		receipt = order.Receipt
	}
	text := t.I18nBot("tgbot.shop.adminOrder", "Id=="+strconv.Itoa(order.Id), "User=="+order.TgName,
		"TgId=="+strconv.FormatInt(order.TgUserID, 10), "Plan=="+order.PlanName, "Kind=="+t.shopKindLabel(order.Kind),
		"Amount=="+order.Amount, "Method=="+method, "Receipt=="+receipt)
	id := strconv.Itoa(order.Id)
	markup := tu.InlineKeyboard(tu.InlineKeyboardRow(
		tu.InlineKeyboardButton(t.I18nBot("tgbot.shop.approve")).WithCallbackData(shopCallbackPrefix+"ok:"+id),
		tu.InlineKeyboardButton(t.I18nBot("tgbot.shop.reject")).WithCallbackData(shopCallbackPrefix+"no:"+id),
	))
	for _, admin := range adminSnapshot() {
		if order.ReceiptKind == "text" {
			t.SendMsgToTgbot(admin, text, markup)
			continue
		}
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		var err error
		if order.ReceiptKind == "photo" {
			_, err = liveBot().SendPhoto(ctx, &telego.SendPhotoParams{ChatID: tu.ID(admin), Photo: tu.FileFromID(order.Receipt), Caption: text, ParseMode: "HTML", ReplyMarkup: markup})
		} else {
			_, err = liveBot().SendDocument(ctx, &telego.SendDocumentParams{ChatID: tu.ID(admin), Document: tu.FileFromID(order.Receipt), Caption: text, ParseMode: "HTML", ReplyMarkup: markup})
		}
		cancel()
		if err != nil {
			logger.Warning("shop: sending order to admin failed:", err)
			t.SendMsgToTgbot(admin, text, markup)
		}
	}
}

func (t *Tgbot) decideShopOrder(chatID int64, id int, approve bool) {
	order, err := (&service.ShopService{}).Decide(id, approve)
	switch {
	case errors.Is(err, service.ErrShopOrderDecided):
		t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.shop.decided"))
		return
	case err != nil:
		t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.shop.approveFailed", "Error=="+err.Error()))
		return
	}
	idText := strconv.Itoa(order.Id)
	if approve {
		t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.shop.adminApproved", "Id=="+idText, "Email=="+order.ClientEmail))
	} else {
		t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.shop.adminRejected", "Id=="+idText))
	}
}

// Every bot that decides an order (Telegram, Discord) reaches the buyer through
// this one deliverer, in the buyer's own bot language.
func init() {
	service.SetShopDeliverer(func(order model.ShopOrder) {
		(&Tgbot{}).forUser(order.TgUserID).sendShopOutcome(&order)
	})
}

func (t *Tgbot) sendShopOutcome(order *model.ShopOrder) {
	if order.Status == "rejected" {
		t.SendMsgToTgbot(order.TgUserID, t.I18nBot("tgbot.shop.rejected", "Id=="+strconv.Itoa(order.Id)))
		return
	}
	t.SendMsgToTgbot(order.TgUserID, t.shopDelivery(order))
}

// shopDelivery is the customer's config: the subscription page, which also
// shows OpenVPN/L2TP details, plus the tunnel login when the plan has one.
func (t *Tgbot) shopDelivery(order *model.ShopOrder) string {
	text := t.I18nBot("tgbot.shop.approved", "Id=="+strconv.Itoa(order.Id), "Email=="+order.ClientEmail)
	if subURL, _, err := t.buildSubscriptionURLs(order.ClientEmail); err == nil {
		text += "\n" + t.I18nBot("tgbot.messages.subURL", "URL=="+subURL)
	}
	if order.Kind != "v2ray" {
		// Without a server address ClientInfo errs, yet the login it read is still right.
		if info, _ := (&service.OpenVPNService{}).ClientInfo(order.ClientEmail, ""); info.Username != "" {
			text += "\n" + t.I18nBot("tgbot.shop.tunnelLogin", "User=="+info.Username, "Pass=="+info.Password)
		} else if l2, _ := (&service.L2TPService{}).ClientInfo(order.ClientEmail, ""); l2.Username != "" {
			text += "\n" + t.I18nBot("tgbot.shop.tunnelLogin", "User=="+l2.Username, "Pass=="+l2.Password)
		}
	}
	return text
}
