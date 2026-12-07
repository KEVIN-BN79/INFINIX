# Roadmap — features worth adding (ExpressVPN / NordVPN parity)

Ordered by value ÷ effort. Each item names where it goes.

## P0 — next
1. **Smart Location / fastest server** — real latency through the proxy (sing-box `urltest` outbound or Clash API `GET /proxies/{name}/delay`), not raw TCP ping; one "Smart" entry on the dashboard. `coreManager.buildConfig`, `pingService.js`.
2. **Auto-failover** — wrap selected servers in a sing-box `urltest`/`selector` group so a dead server switches automatically.
3. **Firewall-level kill switch** — Windows: WFP / `netsh advfirewall` block-all except core + server IP; macOS: `pf` anchor. Covers apps that ignore the system proxy and TUN drops.
4. **Code signing + notarization + auto-update** (`electron-updater` with signed releases). Removes SmartScreen/Gatekeeper warnings.
5. **Public IP / leak check card** after connect (country, IP, DNS resolver) — the "You're protected" moment users trust.

## P1
6. **Countries & flags**: GeoIP the server IP (local `geoip.db`), group server list by country with flags, favorites ★ and recents.
7. **Launch at login + connect on launch**; **auto-connect on untrusted Wi-Fi**.
8. **Threat Protection / ad & tracker blocking** via rule-sets (`geosite-category-ads-all`) — toggle.
9. **Custom split tunneling by domain/IP** (rule editor) in addition to per-app.
10. **Subscription auto-refresh** (interval) with traffic/expiry display and expiry notifications.
11. **More protocols**: Hysteria2, TUIC v5, WireGuard, AnyTLS, ShadowTLS (sing-box supports them; parser + builder work).
12. **Anti-censorship options**: TLS fragment, mux, ECH where supported.
13. **System notifications** for connect/drop/reconnect + global hotkey to toggle.

## P2
14. Built-in speed test; per-app traffic usage.
15. Encrypted settings (`safeStorage`) + optional app lock (PIN / Touch ID).
16. macOS privileged helper for TUN (no `sudo` launch), menu-bar mini window.
17. Builds: macOS Intel/universal, Windows arm64/x86.
18. Log export with credential redaction; opt-in crash reports.
19. Onboarding (first-run: import from clipboard/QR, pick mode) and empty states.
