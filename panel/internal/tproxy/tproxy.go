// Package tproxy sends a tunnel's TCP/UDP traffic into a loopback Xray
// TPROXY inbound, so the panel's routing picks the outbound.
package tproxy

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Redirect is one tunnel's redirect into Xray.
type Redirect struct {
	Chain  string // mangle chain name
	Iface  string // input interface, e.g. "ixovpn0" or "ppp+"
	Subnet string // tunnel subnet, left alone (CIDR)
	Port   int    // Xray TPROXY port on 127.0.0.1
	Mark   string // fwmark, e.g. "0x1166"
	Table  string // policy routing table
}

// UserRouteBasePort is the first loopback port of the per-outbound tunnel inbounds.
const UserRouteBasePort = 62200

const userRouteMax = 100

// Route is the Xray inbound that sends a tunnel user's traffic to one outbound.
type Route struct {
	Tag  string
	Port int
}

// UserRoutes gives each distinct non-blank outbound tag its own inbound; sorting
// keeps a tag's port stable however the list is ordered.
func UserRoutes(outboundTags []string) map[string]Route {
	tags := slices.Compact(slices.Sorted(slices.Values(outboundTags)))
	tags = slices.DeleteFunc(tags, func(t string) bool { return t == "" })
	if len(tags) > userRouteMax {
		tags = tags[:userRouteMax]
	}
	routes := make(map[string]Route, len(tags))
	for i, t := range tags {
		routes[t] = Route{Tag: "tunnel-out-" + strconv.Itoa(i), Port: UserRouteBasePort + i}
	}
	return routes
}

// Match sends one tunnel session to a user route; set Src (tunnel IP) or Iface.
type Match struct {
	Src   string
	Iface string
	Port  int
}

func (r Redirect) userChain() string { return r.Chain + "_U" }

// SetUsers replaces the per-session redirects; sessions without one keep the default.
func (r Redirect) SetUsers(matches []Match) error {
	errs := []error{run("iptables", "-t", "mangle", "-F", r.userChain())}
	for _, m := range matches {
		sel := []string{"-s", m.Src}
		if m.Iface != "" {
			sel = []string{"-i", m.Iface}
		}
		port := strconv.Itoa(m.Port)
		for _, proto := range []string{"tcp", "udp"} {
			args := append([]string{"-t", "mangle", "-A", r.userChain()}, sel...)
			args = append(args, "-p", proto, "-j", "TPROXY", "--on-ip", "127.0.0.1", "--on-port", port, "--tproxy-mark", r.Mark)
			errs = append(errs, run("iptables", args...))
		}
	}
	return errors.Join(errs...)
}

func run(name string, args ...string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, name, args...).CombinedOutput()
	if err != nil {
		return fmt.Errorf("%s %s: %w: %s", name, strings.Join(args, " "), err, strings.TrimSpace(string(out)))
	}
	return nil
}

// Setup installs the redirect, replacing any left from an earlier run.
func (r Redirect) Setup() error {
	r.Teardown()
	port := strconv.Itoa(r.Port)
	steps := [][]string{
		{"iptables", "-t", "mangle", "-N", r.Chain},
		{"iptables", "-t", "mangle", "-N", r.userChain()},
		{"iptables", "-t", "mangle", "-A", r.Chain, "-d", r.Subnet, "-j", "RETURN"},
		{"iptables", "-t", "mangle", "-A", r.Chain, "-j", r.userChain()},
		{"iptables", "-t", "mangle", "-A", r.Chain, "-p", "tcp", "-j", "TPROXY", "--on-ip", "127.0.0.1", "--on-port", port, "--tproxy-mark", r.Mark},
		{"iptables", "-t", "mangle", "-A", r.Chain, "-p", "udp", "-j", "TPROXY", "--on-ip", "127.0.0.1", "--on-port", port, "--tproxy-mark", r.Mark},
		{"iptables", "-t", "mangle", "-A", "PREROUTING", "-i", r.Iface, "-j", r.Chain},
		// Redirected packets traverse INPUT; accept them ahead of any host DROP or ufw deny.
		{"iptables", "-I", "INPUT", "1", "-i", r.Iface, "-m", "mark", "--mark", r.Mark, "-j", "ACCEPT"},
		{"ip", "rule", "add", "fwmark", r.Mark, "lookup", r.Table},
		{"ip", "route", "add", "local", "0.0.0.0/0", "dev", "lo", "table", r.Table},
	}
	var errs []error
	for _, s := range steps {
		if err := run(s[0], s[1:]...); err != nil {
			errs = append(errs, err)
		}
	}
	// TPROXY delivers to a socket on 127.0.0.1; let packets from the tunnel reach it.
	_ = os.WriteFile("/proc/sys/net/ipv4/conf/all/route_localnet", []byte("1"), 0o644)
	_ = os.WriteFile("/proc/sys/net/ipv4/conf/all/rp_filter", []byte("0"), 0o644)
	if strings.HasSuffix(r.Iface, "+") {
		// Wildcard interfaces (ppp+) appear later and copy the default.
		_ = os.WriteFile("/proc/sys/net/ipv4/conf/default/rp_filter", []byte("0"), 0o644)
	} else {
		_ = os.WriteFile("/proc/sys/net/ipv4/conf/"+r.Iface+"/rp_filter", []byte("0"), 0o644)
	}
	return errors.Join(errs...)
}

// Teardown removes the redirect; missing pieces are ignored.
func (r Redirect) Teardown() {
	_ = run("iptables", "-t", "mangle", "-D", "PREROUTING", "-i", r.Iface, "-j", r.Chain)
	_ = run("iptables", "-t", "mangle", "-F", r.Chain)
	_ = run("iptables", "-t", "mangle", "-X", r.Chain)
	_ = run("iptables", "-t", "mangle", "-F", r.userChain())
	_ = run("iptables", "-t", "mangle", "-X", r.userChain())
	_ = run("iptables", "-D", "INPUT", "-i", r.Iface, "-m", "mark", "--mark", r.Mark, "-j", "ACCEPT")
	_ = run("ip", "rule", "del", "fwmark", r.Mark, "lookup", r.Table)
	_ = run("ip", "route", "del", "local", "0.0.0.0/0", "dev", "lo", "table", r.Table)
}
