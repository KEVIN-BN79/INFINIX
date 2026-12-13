package service

import (
	"encoding/json"
	"sync/atomic"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/xray"
)

// While the server is blocked in the chosen country, customers cannot use what they paid for.
// Freeze stops the clock: nobody is disabled for time or traffic, and Unfreeze gives back the
// days and bytes that passed meanwhile, so the service is whole again after the move.

const freezeKey = "filterFreeze"

type freezeSnapshot struct {
	At      int64            `json:"at"`      // ms the freeze began
	Used    map[string]int64 `json:"used"`    // email -> up+down at that moment
	Expires []string         `json:"expires"` // emails that had an expiry date
}

// frozen: 0 unknown, 1 yes, 2 no.
var frozen atomic.Int32

// IsFrozen reports whether expiry and quota enforcement is paused.
func IsFrozen() bool {
	switch frozen.Load() {
	case 1:
		return true
	case 2:
		return false
	}
	raw, _ := (&SettingService{}).getString(freezeKey)
	if raw != "" {
		frozen.Store(1)
		return true
	}
	frozen.Store(2)
	return false
}

func loadFreeze() (freezeSnapshot, bool) {
	var snap freezeSnapshot
	raw, err := (&SettingService{}).getString(freezeKey)
	if err != nil || raw == "" || json.Unmarshal([]byte(raw), &snap) != nil {
		return snap, false
	}
	return snap, true
}

// Freeze records every active client's usage and stops enforcement. It does nothing if already frozen.
func (s *FilterCheckService) Freeze() error {
	if IsFrozen() {
		return nil
	}
	db := database.GetDB()
	snap := freezeSnapshot{At: time.Now().UnixMilli(), Used: map[string]int64{}}
	var records []model.ClientRecord
	if err := db.Where("enable = ?", true).Find(&records).Error; err != nil {
		return err
	}
	for _, r := range records {
		if r.ExpiryTime > snap.At {
			snap.Expires = append(snap.Expires, r.Email)
		}
	}
	var traffics []xray.ClientTraffic
	if err := db.Where("enable = ?", true).Find(&traffics).Error; err != nil {
		return err
	}
	for _, t := range traffics {
		snap.Used[t.Email] = t.Up + t.Down
	}
	raw, err := json.Marshal(snap)
	if err != nil {
		return err
	}
	if err := (&SettingService{}).setString(freezeKey, string(raw)); err != nil {
		return err
	}
	frozen.Store(1)
	logger.Info("filter check: server blocked, client time and traffic frozen for", len(records), "clients")
	return nil
}

// Unfreeze adds the frozen days (rounded up to a whole day, in the customer's favour) to
// every client that had an expiry, and the bytes used meanwhile to every client that had
// a quota, then resumes enforcement.
func (s *FilterCheckService) Unfreeze() error {
	snap, ok := loadFreeze()
	if !ok {
		frozen.Store(2)
		return nil
	}
	days := int((time.Now().UnixMilli() - snap.At + 24*3600*1000 - 1) / (24 * 3600 * 1000))
	clients, inbounds := &ClientService{}, &InboundService{}
	if days > 0 && len(snap.Expires) > 0 {
		if _, _, err := clients.BulkAdjust(inbounds, snap.Expires, days, 0, "", nil, ""); err != nil {
			return err
		}
	}
	db := database.GetDB()
	// A client with no inbound (OpenVPN/L2TP only) has no settings JSON for BulkAdjust to
	// edit, so its two rows are shifted here.
	var attached []int
	db.Model(&model.ClientInbound{}).Distinct().Pluck("client_id", &attached)
	var tunnelOnly []model.ClientRecord
	q := db.Where("email IN ?", snap.Expires)
	if len(attached) > 0 {
		q = q.Where("id NOT IN ?", attached)
	}
	if days > 0 && len(snap.Expires) > 0 && q.Find(&tunnelOnly).Error == nil {
		shift := int64(days) * 24 * 3600 * 1000
		for _, r := range tunnelOnly {
			db.Model(&model.ClientRecord{}).Where("id = ?", r.Id).Update("expiry_time", r.ExpiryTime+shift)
			db.Model(&xray.ClientTraffic{}).Where("email = ?", r.Email).Update("expiry_time", r.ExpiryTime+shift)
		}
	}
	var traffics []xray.ClientTraffic
	if err := db.Find(&traffics).Error; err != nil {
		return err
	}
	// BulkAdjust rewrites each inbound's settings once per call, so clients are grouped by
	// the bytes they used, rounded up to 64 MiB in their favour: a handful of calls, not one each.
	const bucket = 64 << 20
	groups := map[int64][]string{}
	oldTotal := map[string]int64{}
	extraOf := map[string]int64{}
	for _, t := range traffics {
		before, had := snap.Used[t.Email]
		if !had || t.Total <= 0 {
			continue
		}
		if extra := t.Up + t.Down - before; extra > 0 {
			extra = (extra + bucket - 1) / bucket * bucket
			groups[extra] = append(groups[extra], t.Email)
			oldTotal[t.Email], extraOf[t.Email] = t.Total, extra
		}
	}
	for extra, emails := range groups {
		if _, _, err := clients.BulkAdjust(inbounds, emails, 0, extra, "", nil, ""); err != nil {
			logger.Warning("unfreeze: traffic of", len(emails), "clients:", err)
		}
	}
	// A client with no inbound is skipped by BulkAdjust: shift its two rows here. The guard on
	// the old total keeps a client BulkAdjust already raised from counting twice.
	for email, old := range oldTotal {
		db.Model(&xray.ClientTraffic{}).Where("email = ? AND total = ?", email, old).Update("total", old+extraOf[email])
		db.Model(&model.ClientRecord{}).Where("email = ? AND total_gb = ?", email, old).Update("total_gb", old+extraOf[email])
	}
	if err := (&SettingService{}).setString(freezeKey, ""); err != nil {
		return err
	}
	frozen.Store(2)
	logger.Info("filter check: clients unfrozen, added", days, "days")
	return nil
}
