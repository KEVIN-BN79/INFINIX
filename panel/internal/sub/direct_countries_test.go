package sub

import (
	"encoding/base64"
	"slices"
	"strings"
	"testing"
)

// Domestic sites of the chosen countries must leave on the user's own internet,
// ahead of every other rule, without leaking into a service that did not opt in.
func TestDirectCountriesJSONRules(t *testing.T) {
	if got := parseDirectCountries(" IR,xx,cn,ir"); !slices.Equal(got, []string{"ir", "cn"}) {
		t.Fatalf("parseDirectCountries = %v", got)
	}
	plain := NewSubJsonService("", "", "", "", nil)
	direct := NewSubJsonService("", "", "", "", nil)
	direct.SetDirectCountries([]string{"ir"})

	rules := direct.bakedTemplate()["routing"].(map[string]any)["rules"].([]any)
	domain := rules[0].(map[string]any)
	ip := rules[1].(map[string]any)
	if domain["outboundTag"] != "direct" || !slices.Equal(domain["domain"].([]any), []any{"geosite:category-ir", "domain:ir"}) {
		t.Fatalf("first rule = %v", domain)
	}
	if ip["outboundTag"] != "direct" || !slices.Equal(ip["ip"].([]any), []any{"geoip:ir"}) {
		t.Fatalf("second rule = %v", ip)
	}
	tpl := direct.bakedTemplate()
	if tpl["routing"].(map[string]any)["domainStrategy"] != "IPIfNonMatch" {
		t.Fatal("geoip rules need IPIfNonMatch")
	}
	srv := tpl["dns"].(map[string]any)["servers"].([]any)[0].(map[string]any)
	if srv["address"] != "localhost" {
		t.Fatalf("first dns server = %v", srv)
	}
	plainRules := plain.bakedTemplate()["routing"].(map[string]any)["rules"].([]any)
	if len(plainRules) != len(rules)-2 {
		t.Fatalf("a service without countries got %d rules, want %d", len(plainRules), len(rules)-2)
	}
}

func TestDirectCountriesClashRules(t *testing.T) {
	for _, tc := range []struct {
		legacy bool
		want   []any
	}{
		{false, []any{"GEOSITE,category-ir,DIRECT", "DOMAIN-SUFFIX,ir,DIRECT", "GEOIP,IR,DIRECT", "MATCH,PROXY"}},
		{true, []any{"DOMAIN-SUFFIX,ir,DIRECT", "GEOIP,IR,DIRECT", "MATCH,PROXY"}},
	} {
		config := newClashConfig([]map[string]any{{"name": "a"}}, true)
		mergeClashRules(config, clashDirectRules([]string{"ir"}, tc.legacy))
		if got := config["rules"].([]any); !slices.Equal(got, tc.want) {
			t.Errorf("legacy=%v rules = %v, want %v", tc.legacy, got, tc.want)
		}
	}
}

func TestHappDirectRoutingCarriesTheCountries(t *testing.T) {
	if happDirectRouting(nil) != "" {
		t.Fatal("no country must give no routing")
	}
	got := happDirectRouting([]string{"ir"})
	raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(got, "happ://routing/onadd/"))
	if err != nil || !strings.Contains(string(raw), `"geoip:ir"`) || !strings.Contains(string(raw), `"geosite:category-ir"`) {
		t.Fatalf("routing = %q (%v)", raw, err)
	}
}
