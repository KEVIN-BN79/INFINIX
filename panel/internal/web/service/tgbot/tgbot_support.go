package tgbot

import (
	"errors"
	"html"
	"strconv"
	"strings"

	"github.com/mymmrac/telego"
	tu "github.com/mymmrac/telego/telegoutil"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"
)

// Support chat. A customer opens it with a button and then just types; every
// line goes to the admins with reply / close / delete buttons, and an answer
// comes back into the same chat. Discord's !reply and the like use the same service.

const (
	supportCallbackPrefix = "sup:"
	supportChatState      = "support_chat"
	supportReplyState     = "support_reply:"
	supportShowLines      = 10
	supportListLimit      = 15
)

func isSupportCallback(data string) bool { return strings.HasPrefix(data, supportCallbackPrefix) }

func (t *Tgbot) supportBtn() telego.InlineKeyboardButton {
	return tu.InlineKeyboardButton(t.I18nBot("tgbot.support.button")).WithCallbackData(supportCallbackPrefix + "start")
}

func (t *Tgbot) handleSupportCallback(query *telego.CallbackQuery) {
	chatID := query.Message.GetChat().ID
	parts := strings.Split(strings.TrimPrefix(query.Data, supportCallbackPrefix), ":")
	t.answerSilent(query.ID)
	actor := callbackActor(query)
	switch parts[0] {
	case "start":
		userStateMgr.set(actor, supportChatState)
		t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.support.prompt"), tu.InlineKeyboard(tu.InlineKeyboardRow(
			tu.InlineKeyboardButton(t.I18nBot("tgbot.support.end")).WithCallbackData(supportCallbackPrefix+"end"))))
		return
	case "end":
		userStateMgr.clear(actor)
		t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.support.ended"))
		return
	}
	// Everything below is for the admins; a sales admin is not one.
	if !checkAdmin(query.From.ID) {
		return
	}
	svc := service.SupportService{}
	id := 0
	if len(parts) == 2 {
		id, _ = strconv.Atoi(parts[1])
	}
	switch {
	case parts[0] == "list":
		t.screenSupportList(chatID)
	case parts[0] == "v" && id > 0:
		t.screenSupportThread(chatID, id)
	case parts[0] == "r" && id > 0:
		userStateMgr.set(actor, supportReplyState+strconv.Itoa(id))
		t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.support.replyPrompt", "Id=="+strconv.Itoa(id)))
	case parts[0] == "c" && id > 0:
		t.supportResult(chatID, id, "tgbot.support.closed", func() error { _, err := svc.End(id); return err })
	case parts[0] == "d" && id > 0:
		t.supportResult(chatID, id, "tgbot.support.deleted", func() error { return svc.Delete(id) })
	}
}

func (t *Tgbot) supportResult(chatID int64, id int, okKey string, do func() error) {
	if err := do(); err != nil {
		t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.support.notFound", "Id=="+strconv.Itoa(id)))
		return
	}
	t.SendMsgToTgbot(chatID, t.I18nBot(okKey, "Id=="+strconv.Itoa(id)))
}

func (t *Tgbot) supportActions(id int) *telego.InlineKeyboardMarkup {
	sid := strconv.Itoa(id)
	return tu.InlineKeyboard(tu.InlineKeyboardRow(
		tu.InlineKeyboardButton(t.I18nBot("tgbot.support.reply")).WithCallbackData(supportCallbackPrefix+"r:"+sid),
		tu.InlineKeyboardButton(t.I18nBot("tgbot.support.close")).WithCallbackData(supportCallbackPrefix+"c:"+sid),
		tu.InlineKeyboardButton(t.I18nBot("tgbot.support.delete")).WithCallbackData(supportCallbackPrefix+"d:"+sid),
	))
}

func (t *Tgbot) screenSupportList(chatID int64) {
	threads, err := (&service.SupportService{}).ListOpen(supportListLimit)
	if err != nil || len(threads) == 0 {
		t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.support.none"))
		return
	}
	rows := make([][]telego.InlineKeyboardButton, 0, len(threads))
	for _, th := range threads {
		label := "💬 #" + strconv.Itoa(th.Id) + " · " + th.TgName
		rows = append(rows, tu.InlineKeyboardRow(tu.InlineKeyboardButton(label).
			WithCallbackData(supportCallbackPrefix+"v:"+strconv.Itoa(th.Id))))
	}
	t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.support.listTitle"), tu.InlineKeyboard(rows...))
}

