package geodata

import (
	"net/netip"
	"strings"
)

type countryKey struct {
	file fileKey
	addr netip.Addr
}

// Country returns the upper-case ISO code of the two-letter category holding
// addr, or "" when none does; named sets such as "private" are not countries.
func (s *Store) Country(name string, addr netip.Addr) (string, error) {
	info, err := s.resolve(name)
	if err != nil {
		return "", err
	}
	idx, err := s.index(name)
	if err != nil {
		return "", err
	}
	if idx.kind != KindIP {
		return "", ErrUnrecognized
	}
	addr = addr.Unmap()
	key := countryKey{fileKey{name: name, size: info.Size(), modTime: info.ModTime().UnixNano()}, addr}
	s.mu.Lock()
	code, ok := s.countries[key]
	s.mu.Unlock()
	if ok {
		return code, nil
	}

	var spans []byteSpan
	for code, codeSpans := range idx.spans {
		if isCountryCode(code) {
			spans = append(spans, codeSpans...)
		}
	}
	s.scan.Lock()
	records, err := readSpans(s.dir, name, spans)
	s.scan.Unlock()
	if err != nil {
		return "", err
	}
	code, err = countryOf(records, addr)
	if err != nil {
		return "", err
	}
	s.mu.Lock()
	if s.countries == nil || len(s.countries) >= maxCachedCountries {
		s.countries = map[countryKey]string{}
	}
	s.countries[key] = code
	s.mu.Unlock()
	return code, nil
}

const maxCachedCountries = 1024

func countryOf(records [][]byte, addr netip.Addr) (string, error) {
	for _, entry := range records {
		found := false
		code, err := walkEntry(entry, func(payload []byte) error {
			prefix, ok, err := cidrPrefix(payload)
			if ok && !found && prefix.Contains(addr) {
				found = true
			}
			return err
		})
		if err != nil {
			return "", err
		}
		if found {
			return strings.ToUpper(code), nil
		}
	}
	return "", nil
}

func isCountryCode(code string) bool {
	return len(code) == 2 && code[0] >= 'a' && code[0] <= 'z' && code[1] >= 'a' && code[1] <= 'z'
}
