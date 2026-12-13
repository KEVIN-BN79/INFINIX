package service

import (
	"sync"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
)

// Moving to a new server: the old panel warns customers and closes sales, the
// database file carries everything over, the new panel tells each customer
// their service is back (with the remaining days) and opens sales again.

const (
	migrationMaxCustomers = 20000
	migrationPace         = 40 * time.Millisecond // stays under Telegram's ~30 messages a second
	// MigrationMoving / MigrationRestored are the two notices a customer can get.
	MigrationMoving   = "moving"
	MigrationRestored = "restored"
	MigrationReopened = "reopened"
)

// MigrationCustomer is one person to notify. DaysLeft is -1 for an unlimited plan.
type MigrationCustomer struct {
	TgID     int64
	Email    string
	OrderID  int
	Active   bool
	DaysLeft int
}

// MigrationStatus is the progress of the running (or last) broadcast.
type MigrationStatus struct {
	Running   bool   `json:"running"`
	Kind      string `json:"kind"`
	Total     int    `json:"total"`
	Sent      int    `json:"sent"`
	StartedAt int64  `json:"startedAt"`
	Frozen    bool   `json:"frozen"`
}

var migrationState struct {
	sync.Mutex
	st   MigrationStatus
	send func(kind string, c MigrationCustomer, note string)
}

// SetMigrationSender sets how a notice reaches a customer; the Telegram bot plugs in here.
func SetMigrationSender(fn func(kind string, c MigrationCustomer, note string)) {
	migrationState.Lock()
	migrationState.send = fn
	migrationState.Unlock()
}

type MigrationService struct{}

func (s *MigrationService) Status() MigrationStatus {
	migrationState.Lock()
	defer migrationState.Unlock()
	st := migrationState.st
	st.Frozen = IsFrozen()
	return st
}

// Customers returns everyone a notice of this kind goes to.
func (s *MigrationService) Customers(kind string) ([]MigrationCustomer, error) {
	db := database.GetDB()
	var clients []model.ClientRecord
	if err := db.Where("tg_id > 0").Find(&clients).Error; err != nil {
		return nil, err
	}
	var orders []model.ShopOrder
	if err := db.Order("id").Find(&orders).Error; err != nil {
		return nil, err
	}
	orderOf := map[string]model.ShopOrder{} // client email -> its approved order
	byID := map[int64]*MigrationCustomer{}
	var ids []int64
	touch := func(id int64) *MigrationCustomer {
		c, ok := byID[id]
		if !ok && len(ids) < migrationMaxCustomers {
			c = &MigrationCustomer{TgID: id}
			byID[id] = c
			ids = append(ids, id)
		}
		return c
	}
	for _, o := range orders {
		if o.TgUserID <= 0 {
			continue
		}
		if o.Status == "approved" {
			orderOf[o.ClientEmail] = o
		}
		if kind == MigrationMoving || o.Status == "approved" {
			touch(o.TgUserID)
		}
	}
	now := time.Now()
	for _, cl := range clients {
		c := touch(cl.TgID)
		if c == nil || !cl.Enable || (cl.ExpiryTime > 0 && cl.ExpiryTime <= now.UnixMilli()) {
			continue
		}
		days := -1
		if cl.ExpiryTime > 0 {
			days = int((time.UnixMilli(cl.ExpiryTime).Sub(now) + 24*time.Hour - 1) / (24 * time.Hour))
		}
		// Keep the plan that lasts longest.
		if c.Active && c.DaysLeft != -1 && (days != -1 && days <= c.DaysLeft) {
			continue
		}
		c.Active, c.DaysLeft, c.Email = true, days, cl.Email
		c.OrderID = orderOf[cl.Email].Id
	}
	if kind == MigrationMoving {
		var threads []model.SupportThread
		if err := db.Select("tg_user_id").Find(&threads).Error; err == nil {
			for _, th := range threads {
				if th.TgUserID > 0 {
					touch(th.TgUserID)
				}
			}
		}
	}
	out := make([]MigrationCustomer, 0, len(ids))
	for _, id := range ids {
		out = append(out, *byID[id])
	}
	return out, nil
}

// Announce closes sales and tells every customer the servers are being changed.
func (s *MigrationService) Announce(note string) (int, error) {
	if err := (&ShopService{}).SetEnabled(false); err != nil {
		return 0, err
	}
	return s.broadcast(MigrationMoving, note)
}

// Restore opens sales and tells each customer their service is back.
func (s *MigrationService) Restore() (int, error) {
	if err := (&FilterCheckService{}).Unfreeze(); err != nil {
		return 0, err
	}
	if err := (&ShopService{}).setEnabled(true, false); err != nil {
		return 0, err
	}
	return s.broadcast(MigrationRestored, "")
}

func (s *MigrationService) broadcast(kind, note string) (int, error) {
	list, err := s.Customers(kind)
	if err != nil {
		return 0, err
	}
	migrationState.Lock()
	send := migrationState.send
	if migrationState.st.Running {
		migrationState.Unlock()
		return 0, ErrMigrationBusy
	}
	migrationState.st = MigrationStatus{Running: true, Kind: kind, Total: len(list), StartedAt: time.Now().UnixMilli()}
	migrationState.Unlock()
	go func() {
		for _, c := range list {
			if send != nil {
				send(kind, c, note)
			}
			migrationState.Lock()
			migrationState.st.Sent++
			migrationState.Unlock()
			time.Sleep(migrationPace)
		}
		migrationState.Lock()
		migrationState.st.Running = false
		migrationState.Unlock()
	}()
	return len(list), nil
}
