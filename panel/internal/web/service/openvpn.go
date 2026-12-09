package service

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/l2tp"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/openvpn"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/tproxy"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/util/random"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/xray"

	"gorm.io/gorm"
)

// OpenVPNService maps the OpenVPN settings and clients onto the server.
type OpenVPNService struct {
	settingService SettingService
}

// ErrOpenVPNUnavailable means OpenVPN is off or the client may not use it.
var ErrOpenVPNUnavailable = errors.New("openvpn is not available for this client")

const openvpnCredentialsKey = "openvpnCredentials"

// openvpnCred is a client's generated OpenVPN login and its registered devices.
type openvpnCred struct {
	User     string   `json:"u"`
	Password string   `json:"p"`
	Devices  []string `json:"d,omitempty"`
	// Outbound is the user's own OpenVPN/L2TP exit; blank = the server's.
	Outbound string `json:"o,omitempty"`
}

// TunnelInboundOutbound builds the outbound into an inbound for one client; the
// sub package sets it, since it imports this one.
var TunnelInboundOutbound func(inboundID int, email, tag string) (map[string]any, error)

// tunnelRoutes maps every per-user outbound in use to its Xray inbound.
func tunnelRoutes() map[string]tproxy.Route {
	creds := (&OpenVPNService{}).loadCreds()
	tags := make([]string, 0, len(creds))
	for email, c := range creds {
		tags = append(tags, c.routeKey(email))
	}
	return tproxy.UserRoutes(tags)
}

// tunnelInboundPrefix marks an outbound value that routes through an inbound.
const tunnelInboundPrefix = "inbound:"

// routeKey is the user's route: an inbound is dialled with the user's own
// credentials, so each user routed through one needs a route of their own.
func (c openvpnCred) routeKey(email string) string {
	if strings.HasPrefix(c.Outbound, tunnelInboundPrefix) {
		return c.Outbound + ":" + strings.ToLower(email)
	}
	return c.Outbound
}

// parseInboundRouteKey splits a routeKey made for an inbound.
func parseInboundRouteKey(key string) (inboundID int, email string, ok bool) {
	rest, found := strings.CutPrefix(key, tunnelInboundPrefix)
	idText, email, found2 := strings.Cut(rest, ":")
	id, err := strconv.Atoi(idText)
	return id, email, found && found2 && err == nil
}

// XrayMetered lists (lower-cased) the users whose OpenVPN/L2TP traffic their inbound
// already counts; one read per traffic tick, not one per user.
func (s *OpenVPNService) XrayMetered() map[string]bool {
	metered := map[string]bool{}
	for email, c := range s.loadCreds() {
		if strings.HasPrefix(c.Outbound, tunnelInboundPrefix) {
			metered[strings.ToLower(email)] = true
		}
	}
	return metered
}

func tunnelServerEnabled(settings *SettingService) bool {
	o, err1 := settings.GetOpenVPNSettings()
	l, err2 := settings.GetL2TPSettings()
	return (err1 == nil && o.Enable) || (err2 == nil && l.Enable)
}

// TunnelOutbound returns a client's own OpenVPN/L2TP outbound tag.
func (s *OpenVPNService) TunnelOutbound(email string) string {
	return s.loadCreds()[strings.ToLower(email)].Outbound
}

// SetTunnelOutbound sets a client's own outbound; changed reports whether the
// Xray inbounds must be rebuilt.
func (s *OpenVPNService) SetTunnelOutbound(email, outboundTag string) (bool, error) {
	if _, err := s.credsFor([]string{email}); err != nil {
		return false, err
	}
	kind := openvpn.InboundTag
	if !onAccessList(&s.settingService, "openvpnClients", email) {
		kind = l2tp.InboundTag
	}
	outboundTag, err := tunnelDirectOutbound(&s.settingService, kind, outboundTag)
	if err != nil {
		return false, err
	}
	if rest, ok := strings.CutPrefix(outboundTag, tunnelInboundPrefix); ok {
		id, err := strconv.Atoi(rest)
		if err == nil {
			_, err = TunnelInboundOutbound(id, email, "check")
		}
		if err != nil {
			return false, fmt.Errorf("%s cannot be routed through inbound %s: %w", email, rest, err)
		}
	}
	openvpnCredMu.Lock()
	defer openvpnCredMu.Unlock()
	before := tunnelRoutes()
	creds := s.loadCreds()
	key := strings.ToLower(email)
	c := creds[key]
	if c.Outbound == outboundTag {
		return false, nil
	}
	c.Outbound = outboundTag
	creds[key] = c
	if err := s.saveCreds(creds); err != nil {
		return false, err
	}
	return !maps.Equal(before, tunnelRoutes()), nil
}