func (t *Tgbot) screenSupportThread(chatID int64, id int) {
	svc := service.SupportService{}
	thread, err := svc.Get(id)
	if err != nil {
		t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.support.notFound", "Id=="+strconv.Itoa(id)))
		return
	}
	lines, _ := svc.Messages(id, supportShowLines)
	var body strings.Builder
	body.WriteString(t.I18nBot("tgbot.support.header", "Id=="+strconv.Itoa(id), "User=="+html.EscapeString(thread.TgName),
		"TgId=="+strconv.FormatInt(thread.TgUserID, 10)))
	for _, m := range lines {
		who := "👤"
		if m.FromAdmin {
			who = "🛠"
		}
		body.WriteString("\n" + who + " " + html.EscapeString(m.Text))
	}
	t.SendMsgToTgbot(chatID, body.String(), t.supportActions(id))
}

// handleSupportMessage is a customer's line in the open chat.
func (t *Tgbot) handleSupportMessage(message *telego.Message) {
	actor := messageActor(*message)
	if message.Text == "" {
		t.SendMsgToTgbot(message.Chat.ID, t.I18nBot("tgbot.support.textOnly"))
		return
	}
	name := strings.TrimSpace(message.From.FirstName + " " + message.From.LastName)
	if message.From.Username != "" {
		name += " @" + message.From.Username
	}
	_, err := (&service.SupportService{}).Send(message.From.ID, name, message.Text)
	switch {
	case errors.Is(err, service.ErrSupportRate):
		t.SendMsgToTgbot(message.Chat.ID, t.I18nBot("tgbot.support.rate"))
	case errors.Is(err, service.ErrSupportBusy):
		t.SendMsgToTgbot(message.Chat.ID, t.I18nBot("tgbot.support.busy"))
	case err != nil:
		logger.Warning("support: send failed:", err)
		t.SendMsgToTgbot(message.Chat.ID, t.I18nBot("tgbot.shop.unavailable"))
	default:
		userStateMgr.set(actor, supportChatState) // stay in the chat
		t.SendMsgToTgbot(message.Chat.ID, t.I18nBot("tgbot.support.sent"))
	}
}

// handleSupportReply is an admin's answer typed after pressing Reply.
func (t *Tgbot) handleSupportReply(message *telego.Message, state string) {
	userStateMgr.clear(messageActor(*message))
	if !checkAdmin(message.From.ID) {
		return
	}
	id, _ := strconv.Atoi(strings.TrimPrefix(state, supportReplyState))
	_, err := (&service.SupportService{}).Answer(id, message.Text)
	switch {
	case errors.Is(err, service.ErrSupportIsClosed), errors.Is(err, service.ErrSupportNotFound):
		t.SendMsgToTgbot(message.Chat.ID, t.I18nBot("tgbot.support.notFound", "Id=="+strconv.Itoa(id)))
	case err != nil:
		t.SendMsgToTgbot(message.Chat.ID, t.I18nBot("tgbot.support.replyFailed"))
	default:
		t.SendMsgToTgbot(message.Chat.ID, t.I18nBot("tgbot.support.replySent", "Id=="+strconv.Itoa(id)))
	}
}

func init() {
	// Every admin and sales admin hears when sales open or close.
	service.RegisterShopStateAnnouncer("telegram", func(open bool) {
		key := "tgbot.shop.nowClosed"
		if open {
			key = "tgbot.shop.nowOpen"
		}
		for _, chat := range shopStaff() {
			t := (&Tgbot{}).forUser(chat)
			t.SendMsgToTgbot(chat, t.I18nBot(key), t.shopToggleKeyboard(open))
		}
	})
	// A new customer line reaches every admin, in the admin's own bot language.
	service.RegisterSupportAnnouncer("telegram", func(ev service.SupportEvent) {
		for _, admin := range adminSnapshot() {
			t := (&Tgbot{}).forUser(admin)
			text := t.I18nBot("tgbot.support.incoming", "Id=="+strconv.Itoa(ev.Thread.Id),
				"User=="+html.EscapeString(ev.Thread.TgName), "TgId=="+strconv.FormatInt(ev.Thread.TgUserID, 10),
				"Text=="+html.EscapeString(ev.Text))
			t.SendMsgToTgbot(admin, text, t.supportActions(ev.Thread.Id))
		}
	})
	// An answer (from here or Discord) or a closed chat reaches the customer.
	service.SetSupportDeliverer(func(ev service.SupportEvent) {
		t := (&Tgbot{}).forUser(ev.Thread.TgUserID)
		switch ev.Kind {
		case "reply":
			t.SendMsgToTgbot(ev.Thread.TgUserID, t.I18nBot("tgbot.support.answer", "Text=="+html.EscapeString(ev.Text)),
				tu.InlineKeyboard(tu.InlineKeyboardRow(t.supportBtn())))
		case "closed":
			t.SendMsgToTgbot(ev.Thread.TgUserID, t.I18nBot("tgbot.support.closedForUser"))
		}
	})
}
