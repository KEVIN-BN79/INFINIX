#!/bin/sh
# Called by OpenVPN (as root) with "up" or "down" as first argument.
# Applies DNS servers pushed by the server (dhcp-option DNS) for all domains while connected.
KEY="State:/Network/Service/InfinixVPN-OpenVPN/DNS"
case "$1" in
  up)
    dns=""
    i=1
    while :; do
      eval opt=\${foreign_option_$i}
      [ -z "$opt" ] && break
      case "$opt" in
        "dhcp-option DNS "*) dns="$dns ${opt#dhcp-option DNS }" ;;
      esac
      i=$((i + 1))
    done
    [ -z "$dns" ] && exit 0
    /usr/sbin/scutil <<SCUTIL
d.init
d.add ServerAddresses * $dns
d.add SupplementalMatchDomains * ""
set $KEY
SCUTIL
    /usr/bin/dscacheutil -flushcache 2>/dev/null
    /usr/bin/killall -HUP mDNSResponder 2>/dev/null
    ;;
  down)
    /usr/sbin/scutil <<SCUTIL
remove $KEY
SCUTIL
    /usr/bin/dscacheutil -flushcache 2>/dev/null
    /usr/bin/killall -HUP mDNSResponder 2>/dev/null
    ;;
esac
exit 0
