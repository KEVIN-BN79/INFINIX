package job

import (
	"strings"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/openvpn"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/xray"
)

// OpenVPNJob keeps the OpenVPN server and its allowed clients in step with the settings.
type OpenVPNJob struct {
	openvpnService service.OpenVPNService
	inboundService service.InboundService
}

func NewOpenVPNJob() *OpenVPNJob {
	j := new(OpenVPNJob)
	openvpn.GetManager().OnDevice = j.openvpnService.RememberDevice
	return j
}

func (j *OpenVPNJob) Run() {
	// Traffic first: a client it pushes over quota is disabled, then kicked by Reconcile.
	deltas, online := openvpn.GetManager().CollectTraffic()
	if len(deltas) > 0 {
		traffics := make([]*xray.ClientTraffic, 0, len(deltas))
		metered := (&service.OpenVPNService{}).XrayMetered()
		for _, d := range deltas {
			if metered[strings.ToLower(d.Email)] {
				continue
			}
			traffics = append(traffics, &xray.ClientTraffic{Email: d.Email, Up: d.Up, Down: d.Down})
		}
		if _, _, err := j.inboundService.AddTraffic(nil, traffics); err != nil {
			logger.Warning("openvpn job: add traffic failed:", err)
		}
	}
	if len(online) > 0 {
		j.inboundService.RefreshLocalOnlineClients(online, []string{openvpn.InboundTag})
	}
	desired, err := j.openvpnService.Desired()
	if err != nil {
		logger.Warning("openvpn job: read settings failed:", err)
		return
	}
	openvpn.GetManager().Reconcile(desired)
}
