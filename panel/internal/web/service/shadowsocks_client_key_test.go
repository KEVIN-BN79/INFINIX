package service

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"testing"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
)

// A method switch between SS-2022 ciphers of different key sizes must regenerate
// client PSKs whose length no longer matches; otherwise xray rejects the user.
func TestNormalizeShadowsocksClientKeys_RegeneratesOnMethodResize(t *testing.T) {
	// 32-byte (aes-256-sized) client key under an aes-128 (16-byte) method.
	oversized := base64.StdEncoding.EncodeToString(make([]byte, 32))
	settings := `{"method":"2022-blake3-aes-128-gcm","password":"` +
		base64.StdEncoding.EncodeToString(make([]byte, 16)) +
		`","clients":[{"email":"a","password":"` + oversized + `"}]}`

	out, changed := normalizeShadowsocksClientKeys(settings)
	if !changed {
		t.Fatalf("expected mismatched client key to be regenerated")
	}

	var m map[string]any
	if err := json.Unmarshal([]byte(out), &m); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	clients := m["clients"].([]any)
	pw := clients[0].(map[string]any)["password"].(string)
	if pw == oversized {
		t.Fatalf("client key was not regenerated")
	}
	if decoded, err := base64.StdEncoding.DecodeString(pw); err != nil || len(decoded) != 16 {
		t.Fatalf("regenerated key must be 16 bytes for aes-128, got len=%d err=%v", len(decoded), err)
	}
}

// A correctly-sized key (and non-2022 / legacy settings) must pass through untouched.
func TestNormalizeShadowsocksClientKeys_NoChangeWhenValid(t *testing.T) {
	valid := base64.StdEncoding.EncodeToString(make([]byte, 32))
	settings := `{"method":"2022-blake3-aes-256-gcm","clients":[{"email":"a","password":"` + valid + `"}]}`
	if out, changed := normalizeShadowsocksClientKeys(settings); changed || out != settings {
		t.Fatalf("valid aes-256 key must be left unchanged")
	}

	legacy := `{"method":"aes-256-gcm","clients":[{"email":"a","password":"anything"}]}`
	if out, changed := normalizeShadowsocksClientKeys(legacy); changed || out != legacy {
		t.Fatalf("legacy (non-2022) SS settings must be left unchanged")
	}
}

// The inbounds share one stored password. A Trojan inbound listed first used to mint a
// value Shadowsocks 2022 refuses, and the core then did not start at all.
func TestSharedPasswordFitsShadowsocks2022(t *testing.T) {
	const method = "2022-blake3-aes-128-gcm"
	setup := func(t *testing.T) (*ClientService, *InboundService, []int) {
		setupBulkDB(t)
		trojan := mkInbound(t, 23101, model.Trojan, `{"clients":[]}`)
		ss := mkInbound(t, 23102, model.Shadowsocks, `{"method":"`+method+`","password":"`+
			base64.StdEncoding.EncodeToString(make([]byte, 16))+`","clients":[]}`)
		return &ClientService{}, &InboundService{}, []int{trojan.Id, ss.Id}
	}
	check := func(t *testing.T, inboundSvc *InboundService, ids []int, email string) {
		t.Helper()
		stored := lookupClientRecord(t, email).Password
		if !validShadowsocksClientKey(method, stored) {
			t.Fatalf("stored password %q is not a valid %s key", stored, method)
		}
		for _, id := range ids {
			inbound, err := inboundSvc.GetInbound(id)
			if err != nil {
				t.Fatal(err)
			}
			clients, err := inboundSvc.GetClients(inbound)
			if err != nil || len(clients) != 1 || clients[0].Password != stored {
				t.Fatalf("inbound %d holds %+v (%v), want the stored password", id, clients, err)
			}
		}
	}
	t.Run("create", func(t *testing.T) {
		svc, inboundSvc, ids := setup(t)
		if _, err := svc.Create(inboundSvc, &ClientCreatePayload{Client: model.Client{Email: "new@x", Enable: true}, InboundIds: ids}); err != nil {
			t.Fatal(err)
		}
		check(t, inboundSvc, ids, "new@x")
	})
	for _, bulk := range []bool{false, true} {
		t.Run(fmt.Sprintf("attach bulk=%t", bulk), func(t *testing.T) {
			svc, inboundSvc, ids := setup(t)
			vless := mkInbound(t, 23103, model.VLESS, `{"clients":[]}`)
			if _, err := svc.Create(inboundSvc, &ClientCreatePayload{Client: model.Client{Email: "old@x", Enable: true}, InboundIds: []int{vless.Id}}); err != nil {
				t.Fatal(err)
			}
			rec := lookupClientRecord(t, "old@x")
			var err error
			if bulk {
				_, _, err = svc.bulkAttachRecords(inboundSvc, []*model.ClientRecord{&rec}, ids, &BulkAttachResult{})
			} else {
				_, err = svc.Attach(inboundSvc, rec.Id, ids)
			}
			if err != nil {
				t.Fatal(err)
			}
			check(t, inboundSvc, ids, "old@x")
		})
	}
}

func TestGetXrayConfigLeavesOutUnusableShadowsocks2022Key(t *testing.T) {
	setupBulkDB(t)
	key := base64.StdEncoding.EncodeToString(make([]byte, 16))
	in := mkInbound(t, 23104, model.Shadowsocks, `{"method":"2022-blake3-aes-128-gcm","password":"`+key+`","clients":[]}`)
	if err := (&ClientService{}).SyncInbound(nil, in.Id, []model.Client{
		{Email: "good@x", Password: key, Enable: true},
		{Email: "bad@x", Password: "ac0971931d6d4f18ae7261eda761cbf0", Enable: true},
	}); err != nil {
		t.Fatal(err)
	}
	value, _ := emittedClients(t, in.Tag)
	list, _ := value.([]any)
	if len(list) != 1 || list[0].(map[string]any)["email"] != "good@x" {
		t.Fatalf("emitted clients = %v, want only good@x", list)
	}
}
