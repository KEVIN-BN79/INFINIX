package sub

import (
	"encoding/json"
	"fmt"
	"strings"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"
)

func init() { service.TunnelInboundOutbound = TunnelOutbound }

// TunnelOutbound is the Xray outbound that carries an OpenVPN/L2TP user into one
// of its inbounds as that client, so the inbound's own routing and stats apply.
func TunnelOutbound(inboundID int, email, tag string) (map[string]any, error) {
	var rec model.ClientRecord
	if err := database.GetDB().Where("LOWER(email) = ?", strings.ToLower(email)).First(&rec).Error; err != nil {
		return nil, fmt.Errorf("client %s: %w", email, err)
	}
	subReq := NewSubService("").ForRequest("127.0.0.1")
	inbounds, err := subReq.getInboundsBySubId(rec.SubID)
	if err != nil {
		return nil, err
	}
	for _, inbound := range inbounds {
		if inbound.Id != inboundID {
			continue
		}
		for _, client := range subReq.matchingWireguardDeviceClients(inbound, rec.SubID) {
			if strings.EqualFold(client.Email, email) {
				return tunnelOutboundFor(subReq, inbound, client, tag)
			}
		}
	}
	return nil, fmt.Errorf("client %s is not on inbound %d", email, inboundID)
}

func tunnelOutboundFor(subReq *SubService, inbound *model.Inbound, client model.Client, tag string) (map[string]any, error) {
	target := *inbound
	if stream := unmarshalStreamSettings(target.StreamSettings); stream != nil {
		delete(stream, "externalProxy")
		raw, _ := json.Marshal(stream)
		target.StreamSettings = string(raw)
	}
	if target.NodeID == nil {
		target.ShareAddrStrategy, target.ShareAddr = "custom", localDialAddress(target.Listen)
	}
	js := NewSubJsonService("", "", "", "", subReq)
	for _, config := range js.getConfig(subReq, &target, client, "127.0.0.1") {
		if outbound := extractProxyOutbound(config); outbound != nil {
			outbound["tag"] = tag
			return outbound, nil
		}
	}
	return nil, fmt.Errorf("inbound %d (%s) has no Xray outbound form", inbound.Id, inbound.Protocol)
}

// localDialAddress reaches an inbound on this server: its own bind address, or
// loopback when it listens on every interface.
func localDialAddress(listen string) string {
	if listen == "" || listen[0] == '@' || listen[0] == '/' || !isRoutableHost(listen) {
		return "127.0.0.1"
	}
	return listen
}
