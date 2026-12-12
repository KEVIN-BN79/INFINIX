package controller

import (
	"errors"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/util/crypto"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/entity"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/middleware"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service/discord"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service/email"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service/panel"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/session"

	"github.com/gin-gonic/gin"
)

// updateUserForm represents the form for updating user credentials.
type updateUserForm struct {
	OldUsername   string `json:"oldUsername" form:"oldUsername"`
	OldPassword   string `json:"oldPassword" form:"oldPassword"`
	NewUsername   string `json:"newUsername" form:"newUsername"`
	NewPassword   string `json:"newPassword" form:"newPassword"`
	TwoFactorCode string `json:"twoFactorCode" form:"twoFactorCode"`
}

// updateSettingForm carries the persisted settings plus request-scoped fields
// that must never land in the settings table: the 2FA confirmation code and
// the explicit clear flags for redacted secrets (a blank secret alone means
// "unchanged", so clearing needs its own signal — see #5724).
type updateSettingForm struct {
	entity.AllSetting
	TwoFactorCode         string `json:"twoFactorCode" form:"twoFactorCode"`
	ClearTgBotToken       bool   `json:"clearTgBotToken" form:"clearTgBotToken"`
	ClearLdapPassword     bool   `json:"clearLdapPassword" form:"clearLdapPassword"`
	ClearSmtpPassword     bool   `json:"clearSmtpPassword" form:"clearSmtpPassword"`
	ClearDiscordBotToken  bool   `json:"clearDiscordBotToken" form:"clearDiscordBotToken"`
	ClearWechatWebhookURL bool   `json:"clearWechatWebhookURL" form:"clearWechatWebhookURL"`
	ClearWechatToken      bool   `json:"clearWechatToken" form:"clearWechatToken"`
}

type validateRegexForm struct {
	Regex string `json:"regex" form:"regex"`
}

// SettingController handles settings and user management operations.
type SettingController struct {
	settingService  service.SettingService
	userService     panel.UserService
	panelService    panel.PanelService
	apiTokenService panel.ApiTokenService
	xrayService     service.XrayService
}

// NewSettingController creates a new SettingController and initializes its routes.
func NewSettingController(g *gin.RouterGroup) *SettingController {
	a := &SettingController{}
	a.initRouter(g)
	return a
}

// initRouter sets up the routes for settings management.
func (a *SettingController) initRouter(g *gin.RouterGroup) {
	g = g.Group("/setting")

	g.POST("/all", a.getAllSetting)
	g.POST("/defaultSettings", a.getDefaultSettings)
	g.POST("/factoryDefaults", a.getFactoryDefaults)
	g.POST("/update", a.updateSetting)
	g.POST("/validateRegex", a.validateRegex)
	g.POST("/updateUser", a.updateUser)
	g.POST("/restartPanel", a.restartPanel)
	g.GET("/getDefaultJsonConfig", a.getDefaultXrayConfig)
	g.GET("/apiTokens", a.listApiTokens)
	g.POST("/apiTokens/create", a.createApiToken)
	g.POST("/apiTokens/delete/:id", a.deleteApiToken)
	g.POST("/apiTokens/setEnabled/:id", a.setApiTokenEnabled)
	g.POST("/testSmtp", a.testSmtp)
	g.POST("/testTgBot", a.testTgBot)
	g.POST("/tgBotCapabilities", a.tgBotCapabilities)
	g.GET("/tgBotProfile", a.getTgBotProfile)
	g.POST("/tgBotProfile", a.setTgBotProfile)
	g.POST("/testDiscord", a.testDiscord)
	g.POST("/testWechat", a.testWechat)
	g.POST("/openvpnStatus", a.openvpnStatus)
	g.GET("/openvpnClient", a.openvpnClient)
	g.POST("/openvpnClientSet", a.openvpnClientSet)
	g.POST("/l2tpStatus", a.l2tpStatus)
	g.GET("/l2tpClient", a.l2tpClient)
	g.POST("/l2tpClientSet", a.l2tpClientSet)
	g.GET("/tunnelOutbound", a.tunnelOutbound)
	g.POST("/tunnelOutboundSet", a.tunnelOutboundSet)
	g.POST("/tunnelLoginSet", a.tunnelLoginSet)
}

// tunnelLoginSet replaces a client's OpenVPN/L2TP username and password.
func (a *SettingController) tunnelLoginSet(c *gin.Context) {
	err := (&service.OpenVPNService{}).SetLogin(strings.TrimSpace(c.PostForm("email")),
		strings.TrimSpace(c.PostForm("username")), c.PostForm("password"))
	jsonMsg(c, I18nWeb(c, "pages.settings.toasts.modifySettings"), err)
}

