package tgbot

import (
	"html"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/mymmrac/telego"
	tu "github.com/mymmrac/telego/telegoutil"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"
)

// Admin tools for moving to another server and for the filter check. Buttons carry
// raw data under these prefixes; every action re-checks that the sender is an admin.
const (
	migrationCallbackPrefix = "mig:"
	filterCallbackPrefix    = "flt:"
	filterPickerMax         = 40
)

func isMigrationCallback(data string) bool {
	return strings.HasPrefix(data, migrationCallbackPrefix) || strings.HasPrefix(data, filterCallbackPrefix)
}

func (t *Tgbot) migrationRows() [][]telego.InlineKeyboardButton {
	return [][]telego.InlineKeyboardButton{
		tu.InlineKeyboardRow(tu.InlineKeyboardButton(t.I18nBot("tgbot.migration.announceBtn")).WithCallbackData(migrationCallbackPrefix + "a")),
		tu.InlineKeyboardRow(tu.InlineKeyboardButton(t.I18nBot("tgbot.migration.restoreBtn")).WithCallbackData(migrationCallbackPrefix + "r")),
		tu.InlineKeyboardRow(tu.InlineKeyboardButton(t.I18nBot("tgbot.migration.filterBtn")).WithCallbackData(filterCallbackPrefix + "menu")),
	}
}

func (t *Tgbot) handleMigrationCallback(query *telego.CallbackQuery) {
	chatID := query.Message.GetChat().ID
	t.answerSilent(query.ID)
	if !checkAdmin(query.From.ID) {
		return
	}
	if strings.HasPrefix(query.Data, filterCallbackPrefix) {
		t.handleFilterCallback(chatID, strings.TrimPrefix(query.Data, filterCallbackPrefix))
		return
	}
	parts := strings.Split(strings.TrimPrefix(query.Data, migrationCallbackPrefix), ":")
	svc := service.MigrationService{}
	kind, confirmKey := service.MigrationMoving, "tgbot.migration.confirmAnnounce"
	if parts[0] == "r" {
		kind, confirmKey = service.MigrationRestored, "tgbot.migration.confirmRestore"
	} else if parts[0] != "a" {
		return
	}
	if len(parts) == 1 {
		list, err := svc.Customers(kind)
		if err != nil {
			t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.wentWrong"))
			return
		}
		t.SendMsgToTgbot(chatID, t.I18nBot(confirmKey, "Count=="+strconv.Itoa(len(list))), tu.InlineKeyboard(tu.InlineKeyboardRow(
			tu.InlineKeyboardButton(t.I18nBot("tgbot.migration.yes")).WithCallbackData(query.Data+":y"),
			t.btn("tgbot.buttons.back", cbHome))))
		return
	}
	var n int
	var err error
	if kind == service.MigrationMoving {
		n, err = svc.Announce("")
	} else {
		n, err = svc.Restore()
	}
	if err != nil {
		logger.Warning("tgbot: migration broadcast:", err)
		t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.migration.busy"))
		return
	}
	t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.migration.started", "Count=="+strconv.Itoa(n)))
}

func (t *Tgbot) handleFilterCallback(chatID int64, arg string) {
	svc := service.FilterCheckService{}
	if arg == "menu" {
		list, err := svc.Countries()
		if err != nil || len(list) == 0 {
			t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.migration.filterFailed"))
			return
		}
		if len(list) > filterPickerMax {
			list = list[:filterPickerMax]
		}
		var rows [][]telego.InlineKeyboardButton
		for i := 0; i < len(list); i += 4 {
			var row []telego.InlineKeyboardButton
			for _, cc := range list[i:min(i+4, len(list))] {
				row = append(row, tu.InlineKeyboardButton(strings.ToUpper(cc)).WithCallbackData(filterCallbackPrefix+"c:"+cc))
			}
			rows = append(rows, row)
		}
		rows = append(rows, t.backRow())
		t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.migration.filterPick"), tu.InlineKeyboard(rows...))
		return
	}
	cc, ok := strings.CutPrefix(arg, "c:")
	if !ok || len(cc) != 2 {
		return
	}
	t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.migration.filterRunning", "Country=="+strings.ToUpper(cc)))
	go runBotHandler(func() {
		res, err := svc.Check(cc, true)
		if err != nil {
			t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.migration.filterFailed"))
			return
		}
		t.SendMsgToTgbot(chatID, t.filterText(res))
	})
}

func (t *Tgbot) filterText(res service.FilterResult) string {
	key := "tgbot.migration.filterOk"
	if res.Blocked {
		key = "tgbot.migration.filterBlocked"
	}
	lines := []string{t.I18nBot(key, "Country=="+strings.ToUpper(res.Country), "IP=="+html.EscapeString(res.IP))}
	for _, tg := range res.Targets {
		lines = append(lines, "• "+strconv.Itoa(tg.Port)+": "+strconv.Itoa(tg.Up)+"/"+strconv.Itoa(tg.Total))
	}
	return strings.Join(lines, "\n")
}

// sendMigrationNotice is how the Telegram bot reaches one customer.
func sendMigrationNotice(kind string, c service.MigrationCustomer, note string) {
	t := (&Tgbot{}).forUser(c.TgID)
	if kind == service.MigrationMoving {
		text := t.I18nBot("tgbot.migration.moving")
		if note != "" {
			text += "\n\n" + html.EscapeString(note)
		}
		t.SendMsgToTgbot(c.TgID, text)
		return
	}
	if kind == service.MigrationReopened {
		t.SendMsgToTgbot(c.TgID, t.I18nBot("tgbot.shop.reopened"), tu.InlineKeyboard(tu.InlineKeyboardRow(
			tu.InlineKeyboardButton(t.I18nBot("tgbot.shop.buyBtn")).WithCallbackData(shopCallbackPrefix+"list"))))
		return
	}
	if !c.Active {
		t.SendMsgToTgbot(c.TgID, t.I18nBot("tgbot.migration.restoredIdle"), tu.InlineKeyboard(tu.InlineKeyboardRow(
			tu.InlineKeyboardButton(t.I18nBot("tgbot.shop.buyBtn")).WithCallbackData(shopCallbackPrefix+"list"))))
		return
	}
	days := t.I18nBot("tgbot.shop.unlimited")
	if c.DaysLeft >= 0 {
		days = t.I18nBot("tgbot.shop.days", "Days=="+strconv.Itoa(c.DaysLeft))
	}
	text := t.I18nBot("tgbot.migration.restoredActive", "Days=="+days)
	subURL, _, err := t.buildSubscriptionURLs(c.Email)
	if err != nil {
		subURL = ""
	}
	if subURL != "" {
		text += "\n\n" + t.I18nBot("tgbot.shop.subLink", "URL=="+subURL)
	}
	if subURL != "" && utf8.RuneCountInString(text) <= 1024 && t.sendShopQR(c.TgID, subURL, text) {
		return
	}
	t.SendMsgToTgbot(c.TgID, text)
	t.sendShopQR(c.TgID, subURL, "")
}

func init() {
	service.SetMigrationSender(sendMigrationNotice)
	// A blocked server is the admins' emergency: tell each one in their own language.
	service.RegisterFilterAnnouncer("telegram", func(res service.FilterResult) {
		for _, admin := range adminSnapshot() {
			t := (&Tgbot{}).forUser(admin)
			t.SendMsgToTgbot(admin, t.filterText(res))
		}
	})
}
