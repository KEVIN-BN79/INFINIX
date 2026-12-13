package service

import (
	"encoding/json"
	"slices"
	"strings"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
)

const tunnelPageMax = 100

// TunnelPage is one page of an OpenVPN or L2TP server's clients.
type TunnelPage struct {
	Items []ClientWithAttachments `json:"items"`
	Total int                     `json:"total"`
}

// ListTunnelPage returns one page of the clients allowed on a tunnel server ("openvpn" or
// "l2tp"), so the users page never loads every client at once.
func (s *ClientService) ListTunnelPage(kind string, page, pageSize int, search string) (*TunnelPage, error) {
	key := "openvpnClients"
	if kind == "l2tp" {
		key = "l2tpClients"
	}
	raw, err := (&SettingService{}).getString(key)
	if err != nil {
		return nil, err
	}
	var emails []string
	if strings.TrimSpace(raw) != "" {
		_ = json.Unmarshal([]byte(raw), &emails)
	}
	if needle := strings.ToLower(strings.TrimSpace(search)); needle != "" {
		emails = slices.DeleteFunc(emails, func(e string) bool { return !strings.Contains(strings.ToLower(e), needle) })
	}
	slices.Sort(emails)
	if pageSize <= 0 || pageSize > tunnelPageMax {
		pageSize = 20
	}
	if page <= 0 {
		page = 1
	}
	out := &TunnelPage{Items: []ClientWithAttachments{}, Total: len(emails)}
	from := (page - 1) * pageSize
	if from >= len(emails) {
		return out, nil
	}
	emails = emails[from:min(from+pageSize, len(emails))]
	var rows []model.ClientRecord
	if err := database.GetDB().Where("email IN ?", emails).Order("email ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	out.Items, err = s.withAttachments(rows)
	return out, err
}