// tunnelOutbound returns a client's own OpenVPN/L2TP outbound tag; blank = the server's.
func (a *SettingController) tunnelOutbound(c *gin.Context) {
	email := strings.TrimSpace(c.Query("email"))
	jsonObj(c, (&service.OpenVPNService{}).TunnelOutbound(email), nil)
}

// tunnelOutboundSet sets a client's own OpenVPN/L2TP outbound, rebuilding Xray when needed.
func (a *SettingController) tunnelOutboundSet(c *gin.Context) {
	email := strings.TrimSpace(c.PostForm("email"))
	if email == "" {
		pureJsonMsg(c, http.StatusOK, false, "email is required")
		return
	}
	changed, err := (&service.OpenVPNService{}).SetTunnelOutbound(email, strings.TrimSpace(c.PostForm("outbound")))
	if err == nil && changed {
		err = a.xrayService.RestartXray(false)
	}
	jsonMsg(c, I18nWeb(c, "pages.settings.toasts.modifySettings"), err)
}

// l2tpStatus reports whether the L2TP server runs, and its recent log.
func (a *SettingController) l2tpStatus(c *gin.Context) {
	jsonObj(c, (&service.L2TPService{}).Status(), nil)
}

// l2tpClient returns a client's L2TP login, server address and pre-shared key.
func (a *SettingController) l2tpClient(c *gin.Context) {
	email := strings.TrimSpace(c.Query("email"))
	host := c.Request.Host
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	info, err := (&service.L2TPService{}).ClientInfo(email, strings.Trim(host, "[]"))
	jsonObj(c, info, err)
}

// l2tpClientSet turns L2TP on or off for one client email.
func (a *SettingController) l2tpClientSet(c *gin.Context) {
	email := strings.TrimSpace(c.PostForm("email"))
	if email == "" {
		pureJsonMsg(c, http.StatusOK, false, "email is required")
		return
	}
	err := (&service.L2TPService{}).SetClient(email, c.PostForm("enabled") == "true")
	jsonMsg(c, I18nWeb(c, "pages.settings.toasts.modifySettings"), err)
}

// openvpnStatus reports whether the OpenVPN server runs, and its recent log.
func (a *SettingController) openvpnStatus(c *gin.Context) {
	jsonObj(c, (&service.OpenVPNService{}).Status(), nil)
}

// openvpnClient returns a client's OpenVPN login and .ovpn profile.
func (a *SettingController) openvpnClient(c *gin.Context) {
	email := strings.TrimSpace(c.Query("email"))
	host := c.Request.Host
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	info, err := (&service.OpenVPNService{}).ClientInfo(email, strings.Trim(host, "[]"))
	jsonObj(c, info, err)
}

// openvpnClientSet turns OpenVPN on or off for one client email.
func (a *SettingController) openvpnClientSet(c *gin.Context) {
	email := strings.TrimSpace(c.PostForm("email"))
	if email == "" {
		pureJsonMsg(c, http.StatusOK, false, "email is required")
		return
	}
	err := (&service.OpenVPNService{}).SetClient(email, c.PostForm("enabled") == "true")
	jsonMsg(c, I18nWeb(c, "pages.settings.toasts.modifySettings"), err)
}

func (a *SettingController) validateRegex(c *gin.Context) {
	form := &validateRegexForm{}
	if err := c.ShouldBind(form); err != nil {
		pureJsonMsg(c, http.StatusOK, false, err.Error())
		return
	}
	if err := service.ValidateRegex(form.Regex); err != nil {
		pureJsonMsg(c, http.StatusOK, false, err.Error())
		return
	}
	pureJsonMsg(c, http.StatusOK, true, "")
}

// getAllSetting retrieves all current settings as the browser-safe view:
// secret values are redacted and surfaced as has* presence flags instead.
func (a *SettingController) getAllSetting(c *gin.Context) {
	allSetting, err := a.settingService.GetAllSettingView()
	if err != nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.toasts.getSettings"), err)
		return
	}
	jsonObj(c, allSetting, nil)
}

// getDefaultSettings retrieves the default settings based on the host.
func (a *SettingController) getDefaultSettings(c *gin.Context) {
	result, err := a.settingService.GetDefaultSettings(c.Request.Host)
	if err != nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.toasts.getSettings"), err)
		return
	}
	jsonObj(c, result, nil)
}

