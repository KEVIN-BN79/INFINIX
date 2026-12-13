package sub

import (
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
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

// Choosing a country is enough on its own: with the JSON and Clash formats off, as on
// a fresh panel, the normal link must still carry the routing to apps that can run it.
func TestDirectCountriesReachTheNormalLink(t *testing.T) {
	seedSubDB(t)
	seedSubInbound(t, "s1", "vl", 4492, 1, `{"network":"tcp","security":"none"}`)
	gin.SetMode(gin.TestMode)
	const raw, jsonRule, clashRule = "vless://", `"geoip:ir"`, "GEOIP,IR,DIRECT"

	for _, tc := range []struct{ userAgent, countries, want string }{
		{"v2rayNG/1.10.5", "ir", jsonRule},
		{"v2rayNG/1.8.29", "ir", jsonRule},
		{"v2rayN/7.12.5", "ir", jsonRule},
		{"Streisand/1.6", "ir", jsonRule},
		{"mihomo/1.19.0", "ir", clashRule},
		{"v2rayNG/1.10.5", "", raw},
		{"mihomo/1.19.0", "", raw},
		{"v2rayNG/1.8.5", "ir", raw},
		{"v2rayN/6.23 InfinixClient", "ir", raw},
		{"Happ/3.1.0", "ir", raw},
	} {
		t.Run(tc.userAgent+" "+tc.countries, func(t *testing.T) {
			router := gin.New()
			NewSUBController(router.Group("/"), WithSUBEncryption(false), WithSUBDirectCountries(tc.countries))
			req := httptest.NewRequest(http.MethodGet, "http://sub.example.com/sub/s1", nil)
			req.Header.Set("User-Agent", tc.userAgent)
			resp := httptest.NewRecorder()
			router.ServeHTTP(resp, req)
			if body := resp.Body.String(); resp.Code != http.StatusOK || !strings.Contains(body, tc.want) {
				t.Fatalf("status=%d, want %q in body=%s", resp.Code, tc.want, body)
			}
		})
	}
}

// A managed Happ client must not get the direct countries together with the header
// that turns routing off.
func TestHappDirectCountriesKeepRoutingOn(t *testing.T) {
	for countries, want := range map[string]string{"ir": "true", "": "0"} {
		a := &SUBController{directCountries: parseDirectCountries(countries), happConfig: HappConfig{AutoDetect: true}}
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodGet, "/sub/s1", nil)
		c.Request.Header.Set("User-Agent", "Happ/3.1.0")
		a.ApplyCommonHeaders(c, "", "12", "", "", "", "", false, "", false)
		if got := c.Writer.Header().Get("Routing-Enable"); got != want {
			t.Errorf("countries=%q Routing-Enable = %q, want %q", countries, got, want)
		}
	}
}
