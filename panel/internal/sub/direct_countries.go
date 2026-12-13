package sub

import (
	"encoding/base64"
	"encoding/json"
	"maps"
	"regexp"
	"slices"
	"strings"
)

// DirectCountries are the countries of the panel's languages whose domestic
// sites a subscription can send around the proxy, on the user's own internet.
var DirectCountries = []string{"ir", "eg", "es", "id", "jp", "br", "ru", "sk", "tr", "ua", "vn", "cn", "tw"}

// directJSONUserAgent matches the apps whose versions import an array of full Xray
// configs: v2rayNG 1.8.29+, v2rayN 6.40+ and Streisand. The Infinix app reports
// v2rayN/6.23, reads links only and has its own bypass switch.
var directJSONUserAgent = regexp.MustCompile(`(?i)^(v2rayng/(1\.(8\.(29|[3-9]\d)|9\.|\d{2,}\.)|[2-9]\.|\d{2,}\.)|v2rayn/(6\.[4-9]\d|[7-9]\.|\d{2,}\.)|streisand)`)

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

// xrayDirectRules send each country's domains and IPs to the direct outbound.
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

// directDNSDomains are resolved by the user's own resolver, so a domestic site gets
// a domestic IP that the geoip rule can match.
func directDNSDomains(countries []string) []any {
	var out []any
	for _, cc := range countries {
		if g := directGeosite(cc); g != "" {
			out = append(out, "geosite:"+g)
		}
		out = append(out, "domain:"+cc)
	}
	return out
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
	// AsIs never resolves a domain, so geoip rules would never match a site such as
	// digikala.com; IPIfNonMatch resolves only after the domain rules found no match.
	if ds, _ := routing["domainStrategy"].(string); ds == "" || ds == "AsIs" {
		routing["domainStrategy"] = "IPIfNonMatch"
	}
	out["routing"] = routing
	if dns, ok := template["dns"].(map[string]any); ok {
		dns = maps.Clone(dns)
		servers, _ := dns["servers"].([]any)
		local := map[string]any{"address": "localhost", "domains": directDNSDomains(countries), "skipFallback": true}
		dns["servers"] = append([]any{local}, servers...)
		out["dns"] = dns
	}
	return out
}

// clashDirectRules are the Clash rules for the countries; legacy Clash has no GEOSITE.
func clashDirectRules(countries []string, legacy bool) []any {
	var rules []any
	for _, cc := range countries {
		if g := directGeosite(cc); g != "" && !legacy {
			rules = append(rules, "GEOSITE,"+g+",DIRECT")
		}
		rules = append(rules, "DOMAIN-SUFFIX,"+cc+",DIRECT", "GEOIP,"+strings.ToUpper(cc)+",DIRECT")
	}
	return rules
}

// SetDirectCountries puts the direct rules in the base template; bakedTemplate
// adds them again after a routing profile replaces the routing subtree.
func (s *SubJsonService) SetDirectCountries(countries []string) {
	s.directCountries = countries
	s.configJson = withDirectRules(s.configJson, countries)
}

// happDirectRouting is the Happ/INCY routing deeplink that sends the countries' sites
// and IPs direct; blank when no country is chosen.
func happDirectRouting(countries []string) string {
	if len(countries) == 0 {
		return ""
	}
	var sites, ips []string
	for _, cc := range countries {
		if g := directGeosite(cc); g != "" {
			sites = append(sites, "geosite:"+g)
		}
		sites = append(sites, "domain:"+cc)
		ips = append(ips, "geoip:"+cc)
	}
	raw, err := json.Marshal(map[string]any{
		"Name": "Direct", "GlobalProxy": "true", "DomainStrategy": "IPIfNonMatch",
		"DirectSites": sites, "DirectIp": ips, "ProxySites": []string{}, "ProxyIp": []string{},
		"BlockSites": []string{}, "BlockIp": []string{},
	})
	if err != nil {
		return ""
	}
	return "happ://routing/onadd/" + base64.StdEncoding.EncodeToString(raw)
}
