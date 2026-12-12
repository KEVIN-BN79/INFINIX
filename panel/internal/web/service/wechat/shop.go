package wechat

import (
	"context"
	"strconv"
	"strings"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"
)

// AnnounceShopOrder tells the WeChat destination about a new Telegram-shop
// order; WeChat only receives, so the admin decides it in Telegram or Discord.
// AnnounceSupport tells the WeChat destination about a customer's new support
// line; WeChat only receives, so an admin answers in Telegram or Discord.
func (s *Service) AnnounceSupport(ev service.SupportEvent) {
	if ev.Kind != "message" {
		return
	}
	if on, err := s.settings.GetWechatEnable(); err != nil || !on {
		return
	}
	tr := s.translator()
	id := strconv.Itoa(ev.Thread.Id)
	text := strings.Join([]string{
		"infinix · " + tr("discord.support.newTitle", "Id=="+id),
		tr("discord.support.from") + ": " + plain(ev.Thread.TgName),
		plain(ev.Text),
	}, "\n")
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	if err := s.send(ctx, "event", "support.message", text, time.Now()); err != nil {
		logger.Warning("wechat: announce support:", err)
	}
}

func (s *Service) AnnounceShopOrder(order model.ShopOrder) {
	if on, err := s.settings.GetWechatEnable(); err != nil || !on {
		return
	}
	tr := s.translator()
	id := strconv.Itoa(order.Id)
	text := strings.Join([]string{
		"infinix · " + tr("discord.shop.newOrder", "Id=="+id),
		tr("discord.shop.plan") + ": " + plain(order.PlanName),
		tr("discord.shop.amount") + ": " + plain(order.Amount),
		tr("discord.shop.method") + ": " + order.Method,
		tr("discord.shop.buyer") + ": " + plain(order.TgName) + " (" + strconv.FormatInt(order.TgUserID, 10) + ")",
	}, "\n")
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	if err := s.send(ctx, "event", "shop.order", text, time.Now()); err != nil {
		logger.Warning("wechat: announce shop order:", err)
	}
}

// AnnounceShopState tells the WeChat channel that sales opened or closed.
func (s *Service) AnnounceShopState(open bool) {
	if on, err := s.settings.GetWechatEnable(); err != nil || !on {
		return
	}
	key := "discord.shop.stateClosed"
	if open {
		key = "discord.shop.stateOpen"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	if err := s.send(ctx, "event", "shop.state", "infinix · "+s.translator()(key), time.Now()); err != nil {
		logger.Warning("wechat: announce shop state:", err)
	}
}

// AnnounceFilter tells the WeChat channel that the server is blocked in the chosen country.
func (s *Service) AnnounceFilter(res service.FilterResult) {
	if on, err := s.settings.GetWechatEnable(); err != nil || !on {
		return
	}
	tr := s.translator()
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	text := "infinix · " + tr("discord.migration.filterBlocked", "Country=="+strings.ToUpper(res.Country), "IP=="+res.IP)
	if err := s.send(ctx, "event", "filter.blocked", text, time.Now()); err != nil {
		logger.Warning("wechat: announce filter:", err)
	}
}
