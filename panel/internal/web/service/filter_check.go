package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/logger"
)

// The filter check asks check-host.net, whose probe nodes sit in many countries, to open a
// TCP connection to this server from the country the admin names. If none gets through,
// the server is blocked there and should be replaced.

const (
	filterConfigKey  = "filterCheckConfig"
	filterStateKey   = "filterCheckState"
	filterMaxNodes   = 3
	filterMaxPorts   = 3
	filterMaxBody    = 1 << 20
	filterPollRounds = 8
)

// filterAPI is a variable so tests can point it at a local server.
var filterAPI = "https://check-host.net"

var ErrMigrationBusy = errors.New("a broadcast is already running")

type FilterConfig struct {
	Country string `json:"country"` // two-letter code, empty = off
	Auto    bool   `json:"auto"`    // check every 30 minutes and alert on a block
}

type FilterTarget struct {
	Port  int `json:"port"`
	Up    int `json:"up"`
	Total int `json:"total"`
}

type FilterResult struct {
	Country   string         `json:"country"`
	IP        string         `json:"ip"`
	CheckedAt int64          `json:"checkedAt"`
	Blocked   bool           `json:"blocked"`
	Targets   []FilterTarget `json:"targets"`
}

var filterHooks struct {
	sync.RWMutex
	announcers map[string]func(FilterResult)
}

// RegisterFilterAnnouncer adds (or replaces, by name) a listener told when a server turns out blocked.
func RegisterFilterAnnouncer(name string, fn func(FilterResult)) {
	filterHooks.Lock()
	defer filterHooks.Unlock()
	if filterHooks.announcers == nil {
		filterHooks.announcers = map[string]func(FilterResult){}
	}
	filterHooks.announcers[name] = fn
}

type FilterCheckService struct {
	settingService SettingService
	serverService  ServerService
}

var filterPollEvery = 3 * time.Second

var filterHTTP = &http.Client{Timeout: 12 * time.Second}

func filterGet(path string, out any) error {
	req, err := http.NewRequestWithContext(context.Background(), http.MethodGet, filterAPI+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	resp, err := filterHTTP.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("check service answered %d", resp.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, filterMaxBody)).Decode(out)
}

type filterNodes map[string]struct {
	Location []string `json:"location"`
}

func filterNodeList() (filterNodes, error) {
	var out struct {
		Nodes filterNodes `json:"nodes"`
	}
	err := filterGet("/nodes/hosts", &out)
	return out.Nodes, err
}

// Countries lists the country codes the check service can probe from.
func (s *FilterCheckService) Countries() ([]string, error) {
	nodes, err := filterNodeList()
	if err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	var out []string
	for _, n := range nodes {
		if len(n.Location) > 0 && !seen[n.Location[0]] {
			seen[n.Location[0]] = true
			out = append(out, n.Location[0])
		}
	}
	sort.Strings(out)
	return out, nil
}

func (s *FilterCheckService) GetConfig() FilterConfig {
	var c FilterConfig
	raw, _ := s.settingService.getString(filterConfigKey)
	_ = json.Unmarshal([]byte(raw), &c)
	return c
}

func (s *FilterCheckService) SetConfig(c FilterConfig) error {
	c.Country = strings.ToLower(strings.TrimSpace(c.Country))
	if len(c.Country) != 2 {
		c.Country, c.Auto = "", false
	}
	raw, _ := json.Marshal(c)
	return s.settingService.setString(filterConfigKey, string(raw))
}

func (s *FilterCheckService) State() FilterResult {
	var r FilterResult
	raw, _ := s.settingService.getString(filterStateKey)
	_ = json.Unmarshal([]byte(raw), &r)
	return r
}

// ports are the panel's port plus the first TCP inbounds: the ports a customer's phone dials.
func (s *FilterCheckService) ports() []int {
	var out []int
	if p, err := s.settingService.GetPort(); err == nil && p > 0 {
		out = append(out, p)
	}
	var inbounds []model.Inbound
	database.GetDB().Where("enable = ?", true).Order("id").Find(&inbounds)
	for _, ib := range inbounds {
		switch string(ib.Protocol) {
		case "vless", "vmess", "trojan", "shadowsocks":
			if ib.Port > 0 && !slices.Contains(out, ib.Port) && len(out) < filterMaxPorts {
				out = append(out, ib.Port)
			}
		}
	}
	return out
}

// Check probes the server from country cc. record stores the result and, when the server
// just turned blocked, tells every announcer.
func (s *FilterCheckService) Check(cc string, record bool) (FilterResult, error) {
	cc = strings.ToLower(strings.TrimSpace(cc))
	res := FilterResult{Country: cc}
	if len(cc) != 2 {
		return res, errors.New("invalid country")
	}
	res.IP = s.serverService.PublicIPv4()
	if res.IP == "" {
		return res, errors.New("public IP unknown")
	}
	nodes, err := filterNodeList()
	if err != nil {
		return res, err
	}
	var names []string
	for name, n := range nodes {
		if len(n.Location) > 0 && n.Location[0] == cc {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	if len(names) == 0 {
		return res, errors.New("no probe in that country")
	}
	if len(names) > filterMaxNodes {
		names = names[:filterMaxNodes]
	}
	ports := s.ports()
	res.Targets = make([]FilterTarget, len(ports))
	var wg sync.WaitGroup
	for i, port := range ports {
		wg.Add(1)
		go func() {
			defer wg.Done()
			res.Targets[i] = probePort(res.IP, port, names)
		}()
	}
	wg.Wait()
	answered, up := 0, 0
	for _, t := range res.Targets {
		answered += t.Total
		up += t.Up
	}
	if answered == 0 {
		return res, errors.New("the probes gave no answer")
	}
	res.Blocked = up == 0
	res.CheckedAt = time.Now().UnixMilli()
	if record {
		prev := s.State()
		raw, _ := json.Marshal(res)
		_ = s.settingService.setString(filterStateKey, string(raw))
		if res.Blocked {
			if err := s.Freeze(); err != nil {
				logger.Warning("filter check: freeze failed:", err)
			}
		} else if IsFrozen() {
			if err := s.Unfreeze(); err != nil {
				logger.Warning("filter check: unfreeze failed:", err)
			}
		}
		if res.Blocked && (!prev.Blocked || prev.Country != cc) {
			filterHooks.RLock()
			for _, fn := range filterHooks.announcers {
				go fn(res)
			}
			filterHooks.RUnlock()
		}
	}
	return res, nil
}

func probePort(ip string, port int, nodes []string) FilterTarget {
	t := FilterTarget{Port: port}
	q := url.Values{"host": {ip + ":" + strconv.Itoa(port)}, "node": nodes}
	var start struct {
		RequestID string `json:"request_id"`
	}
	if err := filterGet("/check-tcp?"+q.Encode(), &start); err != nil || start.RequestID == "" {
		return t
	}
	for range filterPollRounds {
		time.Sleep(filterPollEvery)
		var raw map[string]json.RawMessage
		if err := filterGet("/check-result/"+url.PathEscape(start.RequestID), &raw); err != nil {
			continue
		}
		pending := false
		t.Up, t.Total = 0, 0
		for _, v := range raw {
			if string(v) == "null" {
				pending = true
				continue
			}
			var rows []map[string]any
			if json.Unmarshal(v, &rows) != nil || len(rows) == 0 {
				continue
			}
			t.Total++
			if _, bad := rows[0]["error"]; !bad {
				t.Up++
			}
		}
		if !pending {
			break
		}
	}
	return t
}
