package discord

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"
)

const (
	supportListLimit = 15
	supportShowLines = 10
	supportMaxField  = 900
)

// AnnounceSupport posts a customer's new support line to the admin channel.
func (s *DiscordService) AnnounceSupport(ev service.SupportEvent) {
	if ev.Kind != "message" {
		return
	}
	if on, err := s.settingService.GetDiscordBotEnable(); err != nil || !on {
		return
	}
	tr := translator(s.settingService)
	id := strconv.Itoa(ev.Thread.Id)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	err := s.SendEmbed(ctx, Embed{
		Title:       tr("discord.support.newTitle", "Id=="+id),
		Description: clip(ev.Text),
		Color:       ColorOrange,
		Timestamp:   time.Now().UTC().Format(time.RFC3339),
		Fields:      []EmbedField{{Name: tr("discord.support.from"), Value: ev.Thread.TgName + " (" + strconv.FormatInt(ev.Thread.TgUserID, 10) + ")"}},
		Footer:      &EmbedFooter{Text: tr("discord.support.hint", "Id=="+id)},
	})
	if err != nil {
		logger.Warning("discord: announce support:", err)
	}
}

// clip keeps a customer's text inside Discord's embed limits.
func clip(text string) string {
	if r := []rune(text); len(r) > supportMaxField {
		return string(r[:supportMaxField])
	}
	return text
}

// supportCommand serves !tickets, !ticket, !reply, !close and !delete; they are for admins only.
func (g *GatewayClient) supportCommand(ctx context.Context, cmd, content string, args []string) {
	tr := translator(g.settingService)
	say := func(text string) { _ = g.discordService.SendMessage(ctx, MessagePayload{Content: text}) }
	svc := service.SupportService{}
	if cmd == "tickets" {
		threads, err := svc.ListOpen(supportListLimit)
		if err != nil || len(threads) == 0 {
			say(tr("discord.support.none"))
			return
		}
		lines := make([]string, 0, len(threads))
		for _, t := range threads {
			lines = append(lines, "#"+strconv.Itoa(t.Id)+" · "+t.TgName)
		}
		_ = g.discordService.SendEmbed(ctx, Embed{Title: tr("discord.support.listTitle"), Description: strings.Join(lines, "\n"), Color: ColorBlue})
		return
	}
	id := 0
	if len(args) > 0 {
		id, _ = strconv.Atoi(strings.TrimPrefix(args[0], "#"))
	}
	if id <= 0 {
		say(tr("discord.support.usage"))
		return
	}
	sid := strconv.Itoa(id)
	fail := func(err error) {
		if errors.Is(err, service.ErrSupportNotFound) || errors.Is(err, service.ErrSupportIsClosed) {
			say(tr("discord.support.notFound", "Id=="+sid))
			return
		}
		say(tr("discord.support.failed", "Error=="+err.Error()))
	}
	switch cmd {
	case "ticket":
		thread, err := svc.Get(id)
		if err != nil {
			fail(err)
			return
		}
		lines, _ := svc.Messages(id, supportShowLines)
		var b strings.Builder
		for _, m := range lines {
			who := "👤"
			if m.FromAdmin {
				who = "🛠"
			}
			b.WriteString(who + " " + m.Text + "\n")
		}
		_ = g.discordService.SendEmbed(ctx, Embed{
			Title:       tr("discord.support.newTitle", "Id=="+sid),
			Description: clip(b.String()),
			Color:       ColorBlue,
			Fields:      []EmbedField{{Name: tr("discord.support.from"), Value: thread.TgName}},
			Footer:      &EmbedFooter{Text: tr("discord.support.hint", "Id=="+sid)},
		})
	case "reply":
		// The text is whatever follows "!reply <id>", spacing intact.
		text := ""
		if parts := strings.SplitN(strings.TrimSpace(content), " ", 3); len(parts) == 3 {
			text = parts[2]
		}
		if _, err := svc.Answer(id, text); err != nil {
			fail(err)
			return
		}
		say(tr("discord.support.replied", "Id=="+sid))
	case "close":
		if _, err := svc.End(id); err != nil {
			fail(err)
			return
		}
		say(tr("discord.support.closed", "Id=="+sid))
	case "delete":
		if err := svc.Delete(id); err != nil {
			fail(err)
			return
		}
		say(tr("discord.support.deleted", "Id=="+sid))
	}
}