func (a *SettingController) getFactoryDefaults(c *gin.Context) {
	jsonObj(c, a.settingService.GetFactoryDefaults(), nil)
}

// updateSetting updates all settings with the provided data.
func (a *SettingController) updateSetting(c *gin.Context) {
	form, ok := middleware.BindAndValidate[updateSettingForm](c)
	if !ok {
		return
	}
	allSetting := &form.AllSetting
	oldTwoFactor, twoFactorErr := a.settingService.GetTwoFactorEnable()
	oldPanelOutbound, _ := a.settingService.GetPanelOutbound()
	oldOpenVPN, _ := a.settingService.GetOpenVPNSettings()
	oldL2TP, _ := a.settingService.GetL2TPSettings()
	oldTgEnable, _ := a.settingService.GetTgbotEnabled()
	oldTgToken, _ := a.settingService.GetTgBotToken()
	oldTgChatId, _ := a.settingService.GetTgBotChatId()
	oldTgSalesIds, _ := a.settingService.GetTgBotSalesIds()
	oldTgAPIServer, _ := a.settingService.GetTgBotAPIServer()
	oldDiscordEnable, _ := a.settingService.GetDiscordBotEnable()
	oldDiscordToken, _ := a.settingService.GetDiscordBotToken()
	oldDiscordChannelId, _ := a.settingService.GetDiscordChannelId()
	oldDiscordRunTime, _ := a.settingService.GetDiscordRunTime()
	if twoFactorErr == nil && oldTwoFactor {
		// Rebinding the authenticator is the same class of change as turning 2FA
		// off, so both need a current code. Blank still means "unchanged".
		submittedToken := strings.TrimSpace(allSetting.TwoFactorToken)
		storedToken, _ := a.settingService.GetTwoFactorToken()
		if !allSetting.TwoFactorEnable || (submittedToken != "" && submittedToken != storedToken) {
			if err := a.settingService.VerifyTwoFactorCode(form.TwoFactorCode); err != nil {
				jsonMsg(c, I18nWeb(c, "pages.settings.toasts.modifySettings"), err)
				return
			}
		}
	}
	for kind, tag := range map[string]*string{"openvpn": &allSetting.OpenvpnOutbound, "l2tp": &allSetting.L2tpOutbound} {
		mapped, err := service.TunnelServerOutbound(kind, *tag)
		if err != nil {
			jsonMsg(c, I18nWeb(c, "pages.settings.toasts.modifySettings"), err)
			return
		}
		*tag = mapped
	}
	err := a.settingService.UpdateAllSetting(allSetting, service.SecretClears{
		TgBotToken:       form.ClearTgBotToken,
		LdapPassword:     form.ClearLdapPassword,
		SmtpPassword:     form.ClearSmtpPassword,
		DiscordBotToken:  form.ClearDiscordBotToken,
		WechatWebhookURL: form.ClearWechatWebhookURL,
		WechatToken:      form.ClearWechatToken,
	})
	if err == nil && twoFactorErr == nil && !oldTwoFactor && allSetting.TwoFactorEnable {
		if bumpErr := a.userService.BumpLoginEpoch(); bumpErr != nil {
			err = bumpErr
		}
	}
	if err == nil && (allSetting.OpenvpnEnable != oldOpenVPN.Enable || allSetting.OpenvpnOutbound != oldOpenVPN.Outbound) {
		// The "openvpn" TPROXY inbound and its routing rule live in the generated config.
		if applyErr := a.xrayService.RestartXray(false); applyErr != nil {
			logger.Warning("apply openvpn change failed:", applyErr)
		}
	}
	if err == nil && (allSetting.L2tpEnable != oldL2TP.Enable || allSetting.L2tpOutbound != oldL2TP.Outbound) {
		// The "l2tp" TPROXY inbound and its routing rule live in the generated config.
		if applyErr := a.xrayService.RestartXray(false); applyErr != nil {
			logger.Warning("apply l2tp change failed:", applyErr)
		}
	}
	if err == nil && form.PanelOutbound != oldPanelOutbound {
		// The egress bridge lives in the generated config; reconcile the
		// running core. One SOCKS inbound plus one routing rule — both
		// hot-appliable, so this normally does not restart Xray.
		if applyErr := a.xrayService.RestartXray(false); applyErr != nil {
			logger.Warning("apply panel outbound change failed:", applyErr)
		}
	}
	// UpdateAllSetting already restored a redacted-blank token, so allSetting.TgBotToken is the effective value to compare.
	if err == nil && reloadTgbotFunc != nil {
		tgChanged := oldTgEnable != allSetting.TgBotEnable ||
			(allSetting.TgBotEnable && (oldTgToken != allSetting.TgBotToken ||
				oldTgChatId != allSetting.TgBotChatId ||
				oldTgSalesIds != allSetting.TgBotSalesIds ||
				oldTgAPIServer != allSetting.TgBotAPIServer))
		if tgChanged {
			reloadTgbotFunc()
		}
	}
	if err == nil && reloadDiscordFunc != nil {
		discordChanged := oldDiscordEnable != allSetting.DiscordBotEnable ||
			oldDiscordRunTime != allSetting.DiscordRunTime ||
			(allSetting.DiscordBotEnable && (oldDiscordToken != allSetting.DiscordBotToken ||
				oldDiscordChannelId != allSetting.DiscordChannelId))
		if discordChanged {
			reloadDiscordFunc()
		}
	}
	if err == nil && reloadWechatFunc != nil {
		reloadWechatFunc()
	}
	jsonMsg(c, I18nWeb(c, "pages.settings.toasts.modifySettings"), err)
}

