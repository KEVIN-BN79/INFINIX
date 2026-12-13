package service

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/xray"
)

// A blocked server stops the clock: expiry is given back, in whole days, after the move.
func TestFreezeGivesBackTheFrozenDays(t *testing.T) {
	setupBulkDB(t)
	frozen.Store(0)
	t.Cleanup(func() { frozen.Store(0) })
	db := database.GetDB()
	exp := time.Now().Add(10 * 24 * time.Hour).UnixMilli()
	db.Create(&model.ClientRecord{Email: "frz1", Enable: true, TgID: 1, ExpiryTime: exp})
	db.Create(&xray.ClientTraffic{Email: "frz1", Enable: true, ExpiryTime: exp})

	f := &FilterCheckService{}
	if err := f.Freeze(); err != nil || !IsFrozen() {
		t.Fatalf("freeze: err=%v frozen=%v", err, IsFrozen())
	}
	// Pretend the server stayed blocked for three days.
	snap, _ := loadFreeze()
	snap.At -= 3*24*3600*1000 - 3600*1000
	raw, _ := marshalString(snap)
	_ = (&SettingService{}).setString(freezeKey, raw)

	if err := f.Unfreeze(); err != nil || IsFrozen() {
		t.Fatalf("unfreeze: err=%v frozen=%v", err, IsFrozen())
	}
	var rec model.ClientRecord
	db.Where("email = ?", "frz1").First(&rec)
	if got := (rec.ExpiryTime - exp) / (24 * 3600 * 1000); got != 3 {
		t.Fatalf("expiry moved by %d days, want 3", got)
	}
}

func marshalString(v any) (string, error) {
	b, err := json.Marshal(v)
	return string(b), err
}
