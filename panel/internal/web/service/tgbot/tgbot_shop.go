package tgbot

import (
	"context"
	"errors"
	"html"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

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
		var kb []*telego.InlineKeyboardMarkup
		if isShopStaff(chatID) {
			kb = append(kb, t.shopToggleKeyboard(cfg.Enabled))
		}
		if len(kb) > 0 {
			t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.shop.closed"), kb[0])
		} else {
			t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.shop.closed"))
		}
		return
	}
	plans, err := shop.ListPlans(true)
	if err != nil || len(plans) == 0 {
		t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.shop.noPlans"))
		return
	}
	rows := make([][]telego.InlineKeyboardButton, 0, len(plans))
	for _, p := range plans {
		label := t.shopKindLabel(p.Kind) + " · " + p.Name
		rows = append(rows, tu.InlineKeyboardRow(tu.InlineKeyboardButton(label).
			WithCallbackData(shopCallbackPrefix+"plan:"+strconv.Itoa(p.Id))))
	}
	if isShopStaff(chatID) {
		rows = append(rows, tu.InlineKeyboardRow(
			tu.InlineKeyboardButton(t.I18nBot("tgbot.shop.ordersBtn")).WithCallbackData(shopCallbackPrefix+"orders")))
	}
	if isShopStaff(chatID) {
		rows = append(rows, t.shopToggleKeyboard(true).InlineKeyboard...)
	}
	rows = append(rows, tu.InlineKeyboardRow(
		tu.InlineKeyboardButton(t.I18nBot("tgbot.shop.guideBtn")).WithCallbackData(shopCallbackPrefix+"guide"),
		tu.InlineKeyboardButton(t.I18nBot("tgbot.buttons.language")).WithCallbackData(cbLanguages),
	), tu.InlineKeyboardRow(t.supportBtn()))
	t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.shop.title"), tu.InlineKeyboard(rows...))
}

// shopToggleKeyboard is the staff button that closes the shop when it is open and opens it when closed.
func (t *Tgbot) shopToggleKeyboard(open bool) *telego.InlineKeyboardMarkup {
	label, data := t.I18nBot("tgbot.shop.closeBtn"), shopCallbackPrefix+"toggle:off"
	if !open {
		label, data = t.I18nBot("tgbot.shop.openBtn"), shopCallbackPrefix+"toggle:on"
	}
	return tu.InlineKeyboard(tu.InlineKeyboardRow(tu.InlineKeyboardButton(label).WithCallbackData(data)))
}

func (t *Tgbot) shopPlanText(p *model.ShopPlan) string {
	traffic, days := t.I18nBot("tgbot.shop.unlimited"), t.I18nBot("tgbot.shop.unlimited")
	if p.TotalGB > 0 {
		traffic = strconv.Itoa(p.TotalGB) + " GB"
	}
	if p.Days > 0 {
		days = t.I18nBot("tgbot.shop.days", "Days=="+strconv.Itoa(p.Days))
	}
	text := t.I18nBot("tgbot.shop.plan",
		"Name=="+p.Name, "Kind=="+t.shopKindLabel(p.Kind), "Traffic=="+traffic, "Days=="+days,
		"Card=="+service.PlanPrice(p, "card"), "Usdt=="+service.PlanPrice(p, "usdt"))
	if p.LimitIP > 0 {
		text += "\n" + t.I18nBot("tgbot.shop.usersLine", "Users=="+strconv.Itoa(p.LimitIP))
	}
	return text
}

func (t *Tgbot) handleShopCallback(query *telego.CallbackQuery) {
	chatID := query.Message.GetChat().ID
	parts := strings.Split(strings.TrimPrefix(query.Data, shopCallbackPrefix), ":")
	t.answerSilent(query.ID)
	shop := service.ShopService{}
	switch {
	case parts[0] == "list":
		t.screenShop(chatID)
	case parts[0] == "toggle" && len(parts) == 2:
		if !isShopStaff(chatID) {
			return
		}
		on := parts[1] == "on"
		if err := shop.SetEnabled(on); err != nil {
			logger.Warning("tgbot: shop switch:", err)
			t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.wentWrong"))
			return
		}
		note := t.I18nBot("tgbot.shop.nowClosed")
		if on {
			note = t.I18nBot("tgbot.shop.nowOpen")
		}
		t.SendMsgToTgbot(chatID, note, t.shopToggleKeyboard(on))
	case parts[0] == "guide":
		t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.shop.guide"), tu.InlineKeyboard(tu.InlineKeyboardRow(
			tu.InlineKeyboardButton(t.I18nBot("tgbot.shop.buyBtn")).WithCallbackData(shopCallbackPrefix+"list"))))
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
		t.SendMsgToTgbot(chatID, text, tu.InlineKeyboard(tu.InlineKeyboardRow(
			tu.InlineKeyboardButton(t.I18nBot("tgbot.shop.back")).WithCallbackData(shopCallbackPrefix+"plan:"+parts[1]))))
	case (parts[0] == "ok" || parts[0] == "no") && len(parts) == 2:
		if !isShopStaff(query.From.ID) {
			return
		}
		id, _ := strconv.Atoi(parts[1])
		by := strings.TrimSpace(query.From.FirstName + " " + query.From.LastName)
		if query.From.Username != "" {
			by += " @" + query.From.Username
		}
		t.decideShopOrder(chatID, id, parts[0] == "ok", by)
	case parts[0] == "orders":
		if isShopStaff(query.From.ID) {
			t.screenPendingOrders(chatID)
		}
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
	for _, chat := range shopStaff() {
		t.sendOrderTo(chat, order)
	}
}