// updateUser updates the current user's username and password.
func (a *SettingController) updateUser(c *gin.Context) {
	form := &updateUserForm{}
	err := c.ShouldBind(form)
	if err != nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.toasts.modifySettings"), err)
		return
	}
	user := session.GetLoginUser(c)
	if user.Username != form.OldUsername || !crypto.CheckPasswordHash(user.Password, form.OldPassword) {
		jsonMsg(c, I18nWeb(c, "pages.settings.toasts.modifyUserError"), errors.New(I18nWeb(c, "pages.settings.toasts.originalUserPassIncorrect")))
		return
	}
	if form.NewUsername == "" || form.NewPassword == "" {
		jsonMsg(c, I18nWeb(c, "pages.settings.toasts.modifyUserError"), errors.New(I18nWeb(c, "pages.settings.toasts.userPassMustBeNotEmpty")))
		return
	}
	if err := a.settingService.VerifyTwoFactorCode(form.TwoFactorCode); err != nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.toasts.modifyUserError"), err)
		return
	}
	err = a.userService.UpdateUser(user.Id, form.NewUsername, form.NewPassword)
	if err == nil {
		user.Username = form.NewUsername
		user.Password, _ = crypto.HashPasswordAsBcrypt(form.NewPassword)
		if saveErr := session.SetLoginUser(c, user); saveErr != nil {
			err = saveErr
		}
	}
	jsonMsg(c, I18nWeb(c, "pages.settings.toasts.modifyUser"), err)
}

// restartPanel restarts the panel service after a delay.
func (a *SettingController) restartPanel(c *gin.Context) {
	answer := entity.PanelRestart{TLS: c.Request.TLS != nil, NextTLS: a.settingService.DirectHTTPSConfigured()}
	if addr, ok := c.Request.Context().Value(http.LocalAddrContextKey).(*net.TCPAddr); ok {
		answer.Port = addr.Port
	}
	answer.NextPort, _ = a.settingService.GetListenPort()
	err := a.panelService.RestartPanel(time.Second * 3)
	jsonMsgObj(c, I18nWeb(c, "pages.settings.restartPanelSuccess"), answer, err)
}

// getDefaultXrayConfig retrieves the default Xray configuration.
func (a *SettingController) getDefaultXrayConfig(c *gin.Context) {
	defaultJsonConfig, err := a.settingService.GetDefaultXrayConfig()
	if err != nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.toasts.getSettings"), err)
		return
	}
	jsonObj(c, defaultJsonConfig, nil)
}

type apiTokenCreateForm struct {
	Name      string `json:"name" form:"name"`
	Scope     string `json:"scope" form:"scope"`
	ExpiresAt int64  `json:"expiresAt" form:"expiresAt"`
}

type apiTokenEnabledForm struct {
	Enabled       bool   `json:"enabled" form:"enabled"`
	ExpectedScope string `json:"expectedScope" form:"expectedScope"`
}

type apiTokenScopeForm struct {
	ExpectedScope string `json:"expectedScope" form:"expectedScope"`
}

func (a *SettingController) listApiTokens(c *gin.Context) {
	rows, err := a.apiTokenService.List()
	if err != nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.toasts.getSettings"), err)
		return
	}
	jsonObj(c, rows, nil)
}

