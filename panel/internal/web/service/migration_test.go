package service

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
)

func TestMigrationNoticesAndShopSwitch(t *testing.T) {
	setupBulkDB(t)
	db := database.GetDB()
	soon := time.Now().Add(5 * 24 * time.Hour).UnixMilli()
	db.Create(&model.ClientRecord{Email: "tg1-1", Enable: true, TgID: 1, ExpiryTime: soon})
	db.Create(&model.ClientRecord{Email: "tg2-2", Enable: true, TgID: 2, ExpiryTime: time.Now().Add(-time.Hour).UnixMilli()})
	db.Create(&model.ShopOrder{TgUserID: 1, Status: "approved", ClientEmail: "tg1-1"})
	db.Create(&model.ShopOrder{TgUserID: 2, Status: "approved", ClientEmail: "tg2-2"})
	db.Create(&model.ShopOrder{TgUserID: 3, Status: "pending"})

	svc := &MigrationService{}
	list, err := svc.Customers(MigrationRestored)
	if err != nil || len(list) != 2 {
		t.Fatalf("restored list = %+v, %v (pending buyers must not be told)", list, err)
	}
	for _, c := range list {
		switch c.TgID {
		case 1:
			if !c.Active || c.DaysLeft < 4 || c.DaysLeft > 5 || c.OrderID == 0 {
				t.Fatalf("active customer = %+v", c)
			}
		case 2:
			if c.Active {
				t.Fatalf("expired client counted as active: %+v", c)
			}
		}
	}
	if all, _ := svc.Customers(MigrationMoving); len(all) != 3 {
		t.Fatalf("moving list = %d, want 3", len(all))
	}

	var mu sync.Mutex
	got := map[string]int{}
	SetMigrationSender(func(kind string, c MigrationCustomer, note string) {
		mu.Lock()
		got[kind]++
		mu.Unlock()
	})
	defer SetMigrationSender(nil)
	if _, err := svc.Announce("x"); err != nil {
		t.Fatal(err)
	}
	if cfg, _ := (&ShopService{}).GetConfig(); cfg.Enabled {
		t.Fatal("announce must close sales")
	}
	waitIdle(t)
	if _, err := svc.Restore(); err != nil {
		t.Fatal(err)
	}
	if cfg, _ := (&ShopService{}).GetConfig(); !cfg.Enabled {
		t.Fatal("restore must open sales")
	}
	waitIdle(t)
	mu.Lock()
	defer mu.Unlock()
	if got[MigrationMoving] != 3 || got[MigrationRestored] != 2 {
		t.Fatalf("sent = %v", got)
	}
}

func waitIdle(t *testing.T) {
	t.Helper()
	for range 200 {
		if !(&MigrationService{}).Status().Running {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("broadcast did not finish")
}

func TestFilterCheckReadsProbeAnswers(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/nodes/hosts":
			_ = json.NewEncoder(w).Encode(map[string]any{"nodes": map[string]any{
				"ir1.node": map[string]any{"location": []string{"ir", "Iran", "Tehran"}},
				"de1.node": map[string]any{"location": []string{"de", "Germany", "Berlin"}},
			}})
		case "/check-tcp":
			_, _ = w.Write([]byte(`{"ok":1,"request_id":"r1"}`))
		case "/check-result/r1":
			_, _ = w.Write([]byte(`{"ir1.node":[{"error":"Connection timed out"}]}`))
		}
	}))
	defer ts.Close()
	oldAPI, oldPoll := filterAPI, filterPollEvery
	filterAPI, filterPollEvery = ts.URL, time.Millisecond
	defer func() { filterAPI, filterPollEvery = oldAPI, oldPoll }()
	setupBulkDB(t)

	nodes, err := filterNodeList()
	if err != nil || len(nodes) != 2 {
		t.Fatalf("nodes = %v, %v", nodes, err)
	}
	tgt := probePort("1.2.3.4", 443, []string{"ir1.node"})
	if tgt.Total != 1 || tgt.Up != 0 {
		t.Fatalf("a timed-out probe must count as down: %+v", tgt)
	}
	if _, err := (&FilterCheckService{}).Check("zz", false); err == nil {
		t.Fatal("unknown country must fail")
	}
}