// ErrTunnelLogin reports an OpenVPN/L2TP login that cannot be stored.
var ErrTunnelLogin = errors.New("invalid OpenVPN/L2TP login")

// chap-secrets and OpenVPN's auth both break on blanks, quotes and comment marks.
var tunnelUserRe = regexp.MustCompile(`^[A-Za-z0-9._-]{3,32}$`)

// SetLogin replaces a client's OpenVPN/L2TP username and password.
func (s *OpenVPNService) SetLogin(email, user, password string) error {
	switch {
	case !tunnelUserRe.MatchString(user):
		return fmt.Errorf("%w: the username needs 3-32 letters, digits, dots, dashes or underscores", ErrTunnelLogin)
	case len(password) < 6 || len(password) > 64 || strings.ContainsAny(password, " \t\r\n\"'\\#"):
		return fmt.Errorf("%w: the password needs 6-64 characters without spaces, quotes, backslashes or #", ErrTunnelLogin)
	case !hasTunnelAccess(&s.settingService, email):
		return fmt.Errorf("%w: %s has no OpenVPN/L2TP access", ErrTunnelLogin, email)
	}
	if _, err := s.credsFor([]string{email}); err != nil {
		return err
	}
	openvpnCredMu.Lock()
	defer openvpnCredMu.Unlock()
	creds := s.loadCreds()
	key := strings.ToLower(email)
	for other, c := range creds {
		if other != key && strings.EqualFold(c.User, user) {
			return fmt.Errorf("%w: the username %s is taken", ErrTunnelLogin, user)
		}
	}
	c := creds[key]
	c.User, c.Password = user, password
	creds[key] = c
	return s.saveCreds(creds)
}

func hasTunnelAccess(settings *SettingService, email string) bool {
	return slices.ContainsFunc(tunnelAccessKeys, func(key string) bool { return onAccessList(settings, key, email) })
}

func onAccessList(settings *SettingService, key, email string) bool {
	raw, _ := settings.getString(key)
	var list []string
	_ = json.Unmarshal([]byte(raw), &list)
	return slices.ContainsFunc(list, func(e string) bool { return strings.EqualFold(e, email) })
}

// tunnelDirectMu serializes the template read-modify-write of concurrent saves.
var tunnelDirectMu sync.Mutex

// tunnelDirectTag is the Direct (freedom) outbound of the default Xray template.
const tunnelDirectTag = "direct"

// tunnelDirectOutbound swaps a Direct pick for kind's own freedom outbound, added
// once to the Xray template so it is listed and editable under Outbounds.
func tunnelDirectOutbound(settings *SettingService, kind, outbound string) (string, error) {
	if outbound != tunnelDirectTag {
		return outbound, nil
	}
	tunnelDirectMu.Lock()
	defer tunnelDirectMu.Unlock()
	raw, err := settings.GetXrayConfigTemplate()
	if err != nil {
		return "", err
	}
	dec := json.NewDecoder(strings.NewReader(raw))
	dec.UseNumber()
	var tmpl map[string]any
	if err := dec.Decode(&tmpl); err != nil {
		return "", fmt.Errorf("xray template: %w", err)
	}
	outbounds, _ := tmpl["outbounds"].([]any)
	for _, o := range outbounds {
		if m, ok := o.(map[string]any); ok && m["tag"] == kind {
			return kind, nil
		}
	}
	tmpl["outbounds"] = append(outbounds, map[string]any{
		"tag": kind, "protocol": "freedom", "settings": map[string]any{"domainStrategy": "AsIs"},
	})
	next, err := json.MarshalIndent(tmpl, "", "  ")
	if err != nil {
		return "", err
	}
	return kind, settings.setString("xrayTemplateConfig", string(next))
}

