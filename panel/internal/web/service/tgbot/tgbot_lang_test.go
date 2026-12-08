package tgbot

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/dbtest"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/locale"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"
)

// One user switching to Persian must not switch the bot for anyone else, and
// the choice must survive a restart (the in-memory cache dropped).
func TestBotLanguageIsChosenPerUser(t *testing.T) {
	dbtest.InitDB(t, filepath.Join(t.TempDir(), "infinix.db"))
	prev := locale.SwapBotLocalizer(nil)
	locale.SwapBotLocalizer(prev)
	if err := locale.InitLocalizer(os.DirFS("../.."), shopTestLang{}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { locale.SwapBotLocalizer(prev) })
	sent := recordingTelegram(t)
	tb := &Tgbot{}
	english := tb.I18nBot("tgbot.lang.saved")
	persian := locale.I18nForLang("fa-IR", "tgbot.lang.saved")
	if english == persian {
		t.Fatalf("test needs distinct translations, both %q", english)
	}

	tb.handleLangCallback(shopTap(555, 555, langCallbackPrefix+"fa-IR"))
	if got := sent(555); !strings.Contains(got, persian) {
		t.Fatalf("confirmation not in the new language: %q", got)
	}
	resetUserLangCache()
	if got := tb.forUser(555).I18nBot("tgbot.lang.saved"); got != persian {
		t.Fatalf("user 555 after restart = %q, want Persian", got)
	}
	if got := tb.forUser(556).I18nBot("tgbot.lang.saved"); got != english {
		t.Fatalf("another user = %q, want the panel's language", got)
	}

	tb.handleLangCallback(shopTap(556, 556, langCallbackPrefix+"xx-EVIL"))
	if raw, _ := (&service.SettingService{}).GetTgUserLangs(); raw != `{"555":"fa-IR"}` {
		t.Fatalf("stored languages = %s, want only user 555's Persian", raw)
	}
}
