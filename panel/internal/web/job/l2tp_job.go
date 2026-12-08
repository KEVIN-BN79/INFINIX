package job

import (
	"strings"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/l2tp"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/xray"
)

// L2TPJob keeps the L2TP server and its logins in step with the settings and
// meters the pppd sessions into the client traffic.
type L2TPJob struct {
	l2tpService    service.L2TPService
	inboundService service.InboundService
}

func NewL2TPJob() *L2TPJob { return new(L2TPJob) }

func (j *L2TPJob) Run() {
	// Traffic first: a client it pushes over quota is disabled, then kicked by Reconcile.
	deltas, online := l2tp.GetManager().CollectTraffic()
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
			logger.Warning("l2tp job: add traffic failed:", err)
		}
	}
	if len(online) > 0 {
		j.inboundService.RefreshLocalOnlineClients(online, []string{l2tp.InboundTag})
	}
	desired, err := j.l2tpService.Desired()
	if err != nil {
		logger.Warning("l2tp job: read settings failed:", err)
		return
	}
	l2tp.GetManager().Reconcile(desired)
}
