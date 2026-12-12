package tgbot

import (
	"context"
	"strconv"
	"sync"

	"github.com/mymmrac/telego"
	tu "github.com/mymmrac/telego/telegoutil"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/locale"
)

// The menu button is a persistent reply keyboard, so every chat keeps a "Menu"
// key under the input box. It opens the viewer's own menu: the admin's
// categories, a client's account, or the shop for a stranger.

func (t *Tgbot) menuKeyboard() *telego.ReplyKeyboardMarkup {
	return tu.Keyboard(tu.KeyboardRow(tu.KeyboardButton(t.I18nBot("tgbot.buttons.menu")))).
		WithResizeKeyboard().WithIsPersistent()
}

// sendMenuKeyboard puts the menu key under the chat's input box.
func (t *Tgbot) sendMenuKeyboard(chatID int64) {
	t.SendMsgToTgbot(chatID, t.I18nBot("tgbot.commands.menuHint"), t.menuKeyboard())
}

var (
	menuLabelsOnce sync.Once
	menuLabels     map[string]bool
)

// menuKeyLabels is the menu key's text in every language: a keyboard sent before the user
// changed language still shows the old text, and its press must open the menu all the same.
func menuKeyLabels() map[string]bool {
	menuLabelsOnce.Do(func() {
		menuLabels = map[string]bool{}
		for _, l := range botLanguages {
			if label := locale.I18nForLang(l.code, "tgbot.buttons.menu"); label != "" {
				menuLabels[label] = true
			}
		}
	})
	return menuLabels
}

// menuPressed matches the menu key in any bot language.
func (t *Tgbot) menuPressed(_ context.Context, update telego.Update) bool {
	m := update.Message
	if m == nil || m.Text == "" || m.From == nil || len(m.Text) > 64 {
		return false
	}
	return menuKeyLabels()[m.Text]
}

// openMenu shows the viewer's menu as a new message.
func (t *Tgbot) openMenu(chatID, userID int64) {
	if t.levelOf(userID) == levelStranger {
		if shopOpen() || isSalesAdmin(userID) {
			t.screenShop(chatID)
			return
		}
		t.sendNotice(chatID, t.I18nBot("tgbot.answers.askToAddUserId", "TgUserID=="+strconv.FormatInt(userID, 10)))
		return
	}
	t.screenHome(chatID, userID, screenSendNew)
}