func (a *SettingController) createApiToken(c *gin.Context) {
	form := &apiTokenCreateForm{}
	if err := c.ShouldBind(form); err != nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.toasts.modifySettings"), err)
		return
	}
	row, err := a.apiTokenService.Create(form.Name, form.Scope, form.ExpiresAt)
	if err != nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.toasts.modifySettings"), err)
		return
	}
	jsonObj(c, row, nil)
}

func (a *SettingController) deleteApiToken(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.toasts.modifySettings"), err)
		return
	}
	form := &apiTokenScopeForm{}
	if bindErr := c.ShouldBind(form); bindErr != nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.toasts.modifySettings"), bindErr)
		return
	}
	jsonMsg(c, I18nWeb(c, "pages.settings.toasts.modifySettings"), a.apiTokenService.DeleteExpectedScope(id, form.ExpectedScope))
}

func (a *SettingController) setApiTokenEnabled(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.toasts.modifySettings"), err)
		return
	}
	form := &apiTokenEnabledForm{}
	if bindErr := c.ShouldBind(form); bindErr != nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.toasts.modifySettings"), bindErr)
		return
	}
	jsonMsg(c, I18nWeb(c, "pages.settings.toasts.modifySettings"), a.apiTokenService.SetEnabledExpectedScope(id, form.ExpectedScope, form.Enabled))
}

func (a *SettingController) testSmtp(c *gin.Context) {
	if emailService == nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.smtpNotInitialized"), errors.New("email service not available"))
		return
	}
	logger.Info("SMTP test: starting...")
	result := emailService.TestConnection()
	if !result.Success {
		logger.Warning("SMTP test failed at", result.Stage+":", result.Message)
		c.JSON(200, gin.H{
			"success": false,
			"stage":   result.Stage,
			"msg":     result.Message,
		})
		return
	}
	logger.Info("SMTP test: success")
	c.JSON(200, gin.H{
		"success": true,
		"stage":   result.Stage,
		"msg":     result.Message,
	})
}

func (a *SettingController) testTgBot(c *gin.Context) {
	enabled, err := a.settingService.GetTgbotEnabled()
	if err != nil || !enabled {
		jsonMsg(c, I18nWeb(c, "pages.settings.tgBotNotEnabled"), errors.New("telegram bot disabled"))
		return
	}
	// Import tgbot package would create a circular dependency, so we call
	// the test through the global function registered at startup.
	if testTgFunc != nil {
		if err := testTgFunc(); err != nil {
			jsonMsg(c, I18nWeb(c, "pages.settings.tgTestFailed")+": "+err.Error(), err)
			return
		}
		jsonMsg(c, I18nWeb(c, "pages.settings.tgTestSuccess"), nil)
		return
	}
	jsonMsg(c, I18nWeb(c, "pages.settings.tgBotNotRunning"), errors.New("bot not started"))
}

// tgBotCapabilities reports what the bot can do. Inline mode is a BotFather
// switch the API can read but never set, so the panel warns when lists can't open.
func (a *SettingController) tgBotCapabilities(c *gin.Context) {
	enabled, err := a.settingService.GetTgbotEnabled()
	if err != nil || !enabled {
		jsonMsg(c, I18nWeb(c, "pages.settings.tgBotNotEnabled"), errors.New("telegram bot disabled"))
		return
	}
	if tgCapsFunc == nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.tgBotNotRunning"), errors.New("bot not started"))
		return
	}
	caps, err := tgCapsFunc()
	if err != nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.tgTestFailed")+": "+err.Error(), err)
		return
	}
	jsonObj(c, caps, nil)
}

// TgBotCapabilities is the browser-safe shape of the bot's own capabilities.
type TgBotCapabilities struct {
	InlineEnabled bool `json:"inlineEnabled" example:"true"`
	// GroupPrivacy off means the bot reads every group message; when it is on,
	// a bare /start in a group is invisible to the bot.
	GroupPrivacy bool   `json:"groupPrivacy" example:"false"`
	Username     string `json:"username" example:"xui_bot"`
	Running      bool   `json:"running" example:"true"`
}

// TgBotProfile is the bot's public Telegram profile, editable after setup.
type TgBotProfile struct {
	Name             string `json:"name" form:"name" example:"Infinix Shop"`
	Description      string `json:"description" form:"description" example:"Buy and manage your plans."`
	ShortDescription string `json:"shortDescription" form:"shortDescription" example:"Plans and support"`
}

