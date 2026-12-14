package controller

import (
	"net/http"
	"testing"
)

// A sales admin's whole API: nothing outside plans, orders and inbound names, and no payment writes.
func TestSalesAPIAllowlist(t *testing.T) {
	allowed := map[[2]string]bool{
		{"/shop/plans", http.MethodGet}:          true,
		{"/shop/plans/save", http.MethodPost}:    true,
		{"/shop/plans/:id/del", http.MethodPost}: true,
		{"/shop/orders", http.MethodGet}:         true,
		{"/shop/config", http.MethodGet}:         true,
		{"/shop/me", http.MethodGet}:             true,
		{"/inbounds/options", http.MethodGet}:    true,
	}
	for key, want := range allowed {
		if got := salesAPIAllowed(key[0], key[1]); got != want {
			t.Errorf("%s %s = %v", key[1], key[0], got)
		}
	}
	for _, denied := range [][2]string{
		{"/shop/config", http.MethodPost},
		{"/shop/plans", http.MethodPost},
		{"/shop/orders/clear", http.MethodPost},
		{"/salesAdmins", http.MethodGet},
		{"/salesAdmins/add", http.MethodPost},
		{"/setting/all", http.MethodPost},
		{"/server/status", http.MethodGet},
		{"/inbounds/list", http.MethodGet},
		{"/clients/list", http.MethodGet},
		{"", http.MethodGet},
	} {
		if salesAPIAllowed(denied[0], denied[1]) {
			t.Errorf("sales admin may %s %s", denied[1], denied[0])
		}
	}
}
