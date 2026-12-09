package sub

import (
	"maps"
	"slices"
	"strings"
)

// DirectCountries are the countries of the panel's languages whose domestic
// sites a subscription can send around the proxy, on the user's own internet.
var DirectCountries = []string{"ir", "eg", "es", "id", "jp", "br", "ru", "sk", "tr", "ua", "vn", "cn", "tw"}

// parseDirectCountries keeps the known codes of a comma-separated setting.
func parseDirectCountries(raw string) []string {
	var out []string
	for _, c := range strings.Split(raw, ",") {
		c = strings.ToLower(strings.TrimSpace(c))
		if slices.Contains(DirectCountries, c) && !slices.Contains(out, c) {
			out = append(out, c)
		}
	}
	return out
}

// directGeosite is the country's site list in the geosite.dat clients ship.
func directGeosite(cc string) string {
	switch cc {
	case "ir":
		return "category-ir"
	case "cn":
		return "cn"
	}
	return ""
}

// xrayDirectRules send each country's domains and IPs to the direct outbound;
// AsIs routing never resolves a domain for them, so no DNS query leaks.
func xrayDirectRules(countries []string) []any {
	if len(countries) == 0 {
		return nil
	}
	var domains, ips []any
	for _, cc := range countries {
		if g := directGeosite(cc); g != "" {
			domains = append(domains, "geosite:"+g)
		}
		domains = append(domains, "domain:"+cc)
		ips = append(ips, "geoip:"+cc)
	}
	return []any{
		map[string]any{"type": "field", "outboundTag": "direct", "domain": domains},
		map[string]any{"type": "field", "outboundTag": "direct", "ip": ips},
	}
}

// withDirectRules returns template with the rules ahead of its own, leaving the
// shared template untouched.
func withDirectRules(template map[string]any, countries []string) map[string]any {
	rules := xrayDirectRules(countries)
	if rules == nil {
		return template
	}
	out := maps.Clone(template)
	routing := map[string]any{}
	if r, ok := template["routing"].(map[string]any); ok {
		routing = maps.Clone(r)
	}
	old, _ := routing["rules"].([]any)
	routing["rules"] = append(rules, old...)
	out["routing"] = routing
	return out
}

// clashDirectRules are the Clash rules for the countries; legacy Clash has no GEOSITE.
func clashDirectRules(countries []string, legacy bool) []any {
	var rules []any
	for _, cc := range countries {
		if g := directGeosite(cc); g != "" && !legacy {
			rules = append(rules, "GEOSITE,"+g+",DIRECT")
		}
		rules = append(rules, "DOMAIN-SUFFIX,"+cc+",DIRECT", "GEOIP,"+strings.ToUpper(cc)+",DIRECT,no-resolve")
	}
	return rules
}

// SetDirectCountries puts the direct rules in the base template; bakedTemplate
// adds them again after a routing profile replaces the routing subtree.
func (s *SubJsonService) SetDirectCountries(countries []string) {
	s.directCountries = countries
	s.configJson = withDirectRules(s.configJson, countries)
}
