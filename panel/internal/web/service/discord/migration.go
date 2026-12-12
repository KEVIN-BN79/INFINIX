package discord

import (
	"context"
	"strconv"
	"strings"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"
)

func filterSummary(tr func(string, ...string) string, res service.FilterResult) string {
	key := "discord.migration.filterOk"
	if res.Blocked {
		key = "discord.migration.filterBlocked"
	}
	lines := []string{tr(key, "Country=="+strings.ToUpper(res.Country), "IP=="+res.IP)}
	for _, t := range res.Targets {
		lines = append(lines, "• "+strconv.Itoa(t.Port)+": "+strconv.Itoa(t.Up)+"/"+strconv.Itoa(t.Total))
	}
	return strings.Join(lines, "\n")
}

// migrateCommand: "!migrate announce|restore [confirm]" and "!filter <cc>".
func (g *GatewayClient) migrateCommand(ctx context.Context, cmd string, args []string) {
	tr := translator(g.settingService)
	say := func(s string) { _ = g.discordService.SendMessage(ctx, MessagePayload{Content: s}) }
	if cmd == "filter" {
		cc := ""
		if len(args) > 0 {
			cc = args[0]
		} else {
			cc = (&service.FilterCheckService{}).GetConfig().Country
		}
		if len(cc) != 2 {
			say(tr("discord.migration.usage"))
			return
		}
		say(tr("discord.migration.filterRunning", "Country=="+strings.ToUpper(cc)))
		go func() {
			res, err := (&service.FilterCheckService{}).Check(cc, true)
			if err != nil {
				say(tr("discord.migration.filterFailed"))
				return
			}
			say(filterSummary(tr, res))
		}()
		return
	}
	if len(args) == 0 || (args[0] != "announce" && args[0] != "restore") {
		say(tr("discord.migration.usage"))
		return
	}
	kind := service.MigrationMoving
	if args[0] == "restore" {
		kind = service.MigrationRestored
	}
	svc := &service.MigrationService{}
	if len(args) < 2 || args[1] != "confirm" {
		list, err := svc.Customers(kind)
		if err != nil {
			say(tr("discord.shop.failed", "Error=="+err.Error()))
			return
		}
		say(tr("discord.migration.confirm", "Count=="+strconv.Itoa(len(list)), "Cmd=="+"!migrate "+args[0]+" confirm"))
		return
	}
	var n int
	var err error
	if kind == service.MigrationMoving {
		n, err = svc.Announce(strings.Join(args[2:], " "))
	} else {
		n, err = svc.Restore()
	}
	if err != nil {
		say(tr("discord.shop.failed", "Error=="+err.Error()))
		return
	}
	say(tr("discord.migration.started", "Count=="+strconv.Itoa(n)))
}

// AnnounceFilter tells the admin channel that the server is blocked.
func (s *DiscordService) AnnounceFilter(res service.FilterResult) {
	if on, err := s.settingService.GetDiscordBotEnable(); err != nil || !on {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err := s.SendMessage(ctx, MessagePayload{Content: filterSummary(translator(s.settingService), res)}); err != nil {
		logger.Warning("discord: announce filter:", err)
	}
}
