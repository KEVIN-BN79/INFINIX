package tgbot

import (
	"context"
	"encoding/json"
	"strconv"
	"strings"
	"sync"

	"github.com/mymmrac/telego"
	tu "github.com/mymmrac/telego/telegoutil"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
)

const (
	langCallbackPrefix = "lang:"
	cbLanguages        = langCallbackPrefix + "menu"
)

// botLanguages are the locales shipped in internal/web/translation, by native name.
var botLanguages = []struct{ code, name string }{
	{"en-US", "English"},
	{"fa-IR", "فارسی"},
	{"ar-EG", "العربية"},
	{"ru-RU", "Русский"},
	{"zh-CN", "简体中文"},
	{"zh-TW", "繁體中文"},
	{"es-ES", "Español"},
	{"pt-BR", "Português"},
	{"tr-TR", "Türkçe"},
	{"uk-UA", "Українська"},
	{"vi-VN", "Tiếng Việt"},
	{"id-ID", "Indonesia"},
	{"ja-JP", "日本語"},
	{"sk-SK", "Slovenčina"},
}

func isBotLanguage(code string) bool {
	for _, l := range botLanguages {
		if l.code == code {
			return true
		}
	}
	return false
}

// userLangs mirrors the tgUserLangs setting so a bot update costs no DB read.
var userLangs struct {
	sync.Mutex
	m map[int64]string
}

func resetUserLangCache() {
	userLangs.Lock()
	userLangs.m = nil
	userLangs.Unlock()
}

// loadUserLangsLocked fills the cache on first use; the caller holds userLangs.
func (t *Tgbot) loadUserLangsLocked() {
	if userLangs.m != nil {
		return
	}
	userLangs.m = map[int64]string{}
	raw, err := t.settingService.GetTgUserLangs()
	if err != nil {
		logger.Warning("tgbot: read user languages:", err)
		return
	}
	stored := map[string]string{}
	if err := json.Unmarshal([]byte(raw), &stored); err != nil {
		logger.Warning("tgbot: parse user languages:", err)
		return
	}
	for id, code := range stored {
		if n, err := strconv.ParseInt(id, 10, 64); err == nil && isBotLanguage(code) {
			userLangs.m[n] = code
		}
	}
}

func (t *Tgbot) userLang(userID int64) string {
	userLangs.Lock()
	defer userLangs.Unlock()
	t.loadUserLangsLocked()
	return userLangs.m[userID]
}

func (t *Tgbot) setUserLang(userID int64, code string) error {
	userLangs.Lock()
	defer userLangs.Unlock()
	t.loadUserLangsLocked()
	stored := make(map[string]string, len(userLangs.m)+1)
	for id, c := range userLangs.m {
		stored[strconv.FormatInt(id, 10)] = c
	}
	stored[strconv.FormatInt(userID, 10)] = code
	raw, err := json.Marshal(stored)
	if err != nil {
		return err
	}
	if err := t.settingService.SetTgUserLangs(string(raw)); err != nil {
		return err
	}
	userLangs.m[userID] = code
	return nil
}

// forUser returns the bot speaking userID's chosen language, or t when none is set.
// Services are zero-value usable (NewTgbot is new(Tgbot)); shared state lives in package vars.
func (t *Tgbot) forUser(userID int64) *Tgbot {
	lang := t.userLang(userID)
	if lang == "" || lang == t.lang {
		return t
	}
	return &Tgbot{lang: lang, lastStatus: t.lastStatus}
}

func (t *Tgbot) screenLanguages(chatID int64) {
	rows := make([][]telego.InlineKeyboardButton, 0, (len(botLanguages)+1)/2)
	for i := 0; i < len(botLanguages); i += 2 {
		row := []telego.InlineKeyboardButton{tu.InlineKeyboardButton(botLanguages[i].name).WithCallbackData(langCallbackPrefix + botLanguages[i].code)}
		if i+1 < len(botLanguages) {
			row = append(row, tu.InlineKeyboardButton(botLanguages[i+1].name).WithCallbackData(langCallbackPrefix+botLanguages[i+1].code))
		}
		rows = append(rows, row)
	}
	// A stranger's way back is the shop: the menu callbacks are closed to strangers.
	backData := cbHome
	if t.levelOf(chatID) == levelStranger {
		backData = shopCallbackPrefix + "list"
	}
	rows = append(rows, tu.InlineKeyboardRow(t.btn("tgbot.buttons.back", backData)))
	t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.lang.choose"), tu.InlineKeyboard(rows...))
}

func (t *Tgbot) handleLangCallback(query *telego.CallbackQuery) {
	code := strings.TrimPrefix(query.Data, langCallbackPrefix)
	chatID := query.Message.GetChat().ID
	if query.Data == cbLanguages {
		t.sendCallbackAnswerTgBot(query.ID, "")
		t.screenLanguages(chatID)
		return
	}
	if !isBotLanguage(code) {
		t.sendCallbackAnswerTgBot(query.ID, t.I18nBot("tgbot.wentWrong"))
		return
	}
	if err := t.setUserLang(query.From.ID, code); err != nil {
		logger.Warning("tgbot: save user language:", err)
		t.sendCallbackAnswerTgBot(query.ID, t.I18nBot("tgbot.wentWrong"))
		return
	}
	u := t.forUser(query.From.ID)
	u.sendCallbackAnswerTgBot(query.ID, u.I18nBot("tgbot.lang.saved"))
	// The menu key under the input box and the menu itself switch language at once.
	if query.Message.GetChat().Type == "private" {
		u.sendMenuKeyboard(chatID)
		u.openMenu(chatID, query.From.ID)
		return
	}
	u.SendMsgToTgbot(chatID, u.I18nBot("tgbot.lang.saved"))
}

// closeKeyboardPressed matches the reply-keyboard close button in the sender's own language.
func (t *Tgbot) closeKeyboardPressed(_ context.Context, update telego.Update) bool {
	m := update.Message
	if m == nil || m.Text == "" {
		return false
	}
	return m.Text == t.forUser(messageActor(*m).userID).I18nBot("tgbot.buttons.closeKeyboard")
}
