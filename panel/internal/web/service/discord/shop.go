package discord

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"
)

const shopOrdersListLimit = 20

// AnnounceShopOrder posts a new Telegram-shop order to the admin channel, so
// admins can approve it here with !approve.
func (s *DiscordService) AnnounceShopOrder(order model.ShopOrder) {
	if on, err := s.settingService.GetDiscordBotEnable(); err != nil || !on {
		return
	}
	tr := translator(s.settingService)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	err := s.SendEmbed(ctx, Embed{
		Title:       tr("discord.shop.newOrder", "Id=="+strconv.Itoa(order.Id)),
		Description: tr("discord.shop.decideHint", "Id=="+strconv.Itoa(order.Id)),
		Color:       ColorOrange,
		Timestamp:   time.Now().UTC().Format(time.RFC3339),
		Fields:      shopOrderFields(tr, order),
		Footer:      &EmbedFooter{Text: tr("discord.footer")},
	})
	if err != nil {
		logger.Warning("discord: announce shop order:", err)
	}
}

func shopOrderFields(tr func(string, ...string) string, order model.ShopOrder) []EmbedField {
	buyer := order.TgName
	if buyer == "" {
		buyer = strconv.FormatInt(order.TgUserID, 10)
	}
	return []EmbedField{
		{Name: tr("discord.shop.plan"), Value: order.PlanName, Inline: true},
		{Name: tr("discord.shop.amount"), Value: order.Amount, Inline: true},
		{Name: tr("discord.shop.method"), Value: order.Method, Inline: true},
		{Name: tr("discord.shop.buyer"), Value: buyer + " (" + strconv.FormatInt(order.TgUserID, 10) + ")", Inline: false},
	}
}

func (g *GatewayClient) sendShopOrders(ctx context.Context) {
	tr := translator(g.settingService)
	orders, err := (&service.ShopService{}).ListPendingOrders(shopOrdersListLimit)
	if err != nil {
		_ = g.discordService.SendMessage(ctx, MessagePayload{Content: tr("discord.shop.failed", "Error=="+err.Error())})
		return
	}
	if len(orders) == 0 {
		_ = g.discordService.SendMessage(ctx, MessagePayload{Content: tr("discord.shop.noOrders")})
		return
	}
	lines := make([]string, 0, len(orders))
	for _, o := range orders {
		lines = append(lines, "#"+strconv.Itoa(o.Id)+" · "+o.PlanName+" · "+o.Amount+" · "+o.TgName)
	}
	_ = g.discordService.SendEmbed(ctx, Embed{
		Title:       tr("discord.shop.pendingTitle"),
		Description: strings.Join(lines, "\n"),
		Color:       ColorBlue,
		Footer:      &EmbedFooter{Text: tr("discord.shop.decideHint", "Id==ID")},
	})
}

func (g *GatewayClient) decideShopOrder(ctx context.Context, args []string, approve bool) {
	tr := translator(g.settingService)
	id, err := 0, error(nil)
	if len(args) > 0 {
		id, err = strconv.Atoi(strings.TrimPrefix(args[0], "#"))
	}
	if len(args) == 0 || err != nil || id <= 0 {
		_ = g.discordService.SendMessage(ctx, MessagePayload{Content: tr("discord.shop.decideHint", "Id==ID")})
		return
	}
	order, err := (&service.ShopService{}).Decide(id, approve)
	switch {
	case errors.Is(err, service.ErrShopOrderDecided):
		_ = g.discordService.SendMessage(ctx, MessagePayload{Content: tr("discord.shop.decided")})
	case err != nil:
		_ = g.discordService.SendMessage(ctx, MessagePayload{Content: tr("discord.shop.failed", "Error=="+err.Error())})
	case approve:
		_ = g.discordService.SendMessage(ctx, MessagePayload{Content: tr("discord.shop.approved", "Id=="+strconv.Itoa(order.Id), "Email=="+order.ClientEmail)})
	default:
		_ = g.discordService.SendMessage(ctx, MessagePayload{Content: tr("discord.shop.rejected", "Id=="+strconv.Itoa(order.Id))})
	}
}

// shopSwitch opens or closes sales: "!shop on" / "!shop off", or the current state without an argument.
func (g *GatewayClient) shopSwitch(ctx context.Context, args []string) {
	tr := translator(g.settingService)
	shop := &service.ShopService{}
	if len(args) > 0 {
		on := strings.EqualFold(args[0], "on")
		if !on && !strings.EqualFold(args[0], "off") {
			_ = g.discordService.SendMessage(ctx, MessagePayload{Content: tr("discord.commands.helpShop")})
			return
		}
		if err := shop.SetEnabled(on); err != nil {
			_ = g.discordService.SendMessage(ctx, MessagePayload{Content: tr("discord.shop.failed", "Error=="+err.Error())})
			return
		}
	}
	cfg, _ := shop.GetConfig()
	key := "discord.shop.stateClosed"
	if cfg.Enabled {
		key = "discord.shop.stateOpen"
	}
	_ = g.discordService.SendMessage(ctx, MessagePayload{Content: tr(key)})
}

// AnnounceShopState tells the admin channel that sales opened or closed.
func (s *DiscordService) AnnounceShopState(open bool) {
	if on, err := s.settingService.GetDiscordBotEnable(); err != nil || !on {
		return
	}
	key := "discord.shop.stateClosed"
	if open {
		key = "discord.shop.stateOpen"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err := s.SendMessage(ctx, MessagePayload{Content: translator(s.settingService)(key)}); err != nil {
		logger.Warning("discord: announce shop state:", err)
	}
}