// TunnelServerOutbound maps the OpenVPN/L2TP server outbound setting the same way.
func TunnelServerOutbound(kind, outbound string) (string, error) {
	return tunnelDirectOutbound(&SettingService{}, kind, outbound)
}

// openvpnCredMu serializes read-modify-write of the stored credentials.
var openvpnCredMu sync.Mutex

func (s *OpenVPNService) loadCreds() map[string]openvpnCred {
	creds := map[string]openvpnCred{}
	raw, _ := s.settingService.getString(openvpnCredentialsKey)
	if raw != "" {
		_ = json.Unmarshal([]byte(raw), &creds)
	}
	return creds
}

func (s *OpenVPNService) saveCreds(creds map[string]openvpnCred) error {
	raw, err := json.Marshal(creds)
	if err != nil {
		return err
	}
	return s.settingService.setString(openvpnCredentialsKey, string(raw))
}

// credsFor returns the login of every given email, creating random ones
// for emails that have none yet.
func (s *OpenVPNService) credsFor(emails []string) (map[string]openvpnCred, error) {
	openvpnCredMu.Lock()
	defer openvpnCredMu.Unlock()
	creds := s.loadCreds()
	used := map[string]bool{}
	for _, c := range creds {
		used[c.User] = true
	}
	changed := false
	out := make(map[string]openvpnCred, len(emails))
	for _, email := range emails {
		key := strings.ToLower(email)
		c, ok := creds[key]
		if !ok {
			c = openvpnCred{Password: random.Seq(12)}
			for c.User == "" || used[c.User] {
				c.User = "u" + random.NumLower(7)
			}
			used[c.User] = true
			creds[key] = c
			changed = true
		}
		out[key] = c
	}
	if changed {
		if err := s.saveCreds(creds); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// RememberDevice stores a device (MAC) a client registered on first login.
func (s *OpenVPNService) RememberDevice(email, hw string) {
	openvpnCredMu.Lock()
	defer openvpnCredMu.Unlock()
	creds := s.loadCreds()
	key := strings.ToLower(email)
	c, ok := creds[key]
	if !ok || slices.Contains(c.Devices, hw) {
		return
	}
	c.Devices = append(c.Devices, hw)
	creds[key] = c
	_ = s.saveCreds(creds)
}

// activeClients returns the allowed clients that are enabled, not expired
// and not out of traffic, keyed by lower-cased email.
func (s *OpenVPNService) activeClients(allowed []string) (map[string]model.ClientRecord, error) {
	out := map[string]model.ClientRecord{}
	if len(allowed) == 0 {
		return out, nil
	}
	db := database.GetDB()
	var records []model.ClientRecord
	if err := db.Where("email IN ?", allowed).Find(&records).Error; err != nil {
		return nil, err
	}
	var traffics []xray.ClientTraffic
	if err := db.Where("email IN ?", allowed).Find(&traffics).Error; err != nil {
		return nil, err
	}
	trafficByEmail := make(map[string]xray.ClientTraffic, len(traffics))
	for _, t := range traffics {
		trafficByEmail[strings.ToLower(t.Email)] = t
	}
	now := time.Now().UnixMilli()
	for _, r := range records {
		if !r.Enable || (r.ExpiryTime > 0 && r.ExpiryTime <= now) {
			continue
		}
		key := strings.ToLower(r.Email)
		if t, ok := trafficByEmail[key]; ok {
			if !t.Enable || (t.Total > 0 && t.Up+t.Down >= t.Total) {
				continue
			}
		}
		out[key] = r
	}
	return out, nil
}

// Desired returns the server state for the openvpn job.
func (s *OpenVPNService) Desired() (openvpn.Desired, error) {
	o, err := s.settingService.GetOpenVPNSettings()
	if err != nil {
		return openvpn.Desired{}, err
	}
	d := openvpn.Desired{Enable: o.Enable, Port: o.Port, Proto: o.Proto, Users: map[string]openvpn.User{}}
	if !o.Enable {
		return d, nil
	}
	active, err := s.activeClients(o.Clients)
	if err != nil {
		return d, err
	}
	emails := make([]string, 0, len(active))
	for _, r := range active {
		emails = append(emails, r.Email)
	}
	creds, err := s.credsFor(emails)
	if err != nil {
		return d, err
	}
	routes := tunnelRoutes()
	for key, r := range active {
		c := creds[key]
		d.Users[c.User] = openvpn.User{
			Port:         routes[c.routeKey(key)].Port,
			Email:        r.Email,
			Password:     c.Password,
			LimitIP:      r.LimitIP,
			LimitDevices: r.LimitHwid,
			Devices:      c.Devices,
		}
	}
	return d, nil
}

// OpenVPNClientInfo is what the panel and the subscription page show a client.
type OpenVPNClientInfo struct {
	// ServerEnabled is the OpenVPN server switch; Enabled is the client's own.
	ServerEnabled bool   `json:"serverEnabled"`
	Enabled       bool   `json:"enabled"`
	Active        bool   `json:"active"`
	Username      string `json:"username"`
	Password      string `json:"password"`
	Profile       string `json:"profile"`
	FileName      string `json:"fileName"`
}

// ClientInfo returns the OpenVPN login and profile of one client email.
// requestHost is the server address unless the openvpnHost setting overrides it.
func (s *OpenVPNService) ClientInfo(email, requestHost string) (OpenVPNClientInfo, error) {
	var info OpenVPNClientInfo
	o, err := s.settingService.GetOpenVPNSettings()
	if err != nil {
		return info, err
	}
	info.ServerEnabled = o.Enable
	if !o.Enable || email == "" || !slices.ContainsFunc(o.Clients, func(e string) bool { return strings.EqualFold(e, email) }) {
		return info, nil
	}
	info.Enabled = true
	active, err := s.activeClients([]string{email})
	if err != nil {
		return info, err
	}
	_, info.Active = active[strings.ToLower(email)]
	creds, err := s.credsFor([]string{email})
	if err != nil {
		return info, err
	}
	c := creds[strings.ToLower(email)]
	info.Username, info.Password = c.User, c.Password
	host := strings.TrimSpace(o.Host)
	if host == "" {
		host = requestHost
	}
	if host == "" {
		return info, errors.New("openvpn: no server address; set it in the OpenVPN settings")
	}
	if info.Profile, err = openvpn.ClientProfile(host, o.Port, o.Proto); err != nil {
		return info, err
	}
	info.FileName = openvpnFileName(email)
	return info, nil
}

// ClientInfoForSub returns the OpenVPN info of the first OpenVPN client of a subscription.
func (s *OpenVPNService) ClientInfoForSub(subID, requestHost string) (OpenVPNClientInfo, error) {
	o, err := s.settingService.GetOpenVPNSettings()
	if err != nil || !o.Enable || !openvpn.Supported() || subID == "" || len(o.Clients) == 0 {
		return OpenVPNClientInfo{}, ErrOpenVPNUnavailable
	}
	var records []model.ClientRecord
	if err := database.GetDB().Where("sub_id = ? AND email IN ?", subID, o.Clients).Find(&records).Error; err != nil {
		return OpenVPNClientInfo{}, err
	}
	for _, r := range records {
		info, err := s.ClientInfo(r.Email, requestHost)
		if err == nil && info.Active {
			return info, nil
		}
	}
	return OpenVPNClientInfo{}, ErrOpenVPNUnavailable
}

// SetClient adds or removes a client email from the OpenVPN client list.
func (s *OpenVPNService) SetClient(email string, enabled bool) error {
	return setAccessList(&s.settingService, "openvpnClients", email, enabled)
}

// setAccessList adds or removes an email in a stored JSON email list.
func setAccessList(settings *SettingService, key, email string, enabled bool) error {
	openvpnCredMu.Lock()
	defer openvpnCredMu.Unlock()
	return editAccessListLocked(settings, key, func(list []string) []string {
		list = slices.DeleteFunc(list, func(e string) bool { return strings.EqualFold(e, email) })
		if enabled {
			list = append(list, email)
		}
		return list
	})
}

func editAccessListLocked(settings *SettingService, key string, edit func([]string) []string) error {
	raw, err := settings.getString(key)
	if err != nil {
		return err
	}
	var list []string
	if strings.TrimSpace(raw) != "" {
		if err := json.Unmarshal([]byte(raw), &list); err != nil {
			return fmt.Errorf("%s is not a JSON array: %w", key, err)
		}
	}
	before := slices.Clone(list)
	list = edit(list)
	if raw != "" && slices.Equal(before, list) {
		return nil
	}
	if list == nil {
		list = []string{}
	}
	next, err := json.Marshal(list)
	if err != nil {
		return err
	}
	return settings.setString(key, string(next))
}

// tunnelAccessKeys are the stored lists that grant a client OpenVPN or L2TP.
var tunnelAccessKeys = []string{"openvpnClients", "l2tpClients"}

// RenameTunnelAccess carries a renamed client's OpenVPN/L2TP access and login.
func RenameTunnelAccess(oldEmail, newEmail string) error {
	if strings.EqualFold(oldEmail, newEmail) {
		return nil
	}
	return editTunnelAccess(oldEmail, func(list []string) []string {
		for i, e := range list {
			if strings.EqualFold(e, oldEmail) {
				list[i] = newEmail
			}
		}
		return list
	}, func(creds map[string]openvpnCred) {
		if c, ok := creds[strings.ToLower(oldEmail)]; ok {
			creds[strings.ToLower(newEmail)] = c
			delete(creds, strings.ToLower(oldEmail))
		}
	})
}

// DropTunnelAccess forgets a deleted client's OpenVPN/L2TP access and login.
func DropTunnelAccess(email string) error {
	return editTunnelAccess(email, func(list []string) []string {
		return slices.DeleteFunc(list, func(e string) bool { return strings.EqualFold(e, email) })
	}, func(creds map[string]openvpnCred) {
		delete(creds, strings.ToLower(email))
	})
}

// TunnelOnlyClient returns the client of a subscription that has OpenVPN or
// L2TP access; ok is false when there is none.
func TunnelOnlyClient(subID string) (model.ClientRecord, bool, error) {
	var rec model.ClientRecord
	if subID == "" {
		return rec, false, nil
	}
	err := database.GetDB().Where("sub_id = ?", subID).First(&rec).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return rec, false, nil
	}
	if err != nil {
		return rec, false, err
	}
	settings := &SettingService{}
	for _, key := range tunnelAccessKeys {
		raw, err := settings.getString(key)
		if err != nil {
			return rec, false, err
		}
		var list []string
		_ = json.Unmarshal([]byte(raw), &list)
		if slices.ContainsFunc(list, func(e string) bool { return strings.EqualFold(e, rec.Email) }) {
			return rec, true, nil
		}
	}
	return rec, false, nil
}

func dropTunnelAccessAll(emails []string) {
	for _, email := range emails {
		if err := DropTunnelAccess(email); err != nil {
			logger.Warning("drop openvpn/l2tp access of", email, "failed:", err)
		}
	}
}

func editTunnelAccess(email string, editList func([]string) []string, editCreds func(map[string]openvpnCred)) error {
	openvpnCredMu.Lock()
	defer openvpnCredMu.Unlock()
	settings := &SettingService{}
	for _, key := range tunnelAccessKeys {
		if err := editAccessListLocked(settings, key, editList); err != nil {
			return err
		}
	}
	o := OpenVPNService{}
	creds := o.loadCreds()
	if _, ok := creds[strings.ToLower(email)]; !ok {
		return nil
	}
	editCreds(creds)
	return o.saveCreds(creds)
}

func openvpnFileName(email string) string {
	return strings.Map(func(r rune) rune {
		if r < 128 && (r == '-' || r == '_' || r == '.' || r >= '0' && r <= '9' || r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z') {
			return r
		}
		return '_'
	}, email) + ".ovpn"
}

// Status reports the OpenVPN server state.
func (s *OpenVPNService) Status() openvpn.Status {
	return openvpn.GetManager().Status()
}
