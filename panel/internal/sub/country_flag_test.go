package sub

import (
	"net/netip"
	"os"
	"path/filepath"
	"testing"

	xraygeodata "github.com/xtls/xray-core/common/geodata"
	"google.golang.org/protobuf/proto"
)

func writeCountryDB(t *testing.T) {
	t.Helper()
	dir := t.TempDir()
	prefix := netip.MustParsePrefix("5.1.0.0/16")
	data, err := proto.Marshal(&xraygeodata.GeoIPList{Entry: []*xraygeodata.GeoIP{{
		Code: "DE",
		Cidr: []*xraygeodata.CIDR{{Ip: prefix.Addr().AsSlice(), Prefix: uint32(prefix.Bits())}},
	}}})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "geoip.dat"), data, 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("XRAY_LOCATION_ASSET", dir)
}

func TestRemarkCarriesCountryFlag(t *testing.T) {
	writeCountryDB(t)
	tests := []struct {
		name    string
		flags   bool
		country string
		listen  string
		want    string
	}{
		{"manual country wins", true, "us", "5.1.2.3", "🇺🇸 DE-Relay-john@example.com"},
		{"auto from the server address", true, "", "5.1.2.3", "🇩🇪 DE-Relay-john@example.com"},
		{"unknown address has no flag", true, "", "9.9.9.9", "DE-Relay-john@example.com"},
		{"setting off", false, "us", "5.1.2.3", "DE-Relay-john@example.com"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			s, inbound, client := hostRemarkService("")
			s.countryFlags = tc.flags
			inbound.Country, inbound.Listen = tc.country, tc.listen
			if got := s.genRemark(inbound, client.Email, "Relay", ""); got != tc.want {
				t.Errorf("genRemark = %q, want %q", got, tc.want)
			}
		})
	}
}

// A host remark is expanded once by renderHostRemark and then emitted verbatim,
// so it must not gain a second flag on the way out.
func TestHostRemarkGetsOneFlag(t *testing.T) {
	s, inbound, client := hostRemarkService("")
	s.countryFlags = true
	inbound.Country = "DE"
	ep := map[string]any{"isHost": true, "remark": "CDN"}
	s.renderHostRemark(inbound, client, ep, "")
	if got := s.endpointRemark(inbound, client.Email, ep, ""); got != "🇩🇪 DE-CDN-john@example.com" {
		t.Errorf("endpointRemark = %q", got)
	}
}

func TestRemarkAlreadyFlaggedByAdminIsLeftAlone(t *testing.T) {
	s, inbound, client := hostRemarkService("")
	s.countryFlags = true
	inbound.Country, inbound.Remark = "DE", "🇩🇪 Berlin"
	if got := s.genRemark(inbound, client.Email, "", ""); got != "🇩🇪 Berlin-john@example.com" {
		t.Errorf("genRemark = %q", got)
	}
}
