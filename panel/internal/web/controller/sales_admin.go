package controller

import (
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service/panel"
)

// SalesAdminController is the main admin's tool for sales admins: who they are,
// their passwords and their own two-factor secrets. A sales admin's own session
// is refused here by the API allowlist.
type SalesAdminController struct {
	users panel.UserService
}

func NewSalesAdminController(g *gin.RouterGroup) *SalesAdminController {
	a := &SalesAdminController{}
	g = g.Group("/salesAdmins")
	g.GET("", a.list)
	g.POST("/add", a.add)
	g.POST("/:id/del", a.del)
	g.POST("/:id/password", a.password)
	g.POST("/:id/reset2fa", a.reset2fa)
	return a
}

type salesAdminForm struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

func (a *SalesAdminController) list(c *gin.Context) {
	admins, err := a.users.ListSalesAdmins()
	jsonObj(c, admins, err)
}

func (a *SalesAdminController) add(c *gin.Context) {
	var form salesAdminForm
	if err := c.ShouldBindJSON(&form); err != nil {
		jsonMsg(c, I18nWeb(c, "pages.login.toasts.invalidFormData"), err)
		return
	}
	admin, secret, err := a.users.AddSalesAdmin(form.Username, form.Password)
	if err != nil {
		jsonMsg(c, "salesAdmin", err)
		return
	}
	jsonObj(c, gin.H{"admin": admin, "secret": secret, "otpUrl": panel.SalesAdminOTPURL(admin.Username, secret)}, nil)
}

func (a *SalesAdminController) del(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err == nil {
		err = a.users.DeleteSalesAdmin(id)
	}
	jsonMsg(c, "salesAdmin", err)
}

func (a *SalesAdminController) password(c *gin.Context) {
	var form salesAdminForm
	id, err := strconv.Atoi(c.Param("id"))
	if err == nil {
		err = c.ShouldBindJSON(&form)
	}
	if err == nil {
		err = a.users.SetSalesAdminPassword(id, form.Password)
	}
	jsonMsg(c, "salesAdmin", err)
}

func (a *SalesAdminController) reset2fa(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		jsonMsg(c, "salesAdmin", err)
		return
	}
	secret, err := a.users.ResetSalesAdminTwoFactor(id)
	if err != nil {
		jsonMsg(c, "salesAdmin", err)
		return
	}
	// The panel does not keep the username in the secret; the page rebuilds the link from its list.
	jsonObj(c, gin.H{"secret": secret}, nil)
}
