package service

import (
	"errors"
	"strings"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/openvpn"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/xray"
)

// OpenVPNService maps the OpenVPN settings and clients onto the server.
type OpenVPNService struct {
	settingService SettingService
}

// ErrOpenVPNUnavailable means OpenVPN is off or the client may not use it.
var ErrOpenVPNUnavailable = errors.New("openvpn is not available for this subscription")

// activeEmails returns the allowed emails whose client is enabled, not
// expired and not out of traffic, lower-cased.
func (s *OpenVPNService) activeEmails(allowed []string) (map[string]model.ClientRecord, error) {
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
	d := openvpn.Desired{Enable: o.Enable, Port: o.Port, Proto: o.Proto}
	if !o.Enable {
		return d, nil
	}
	active, err := s.activeEmails(o.Clients)
	if err != nil {
		return d, err
	}
	for email := range active {
		d.CNs = append(d.CNs, openvpn.CommonName(email))
	}
	return d, nil
}

// emailForSub returns the first OpenVPN-enabled active client email of a subscription.
func (s *OpenVPNService) emailForSub(o OpenVPNSettings, subID string) (string, error) {
	if !o.Enable || !openvpn.Supported() || subID == "" {
		return "", ErrOpenVPNUnavailable
	}
	active, err := s.activeEmails(o.Clients)
	if err != nil {
		return "", err
	}
	for _, r := range active {
		if r.SubID == subID {
			return r.Email, nil
		}
	}
	return "", ErrOpenVPNUnavailable
}

// AvailableForSub reports whether the subscription can download an OpenVPN profile.
func (s *OpenVPNService) AvailableForSub(subID string) bool {
	o, err := s.settingService.GetOpenVPNSettings()
	if err != nil {
		return false
	}
	_, err = s.emailForSub(o, subID)
	return err == nil
}

// ProfileForSub builds the .ovpn file of a subscription. requestHost is used
// as the server address unless the openvpnHost setting overrides it.
func (s *OpenVPNService) ProfileForSub(subID, requestHost string) (string, string, error) {
	o, err := s.settingService.GetOpenVPNSettings()
	if err != nil {
		return "", "", err
	}
	email, err := s.emailForSub(o, subID)
	if err != nil {
		return "", "", err
	}
	host := strings.TrimSpace(o.Host)
	if host == "" {
		host = requestHost
	}
	if host == "" {
		return "", "", errors.New("openvpn: no server address; set it in the OpenVPN settings")
	}
	profile, err := openvpn.ClientProfile(host, o.Port, o.Proto, email)
	return profile, email, err
}
