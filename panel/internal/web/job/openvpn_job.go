package job

import (
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/openvpn"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"
)

// OpenVPNJob keeps the OpenVPN server and its allowed clients in step with the settings.
type OpenVPNJob struct {
	openvpnService service.OpenVPNService
}

func NewOpenVPNJob() *OpenVPNJob {
	j := new(OpenVPNJob)
	openvpn.GetManager().OnDevice = j.openvpnService.RememberDevice
	return j
}

func (j *OpenVPNJob) Run() {
	desired, err := j.openvpnService.Desired()
	if err != nil {
		logger.Warning("openvpn job: read settings failed:", err)
		return
	}
	openvpn.GetManager().Reconcile(desired)
}
