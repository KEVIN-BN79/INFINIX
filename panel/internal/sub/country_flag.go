package sub

import (
	"strings"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/web/service"
)

// withCountryFlag prefixes remark with the flag of the inbound's country: the
// admin's pick, else the geoip country of the address the link advertises.
func (s *SubService) withCountryFlag(inbound *model.Inbound, remark string) string {
	if !s.countryFlags || inbound == nil {
		return remark
	}
	code, ok := s.countryByInbound[inbound.Id]
	if !ok || inbound.Id == 0 {
		code = inbound.Country
		if code == "" {
			code = service.CountryCode(s.resolveInboundAddress(inbound))
		}
		if s.countryByInbound == nil {
			s.countryByInbound = map[int]string{}
		}
		s.countryByInbound[inbound.Id] = code
	}
	flag := countryFlag(code)
	if flag == "" || strings.HasPrefix(remark, flag) {
		return remark
	}
	return flag + " " + remark
}

// countryFlag turns an ISO 3166 alpha-2 code into its regional-indicator emoji.
func countryFlag(code string) string {
	code = strings.ToUpper(code)
	if len(code) != 2 || code[0] < 'A' || code[0] > 'Z' || code[1] < 'A' || code[1] > 'Z' {
		return ""
	}
	return string([]rune{rune(code[0]) - 'A' + 0x1F1E6, rune(code[1]) - 'A' + 0x1F1E6})
}