// sendOrderTo shows one order, with its receipt, to one staff chat.
func (t *Tgbot) sendOrderTo(chat int64, order *model.ShopOrder) {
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
	t.sendOrderCard(chat, order, text)
}

func (t *Tgbot) sendOrderCard(chat int64, order *model.ShopOrder, text string) {
	id := strconv.Itoa(order.Id)
	markup := tu.InlineKeyboard(tu.InlineKeyboardRow(
		tu.InlineKeyboardButton(t.I18nBot("tgbot.shop.approve")).WithCallbackData(shopCallbackPrefix+"ok:"+id),
		tu.InlineKeyboardButton(t.I18nBot("tgbot.shop.reject")).WithCallbackData(shopCallbackPrefix+"no:"+id),
	))
	if order.ReceiptKind == "text" || liveBot() == nil {
		t.SendMsgToTgbot(chat, text, markup)
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	var err error
	if order.ReceiptKind == "photo" {
		_, err = liveBot().SendPhoto(ctx, &telego.SendPhotoParams{ChatID: tu.ID(chat), Photo: tu.FileFromID(order.Receipt), Caption: text, ParseMode: "HTML", ReplyMarkup: markup})
	} else {
		_, err = liveBot().SendDocument(ctx, &telego.SendDocumentParams{ChatID: tu.ID(chat), Document: tu.FileFromID(order.Receipt), Caption: text, ParseMode: "HTML", ReplyMarkup: markup})
	}
	if err != nil {
		logger.Warning("shop: sending order failed:", err)
		t.SendMsgToTgbot(chat, text, markup)
	}
}

func (t *Tgbot) decideShopOrder(chatID int64, id int, approve bool, by string) {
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
	t.notifyStaffDecision(order, approve, by, chatID)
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
	subURL, _, err := t.buildSubscriptionURLs(order.ClientEmail)
	if err != nil {
		subURL = ""
	}
	text := t.shopDelivery(order, subURL)
	if order.Kind == "openvpn" || order.Kind == "l2tp" {
		// A tunnel-only plan has nothing to scan. OpenVPN: login, then the .ovpn file;
		// L2TP: the link and its connection details.
		t.SendMsgToTgbot(order.TgUserID, text)
		if order.Kind == "openvpn" {
			t.sendOvpnFile(order.TgUserID, order.ClientEmail, subURL)
		}
		return
	}
	// One message: the QR is the picture and the delivery is its caption. Telegram caps a
	// caption at 1024 characters; a longer delivery goes as text followed by the QR.
	if subURL != "" && utf8.RuneCountInString(text) <= 1024 && t.sendShopQR(order.TgUserID, subURL, text) {
		return
	}
	t.SendMsgToTgbot(order.TgUserID, text)
	t.sendShopQR(order.TgUserID, subURL, "")
}

// sendOvpnFile sends the customer's OpenVPN profile as a file, addressed to the
// host the subscription link names.
func (t *Tgbot) sendOvpnFile(chatID int64, email, subURL string) {
	bot := liveBot()
	u, err := url.Parse(subURL)
	if bot == nil || err != nil || u.Hostname() == "" {
		return
	}
	info, err := (&service.OpenVPNService{}).ClientInfo(email, u.Hostname())
	if err != nil || info.Profile == "" {
		logger.Warning("shop: OpenVPN profile unavailable:", err)
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if _, err = bot.SendDocument(ctx, &telego.SendDocumentParams{
		ChatID: tu.ID(chatID), Document: tu.FileFromBytes([]byte(info.Profile), info.FileName),
	}); err != nil {
		logger.Warning("shop: sending OpenVPN profile failed:", err)
	}
}

// sendShopQR sends the subscription link as a QR code the customer can scan
// from another screen. It follows the text, so a failed picture loses nothing.
func (t *Tgbot) sendShopQR(chatID int64, subURL, caption string) bool {
	bot := liveBot()
	if subURL == "" || bot == nil {
		return false
	}
	code, err := qrPNG(subURL, 360)
	if err != nil {
		logger.Warning("shop: QR failed:", err)
		return false
	}
	if caption == "" {
		caption = t.I18nBot("tgbot.shop.qrCaption")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if _, err = bot.SendPhoto(ctx, &telego.SendPhotoParams{
		ChatID: tu.ID(chatID), Photo: tu.FileFromBytes(code, "qr.png"),
		Caption: caption, ParseMode: "HTML",
	}); err != nil {
		logger.Warning("shop: sending QR failed:", err)
		return false
	}
	return true
}

// shopDelivery is the customer's config: the subscription page, which also
// shows OpenVPN/L2TP details, plus the tunnel login when the plan has one.
func (t *Tgbot) shopDelivery(order *model.ShopOrder, subURL string) string {
	text := t.I18nBot("tgbot.shop.approved", "Id=="+strconv.Itoa(order.Id), "Email=="+order.ClientEmail)
	if subURL != "" {
		text += "\n\n" + t.I18nBot("tgbot.shop.subLink", "URL=="+subURL)
	}
	if order.Kind == "all" {
		// The subscription page already holds every service of the plan, with logins.
		if subURL != "" {
			text += "\n\n" + t.I18nBot("tgbot.shop.allInLink")
		}
		return text
	}
	if order.Kind == "openvpn" {
		// Without a server address ClientInfo errs, yet the login it read is still right.
		if info, _ := (&service.OpenVPNService{}).ClientInfo(order.ClientEmail, ""); info.Username != "" {
			text += "\n\n" + t.I18nBot("tgbot.shop.tunnelLogin", "User=="+info.Username, "Pass=="+info.Password)
			if subURL != "" {
				text += "\n" + t.I18nBot("tgbot.shop.ovpnProfile", "URL=="+strings.TrimRight(subURL, "/")+"/openvpn")
			}
		}
	}
	if order.Kind == "l2tp" && subURL != "" {
		if u, err := url.Parse(subURL); err == nil && u.Hostname() != "" {
			if l2, err := (&service.L2TPService{}).ClientInfo(order.ClientEmail, u.Hostname()); err == nil && l2.Username != "" {
				text += "\n\n" + t.I18nBot("tgbot.shop.l2tpInfo", "Server=="+l2.Server, "PSK=="+l2.PSK, "User=="+l2.Username, "Pass=="+l2.Password)
			}
		}
	}
	return text
}

// parseSalesIDs reads the sales admins' Telegram IDs; anything that is not a positive number is skipped.
func parseSalesIDs(raw string) []int64 {
	var ids []int64
	for part := range strings.SplitSeq(raw, ",") {
		if id, err := strconv.ParseInt(strings.TrimSpace(part), 10, 64); err == nil && id > 0 && !slices.Contains(ids, id) {
			ids = append(ids, id)
		}
	}
	return ids
}

func salesSnapshot() []int64 {
	tgBotMutex.Lock()
	defer tgBotMutex.Unlock()
	return slices.Clone(salesIds)
}

// isSalesAdmin reports a sales admin: they approve and reject orders and nothing else.
func isSalesAdmin(tgID int64) bool { return slices.Contains(salesSnapshot(), tgID) }

// isShopStaff is who may decide an order: the admins and the sales admins.
func isShopStaff(tgID int64) bool { return checkAdmin(tgID) || isSalesAdmin(tgID) }

// shopStaff lists every chat that hears about orders, once each.
func shopStaff() []int64 {
	staff := adminSnapshot()
	for _, id := range salesSnapshot() {
		if !slices.Contains(staff, id) {
			staff = append(staff, id)
		}
	}
	return staff
}

// screenPendingOrders shows each waiting order with its approve / reject buttons.
func (t *Tgbot) screenPendingOrders(chatID int64) {
	orders, err := (&service.ShopService{}).ListPendingOrders(10)
	if err != nil || len(orders) == 0 {
		t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.shop.noPending"))
		return
	}
	for i := range orders {
		t.sendOrderTo(chatID, &orders[i])
	}
}

// notifyStaffDecision tells the other staff who decided an order and how.
func (t *Tgbot) notifyStaffDecision(order *model.ShopOrder, approve bool, byName string, exceptChat int64) {
	key := "tgbot.shop.staffRejected"
	if approve {
		key = "tgbot.shop.staffApproved"
	}
	text := t.I18nBot(key, "Id=="+strconv.Itoa(order.Id), "By=="+html.EscapeString(byName))
	for _, chat := range shopStaff() {
		if chat != exceptChat {
			t.SendMsgToTgbot(chat, text)
		}
	}
}
