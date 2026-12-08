package l2tp

import (
	"fmt"
	"path/filepath"
	"slices"
	"strings"
)

const (
	localIP     = "10.67.0.1"
	poolRange   = "10.67.0.10-10.67.15.254"
	subnetCIDR  = "10.67.0.0/16"
	chapBegin   = "# BEGIN infinix l2tp (managed by the panel)"
	chapEnd     = "# END infinix l2tp"
	connName    = "infinix-l2tp"
	sessionsRel = "sessions"
)

// strongswanConf points charon at the distro plugins and a private vici socket.
func strongswanConf(dir string) string {
	return fmt.Sprintf(`charon {
  load_modular = yes
  install_routes = no
  filelog {
    stderr {
      default = 1
      ike = 1
    }
  }
  plugins {
    include /etc/strongswan.d/charon/*.conf
    include /etc/strongswan/strongswan.d/charon/*.conf
    vici {
      socket = unix://%s
    }
  }
}
`, filepath.Join(dir, "charon.vici"))
}

// swanctlConf is an IKEv1 PSK transport-mode policy for L2TP, with the
// legacy proposals phones, Windows and routers still offer.
func swanctlConf(port int, psk string) string {
	return fmt.Sprintf(`connections {
  %s {
    version = 1
    unique = never
    rekey_time = 0
    dpd_delay = 30s
    proposals = aes256-sha256-modp2048,aes128-sha256-modp2048,aes256-sha1-modp2048,aes128-sha1-modp2048,aes256-sha1-modp1024,aes128-sha1-modp1024,3des-sha1-modp1024,default
    local {
      auth = psk
    }
    remote {
      auth = psk
    }
    children {
      l2tp {
        mode = transport
        local_ts = dynamic[udp/%d]
        remote_ts = dynamic[udp]
        esp_proposals = aes256-sha256,aes128-sha256,aes256-sha1,aes128-sha1,3des-sha1,default
        rekey_time = 0
        dpd_action = clear
      }
    }
  }
}
secrets {
  ike-infinix {
    secret = "%s"
  }
}
`, connName, port, psk)
}

func xl2tpdConf(dir string, port int) string {
	return fmt.Sprintf(`[global]
port = %d
access control = no

[lns default]
ip range = %s
local ip = %s
require chap = yes
refuse pap = yes
require authentication = yes
name = infinix
pppoptfile = %s
length bit = yes
`, port, poolRange, localIP, filepath.Join(dir, "options.xl2tpd"))
}

func pppOptions(dir string) string {
	return fmt.Sprintf(`require-mschap-v2
refuse-pap
ms-dns 1.1.1.1
ms-dns 8.8.8.8
noccp
nodefaultroute
mtu 1400
mru 1400
lcp-echo-interval 20
lcp-echo-failure 4
ip-up-script %s
ip-down-script %s
`, filepath.Join(dir, "ip-up"), filepath.Join(dir, "ip-down"))
}

// ipUpScript records a session as "pid<TAB>ifname<TAB>peer" for the panel to meter.
func ipUpScript(dir string) string {
	return fmt.Sprintf(`#!/bin/sh
d='%s'
p="${PPPD_PID:-$PPID}"
mkdir -p "$d"
printf '%%s\t%%s\t%%s\n' "$p" "$1" "$PEERNAME" > "$d/.up.$p" && mv -f "$d/.up.$p" "$d/up.$p"
`, filepath.Join(dir, sessionsRel))
}

// ipDownScript leaves the session's final byte counters for the panel.
func ipDownScript(dir string) string {
	return fmt.Sprintf(`#!/bin/sh
d='%s'
p="${PPPD_PID:-$PPID}"
printf '%%s\t%%s\t%%s\n' "$p" "${BYTES_RCVD:-0}" "${BYTES_SENT:-0}" > "$d/.end.$p" && mv -f "$d/.end.$p" "$d/end.$p"
rm -f "$d/up.$p"
`, filepath.Join(dir, sessionsRel))
}

func chapQuote(s string) string {
	return `"` + strings.NewReplacer(`\`, `\`, `"`, `\"`).Replace(s) + `"`
}

// chapSecrets replaces the panel's block in an existing chap-secrets file,
// keeping every line other services put there.
func chapSecrets(existing string, users map[string]User) string {
	var kept []string
	inBlock := false
	for _, line := range strings.Split(strings.TrimRight(existing, "\n"), "\n") {
		switch {
		case line == chapBegin:
			inBlock = true
		case line == chapEnd:
			inBlock = false
		case !inBlock && (line != "" || len(kept) > 0):
			kept = append(kept, line)
		}
	}
	names := make([]string, 0, len(users))
	for name := range users {
		names = append(names, name)
	}
	slices.Sort(names)
	var b strings.Builder
	for _, l := range kept {
		b.WriteString(l + "\n")
	}
	b.WriteString(chapBegin + "\n")
	for _, name := range names {
		fmt.Fprintf(&b, "%s infinix %s *\n", chapQuote(name), chapQuote(users[name].Password))
	}
	b.WriteString(chapEnd + "\n")
	return b.String()
}
