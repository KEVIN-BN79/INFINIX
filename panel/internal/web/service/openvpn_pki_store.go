package service

import (
	"encoding/json"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/openvpn"
)

const openvpnPkiKey = "openvpnPki"

// The OpenVPN CA lives in the database too, so backups and migrations carry it.
func init() {
	s := &SettingService{}
	openvpn.PKILoad = func() map[string]string {
		raw, err := s.getString(openvpnPkiKey)
		out := map[string]string{}
		if err != nil || raw == "" {
			return out
		}
		_ = json.Unmarshal([]byte(raw), &out)
		return out
	}
	openvpn.PKISave = func(files map[string]string) {
		if raw, err := json.Marshal(files); err == nil {
			_ = s.setString(openvpnPkiKey, string(raw))
		}
	}
}
