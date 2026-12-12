package job

import "github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"

// FilterCheckJob probes the server from the admin's chosen country when auto-check is on.
type FilterCheckJob struct{ svc service.FilterCheckService }

func NewFilterCheckJob() *FilterCheckJob { return &FilterCheckJob{} }

func (j *FilterCheckJob) Run() {
	cfg := j.svc.GetConfig()
	if !cfg.Auto || cfg.Country == "" {
		return
	}
	_, _ = j.svc.Check(cfg.Country, true)
}
