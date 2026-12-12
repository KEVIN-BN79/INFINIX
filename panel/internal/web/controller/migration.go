package controller

import (
	"github.com/gin-gonic/gin"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"
)

// MigrationController moves the panel to a new server (customer notices) and checks whether
// the server is filtered in a country. The database file itself goes through /server/getDb
// and /server/importDB.
type MigrationController struct {
	migration service.MigrationService
	filter    service.FilterCheckService
}

func NewMigrationController(g *gin.RouterGroup) *MigrationController {
	a := &MigrationController{}
	g = g.Group("/migration")
	g.GET("/status", a.status)
	g.POST("/announce", a.announce)
	g.POST("/restore", a.restore)
	g.GET("/filter", a.filterInfo)
	g.GET("/filter/countries", a.countries)
	g.POST("/filter/config", a.setFilterConfig)
	g.POST("/filter/check", a.filterCheck)
	return a
}

func (a *MigrationController) status(c *gin.Context) { jsonObj(c, a.migration.Status(), nil) }

func (a *MigrationController) announce(c *gin.Context) {
	var body struct {
		Note string `json:"note"`
	}
	_ = c.ShouldBindJSON(&body)
	if len(body.Note) > 500 {
		body.Note = body.Note[:500]
	}
	n, err := a.migration.Announce(body.Note)
	jsonObj(c, gin.H{"total": n}, err)
}

func (a *MigrationController) restore(c *gin.Context) {
	n, err := a.migration.Restore()
	jsonObj(c, gin.H{"total": n}, err)
}

func (a *MigrationController) filterInfo(c *gin.Context) {
	jsonObj(c, gin.H{"config": a.filter.GetConfig(), "state": a.filter.State()}, nil)
}

func (a *MigrationController) countries(c *gin.Context) {
	list, err := a.filter.Countries()
	jsonObj(c, list, err)
}

func (a *MigrationController) setFilterConfig(c *gin.Context) {
	var cfg service.FilterConfig
	if err := c.ShouldBindJSON(&cfg); err != nil {
		jsonMsg(c, I18nWeb(c, "pages.shop.saveFailed"), err)
		return
	}
	jsonMsg(c, I18nWeb(c, "pages.shop.saved"), a.filter.SetConfig(cfg))
}

func (a *MigrationController) filterCheck(c *gin.Context) {
	var body struct {
		Country string `json:"country"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		jsonMsg(c, I18nWeb(c, "pages.shop.saveFailed"), err)
		return
	}
	res, err := a.filter.Check(body.Country, true)
	jsonObj(c, res, err)
}