// Wired from the web layer like tgCapsFunc; photo is a JPEG or nil to keep the current one.
var (
	tgProfileGetFunc func() (TgBotProfile, error)
	tgProfileSetFunc func(p TgBotProfile, photo []byte) error
)

// SetTgBotProfileFuncs registers the bot profile reader and writer.
func SetTgBotProfileFuncs(get func() (TgBotProfile, error), set func(TgBotProfile, []byte) error) {
	tgProfileGetFunc, tgProfileSetFunc = get, set
}

const tgBotPhotoMaxBytes = 5 << 20

func (a *SettingController) getTgBotProfile(c *gin.Context) {
	if tgProfileGetFunc == nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.tgBotNotRunning"), errors.New("bot not started"))
		return
	}
	p, err := tgProfileGetFunc()
	if err != nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.tgBotNotRunning")+": "+err.Error(), err)
		return
	}
	jsonObj(c, p, nil)
}

func (a *SettingController) setTgBotProfile(c *gin.Context) {
	if tgProfileSetFunc == nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.tgBotNotRunning"), errors.New("bot not started"))
		return
	}
	var p TgBotProfile
	if err := c.ShouldBind(&p); err != nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.tgProfileFailed"), err)
		return
	}
	var photo []byte
	if fh, err := c.FormFile("photo"); err == nil {
		if fh.Size > tgBotPhotoMaxBytes {
			jsonMsg(c, I18nWeb(c, "pages.settings.tgProfileFailed"), errors.New("photo is larger than 5 MB"))
			return
		}
		f, err := fh.Open()
		if err != nil {
			jsonMsg(c, I18nWeb(c, "pages.settings.tgProfileFailed"), err)
			return
		}
		photo, err = io.ReadAll(io.LimitReader(f, tgBotPhotoMaxBytes+1))
		_ = f.Close()
		if err != nil {
			jsonMsg(c, I18nWeb(c, "pages.settings.tgProfileFailed"), err)
			return
		}
		if ct := http.DetectContentType(photo); ct != "image/jpeg" {
			jsonMsg(c, I18nWeb(c, "pages.settings.tgProfileFailed"), errors.New("photo must be a JPEG, got "+ct))
			return
		}
	}
	if err := tgProfileSetFunc(p, photo); err != nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.tgProfileFailed")+": "+err.Error(), err)
		return
	}
	jsonMsg(c, I18nWeb(c, "pages.settings.tgProfileSaved"), nil)
}

// tgCapsFunc is wired from the web layer; importing tgbot here is circular.
var tgCapsFunc func() (TgBotCapabilities, error)

// SetTgBotCapsFunc registers the capability probe.
func SetTgBotCapsFunc(fn func() (TgBotCapabilities, error)) { tgCapsFunc = fn }

// testTgFunc is set from web layer to test Telegram sending without circular imports.
var testTgFunc func() error

// SetTestTgFunc registers the function used to test Telegram sending.
func SetTestTgFunc(fn func() error) { testTgFunc = fn }

// reloadTgbotFunc is wired from the web layer; importing tgbot here would be a circular dependency.
var reloadTgbotFunc func()

func SetReloadTgbotFunc(fn func()) { reloadTgbotFunc = fn }

// emailService is set from web layer.
var emailService *email.EmailService

// SetEmailService registers the email service for test endpoints.
func SetEmailService(s *email.EmailService) { emailService = s }

// reloadDiscordFunc is wired from the web layer to reschedule or cancel Discord notify job.
var reloadDiscordFunc func()

func SetReloadDiscordFunc(fn func()) { reloadDiscordFunc = fn }

// discordService is set from web layer.
var discordService *discord.DiscordService

// SetDiscordService registers the Discord service for test endpoints.
func SetDiscordService(s *discord.DiscordService) { discordService = s }

func (a *SettingController) testDiscord(c *gin.Context) {
	if discordService == nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.discordNotInitialized"), errors.New("discord service not available"))
		return
	}
	enabled, err := a.settingService.GetDiscordBotEnable()
	if err != nil || !enabled {
		jsonMsg(c, I18nWeb(c, "pages.settings.discordBotNotEnabled"), errors.New("discord bot disabled"))
		return
	}
	if err := discordService.SendTest(c.Request.Context()); err != nil {
		jsonMsg(c, I18nWeb(c, "pages.settings.discordTestFailed")+": "+err.Error(), err)
		return
	}
	jsonMsg(c, I18nWeb(c, "pages.settings.discordTestSuccess"), nil)
}
