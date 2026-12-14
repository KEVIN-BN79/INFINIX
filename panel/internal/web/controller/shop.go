package controller

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/session"
)

// ShopController edits the plans and payment details the Telegram bot sells with.
type ShopController struct {
	shop service.ShopService
}

func NewShopController(g *gin.RouterGroup) *ShopController {
	a := &ShopController{}
	g = g.Group("/shop")
	g.GET("/plans", a.plans)
	g.POST("/plans/save", a.savePlan)
	g.POST("/plans/:id/del", a.delPlan)
	g.GET("/orders", a.orders)
	g.POST("/orders/:id/decide", a.decideOrder)
	g.POST("/orders/clear", a.clearOrders)
	g.GET("/me", a.me)
	g.GET("/config", a.config)
	g.POST("/config", a.setConfig)
	g.POST("/enabled", a.setEnabled)
	return a
}

func (a *ShopController) plans(c *gin.Context) {
	plans, err := a.shop.ListPlans(false)
	jsonObj(c, plans, err)
}

func (a *ShopController) savePlan(c *gin.Context) {
	var plan model.ShopPlan
	if err := c.ShouldBindJSON(&plan); err != nil {
		jsonMsg(c, I18nWeb(c, "pages.shop.saveFailed"), err)
		return
	}
	saved, err := a.shop.SavePlan(&plan)
	if err != nil {
		jsonMsg(c, I18nWeb(c, "pages.shop.saveFailed"), err)
		return
	}
	jsonObj(c, saved, nil)
}

func (a *ShopController) delPlan(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err == nil {
		err = a.shop.DeletePlan(id)
	}
	jsonMsg(c, I18nWeb(c, "pages.shop.deleted"), err)
}

func (a *ShopController) orders(c *gin.Context) {
	orders, err := a.shop.ListOrders(500)
	jsonObj(c, orders, err)
}

// clearOrders is the main admin's alone: salesAPIAllowed leaves it out, so sales staff cannot erase their record.
func (a *ShopController) clearOrders(c *gin.Context) {
	jsonMsg(c, I18nWeb(c, "pages.shop.deleted"), a.shop.ClearOrders())
}

// me tells the page who is looking, so a sales admin is not shown payment settings.
func (a *ShopController) me(c *gin.Context) {
	user := session.GetLoginUser(c)
	role := model.UserRoleAdmin
	if session.IsSales(user) {
		role = model.UserRoleSales
	}
	jsonObj(c, gin.H{"role": role}, nil)
}

func (a *ShopController) config(c *gin.Context) {
	cfg, err := a.shop.GetConfig()
	if session.IsSales(session.GetLoginUser(c)) {
		// Payment addresses are the main admin's alone; a sales admin sees only whether the shop is open.
		cfg = service.ShopConfig{Enabled: cfg.Enabled}
	}
	jsonObj(c, cfg, err)
}

// decideOrder approves or rejects one order; the buyer is told by the same deliverer the bots use.
func (a *ShopController) decideOrder(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	var body struct {
		Approve bool `json:"approve"`
	}
	if err == nil {
		err = c.ShouldBindJSON(&body)
	}
	if err == nil {
		_, err = a.shop.Decide(id, body.Approve)
	}
	jsonMsg(c, I18nWeb(c, "pages.shop.saved"), err)
}

// setEnabled is open to sales admins too: it only flips the sales switch.
func (a *ShopController) setEnabled(c *gin.Context) {
	var body struct {
		Enabled bool `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		jsonMsg(c, I18nWeb(c, "pages.shop.saveFailed"), err)
		return
	}
	jsonMsg(c, I18nWeb(c, "pages.shop.saved"), a.shop.SetEnabled(body.Enabled))
}

func (a *ShopController) setConfig(c *gin.Context) {
	if session.IsSales(session.GetLoginUser(c)) {
		c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"success": false, "msg": "forbidden"})
		return
	}
	var cfg service.ShopConfig
	if err := c.ShouldBindJSON(&cfg); err != nil {
		jsonMsg(c, I18nWeb(c, "pages.shop.saveFailed"), err)
		return
	}
	jsonMsg(c, I18nWeb(c, "pages.shop.saved"), a.shop.SetConfig(cfg))
}
