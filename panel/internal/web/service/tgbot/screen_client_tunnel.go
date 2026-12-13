package tgbot

import (
	"net/url"
	"strings"

	"github.com/mymmrac/telego"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"
)

// screenTunnelInfo shows the connection details of a config that has no V2Ray links
// (an OpenVPN-only or L2TP-only plan) and reports whether it did. A config with
// V2Ray links keeps the subscription screen.
func (t *Tgbot) screenTunnelInfo(chatID int64, email, subURL string) bool {
	var rec model.ClientRecord
	if err := database.GetDB().Where("email = ?", email).First(&rec).Error; err != nil {
		return false
	}
	var attached int64
	database.GetDB().Model(&model.ClientInbound{}).Where("client_id = ?", rec.Id).Count(&attached)
	if attached > 0 {
		return false
	}
	u, err := url.Parse(subURL)
	if err != nil || u.Hostname() == "" {
		return false
	}
	body := t.clientScreenBody(email, "")
	if own := t.ownClientTraffic(chatID, email); own != nil {
		body = t.clientInfoMsg(own, true, true, true, true, true, false) + "\n"
	}
	body += t.I18nBot("tgbot.shop.subLink", "URL=="+subURL)
	sendFile := false
	if info, err := (&service.OpenVPNService{}).ClientInfo(email, u.Hostname()); err == nil && info.Username != "" {
		body += "\n\n" + t.I18nBot("tgbot.shop.tunnelLogin", "User=="+info.Username, "Pass=="+info.Password)
		sendFile = true
	} else if l2, err := (&service.L2TPService{}).ClientInfo(email, u.Hostname()); err == nil && l2.Username != "" {
		body += "\n\n" + t.I18nBot("tgbot.shop.l2tpInfo", "Server=="+l2.Server, "PSK=="+l2.PSK, "User=="+l2.Username, "Pass=="+l2.Password)
	} else {
		return false
	}
	rows := [][]telego.InlineKeyboardButton{t.copySubRow(subURL), t.backRow()}
	t.renderScreen(chatID, t.newScreen("links", strings.TrimSpace(body), rows...))
	if sendFile {
		t.sendOvpnFile(chatID, email, subURL)
	}
	return true
}

// copySubRow is a one-tap "copy the subscription link" button: Telegram copies the text
// itself and tells the user it was copied. It is empty for a link Telegram refuses (over 256).
func (t *Tgbot) copySubRow(subURL string) []telego.InlineKeyboardButton {
	if subURL == "" || len(subURL) > 256 {
		return nil
	}
	btn := telego.InlineKeyboardButton{Text: t.I18nBot("tgbot.buttons.copySub"), CopyText: &telego.CopyTextButton{Text: subURL}}
	return []telego.InlineKeyboardButton{btn}
}
