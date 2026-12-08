// Package tproxy sends a tunnel's TCP/UDP traffic into a loopback Xray
// TPROXY inbound, so the panel's routing picks the outbound.
package tproxy

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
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
		{"iptables", "-t", "mangle", "-A", r.Chain, "-d", r.Subnet, "-j", "RETURN"},
		{"iptables", "-t", "mangle", "-A", r.Chain, "-p", "tcp", "-j", "TPROXY", "--on-ip", "127.0.0.1", "--on-port", port, "--tproxy-mark", r.Mark},
		{"iptables", "-t", "mangle", "-A", r.Chain, "-p", "udp", "-j", "TPROXY", "--on-ip", "127.0.0.1", "--on-port", port, "--tproxy-mark", r.Mark},
		{"iptables", "-t", "mangle", "-A", "PREROUTING", "-i", r.Iface, "-j", r.Chain},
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
	_ = run("ip", "rule", "del", "fwmark", r.Mark, "lookup", r.Table)
	_ = run("ip", "route", "del", "local", "0.0.0.0/0", "dev", "lo", "table", r.Table)
}
