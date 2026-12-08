package wechat

import (
	"context"
	"strconv"
	"strings"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
)

// AnnounceShopOrder tells the WeChat destination about a new Telegram-shop
// order; WeChat only receives, so the admin decides it in Telegram or Discord.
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
