package service

import (
	"errors"
	"slices"
	"strings"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/l2tp"
)

// L2TPService maps the L2TP settings and clients onto the server. Logins are
// shared with OpenVPN: one client has one username and password.
type L2TPService struct {
	settingService SettingService
	openvpnService OpenVPNService
}

// ErrL2TPUnavailable means L2TP is off or the client may not use it.
var ErrL2TPUnavailable = errors.New("l2tp is not available for this client")

// Desired returns the server state for the l2tp job.
func (s *L2TPService) Desired() (l2tp.Desired, error) {
	o, err := s.settingService.GetL2TPSettings()
	if err != nil {
		return l2tp.Desired{}, err
	}
	d := l2tp.Desired{Enable: o.Enable, Port: o.Port, PSK: o.PSK, AllowPlain: o.AllowPlain, Users: map[string]l2tp.User{}}
	if !o.Enable {
		return d, nil
	}
	active, err := s.openvpnService.activeClients(o.Clients)
	if err != nil {
		return d, err
	}
	emails := make([]string, 0, len(active))
	for _, r := range active {
		emails = append(emails, r.Email)
	}
	creds, err := s.openvpnService.credsFor(emails)
	if err != nil {
		return d, err
	}
	routes := tunnelRoutes()
	for key, r := range active {
		c := creds[key]
		d.Users[c.User] = l2tp.User{Email: r.Email, Password: c.Password, LimitIP: r.LimitIP, Port: routes[c.routeKey(key)].Port}
	}
	return d, nil
}

// L2TPClientInfo is what the panel and the subscription page show a client.
type L2TPClientInfo struct {
	// ServerEnabled is the L2TP server switch; Enabled is the client's own.
	ServerEnabled bool   `json:"serverEnabled"`
	Enabled       bool   `json:"enabled"`
	Active        bool   `json:"active"`
	Server        string `json:"server"`
	Port          int    `json:"port"`
	PSK           string `json:"psk"`
	AllowPlain    bool   `json:"allowPlain"`
	Username      string `json:"username"`
	Password      string `json:"password"`
}

// ClientInfo returns the L2TP login of one client email.
// requestHost is the server address unless the l2tpHost setting overrides it.
func (s *L2TPService) ClientInfo(email, requestHost string) (L2TPClientInfo, error) {
	var info L2TPClientInfo
	o, err := s.settingService.GetL2TPSettings()
	if err != nil {
		return info, err
	}
	info.ServerEnabled = o.Enable
	if !o.Enable || email == "" || !slices.ContainsFunc(o.Clients, func(e string) bool { return strings.EqualFold(e, email) }) {
		return info, nil
	}
	info.Enabled = true
	active, err := s.openvpnService.activeClients([]string{email})
	if err != nil {
		return info, err
	}
	_, info.Active = active[strings.ToLower(email)]
	creds, err := s.openvpnService.credsFor([]string{email})
	if err != nil {
		return info, err
	}
	c := creds[strings.ToLower(email)]
	info.Username, info.Password = c.User, c.Password
	info.Server = strings.TrimSpace(o.Host)
	if info.Server == "" {
		info.Server = requestHost
	}
	info.Port, info.PSK, info.AllowPlain = o.Port, o.PSK, o.AllowPlain
	return info, nil
}

// ClientInfoForSub returns the L2TP info of the first L2TP client of a subscription.
func (s *L2TPService) ClientInfoForSub(subID, requestHost string) (L2TPClientInfo, error) {
	o, err := s.settingService.GetL2TPSettings()
	if err != nil || !o.Enable || !l2tp.Supported() || subID == "" || len(o.Clients) == 0 {
		return L2TPClientInfo{}, ErrL2TPUnavailable
	}
	var records []model.ClientRecord
	if err := database.GetDB().Where("sub_id = ? AND email IN ?", subID, o.Clients).Find(&records).Error; err != nil {
		return L2TPClientInfo{}, err
	}
	for _, r := range records {
		info, err := s.ClientInfo(r.Email, requestHost)
		if err == nil && info.Active {
			return info, nil
		}
	}
	return L2TPClientInfo{}, ErrL2TPUnavailable
}

// SetClient adds or removes a client email from the L2TP client list.
func (s *L2TPService) SetClient(email string, enabled bool) error {
	return setAccessList(&s.settingService, "l2tpClients", email, enabled)
}

// Status reports the L2TP server state.
func (s *L2TPService) Status() l2tp.Status {
	return l2tp.GetManager().Status()
}
