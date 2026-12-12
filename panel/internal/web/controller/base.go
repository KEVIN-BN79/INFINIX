// Package controller provides HTTP request handlers and controllers for the infinix web management panel.
// It handles routing, authentication, and API endpoints for managing Xray inbounds, settings, and more.
package controller

import (
	"net/http"
	"strings"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/locale"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/session"

	"github.com/gin-gonic/gin"
)

// BaseController provides common functionality for all controllers, including authentication checks.
type BaseController struct{}

// checkLogin is a middleware that verifies user authentication and handles unauthorized access.
func (a *BaseController) checkLogin(c *gin.Context) {
	user := session.GetLoginUser(c)
	if session.IsSales(user) && !salesPageAllowed(c) {
		denySalesPage(c)
		return
	}
	if user == nil {
		if isAjax(c) {
			pureJsonMsg(c, http.StatusUnauthorized, false, I18nWeb(c, "pages.login.loginAgain"))
		} else {
			c.Header("Cache-Control", "no-store")
			c.Redirect(http.StatusTemporaryRedirect, c.GetString("base_path"))
		}
		c.Abort()
	} else {
		c.Next()
	}
}

// salesPageAllowed is the panel pages a sales admin may open: the shop and what it needs to start.
func salesPageAllowed(c *gin.Context) bool {
	basePath := strings.TrimRight(c.GetString("base_path"), "/")
	switch strings.TrimPrefix(strings.TrimRight(c.Request.URL.Path, "/"), basePath+"/panel") {
	case "/shop", "/csrf-token":
		return true
	}
	return false
}

// denySalesPage sends a sales admin to the shop page, or refuses a background request.
func denySalesPage(c *gin.Context) {
	if isAjax(c) || c.Request.Method != http.MethodGet {
		pureJsonMsg(c, http.StatusForbidden, false, "forbidden")
	} else {
		c.Header("Cache-Control", "no-store")
		c.Redirect(http.StatusTemporaryRedirect, strings.TrimRight(c.GetString("base_path"), "/")+"/panel/shop")
	}
	c.Abort()
}

// I18nWeb retrieves an internationalized message for the web interface based on the current locale.
func I18nWeb(c *gin.Context, name string, params ...string) string {
	anyfunc, funcExists := c.Get("I18n")
	if !funcExists {
		logger.Warning("I18n function not exists in gin context!")
		return ""
	}
	i18nFunc, _ := anyfunc.(func(i18nType locale.I18nType, key string, keyParams ...string) string)
	msg := i18nFunc(locale.Web, name, params...)
	return msg
}
