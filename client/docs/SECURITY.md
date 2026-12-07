# Security

## Audit findings (v2.0.0) and status

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | Critical | sing-box outbounds hard-coded `tls.insecure: true` for VLESS/VMess/Trojan → any network MITM could read/modify traffic | Fixed: verification on; only `allowInsecure=1` links skip it |
| 2 | Critical | `update-core` downloaded and executed a binary from a **renderer-supplied URL**, no integrity check | Fixed: URL allowlist (official GitHub releases), HTTPS only, SHA-256 vs GitHub `digest` |
| 3 | Critical | Installer gave `Users: full control` on `{app}\core` → any local user could replace `sing-box.exe`, which runs elevated (privilege escalation) | Fixed: new NSIS per-machine install; legacy `.iss` cleaned |
| 4 | High | Subscription fetch used `rejectUnauthorized: false` → MITM could inject malicious server configs | Fixed: TLS verified, 10 MB cap, redirect limit, scheme check |
| 5 | High | Clash API on 127.0.0.1 with empty secret → any local process/webpage (DNS rebinding) could read connections or control the core | Fixed: random 48-hex secret per session, Bearer auth in TrafficMonitor |
| 6 | High | `save-state` merged arbitrary renderer objects (ports, unknown keys) into persisted state | Fixed: `sanitizePatch` whitelist + type checks |
| 7 | High | Race: old core's `close` handler fired after a reconnect and disabled the proxy / marked the **new** session disconnected (silent leak) | Fixed: stale-process guard, `stop()` waits for exit |
| 8 | High | Quit cleanup was an un-awaited async `will-quit` → proxy/WebRTC policy could be left behind | Fixed: `before-quit` awaits cleanup |
| 9 | Medium | Renderer not sandboxed, no CSP, no IPC sender validation, navigation to any `file://` allowed | Fixed: `app.enableSandbox()`, strict CSP, `handle()` validator, navigation/webview blocked |
| 10 | Medium | Startup unconditionally disabled the OS proxy (clobbered user's own proxy) | Fixed: marker-based crash recovery |
| 11 | Medium | WebRTC policies written to **HKLM** (machine-wide, requires admin, left "managed by your organization") | Fixed: HKCU only, removed on disconnect/uninstall |
| 12 | Medium | Shell-string `exec` with interpolated values (reg/powershell) | Fixed: `execFile` + argument arrays |
| 13 | Medium | Installer wiped `store.json` on every upgrade (data loss) and claimed Win7 support (Electron ≥23 needs Win10) | Fixed |
| 14 | Medium | Electron 33 (end-of-life, unpatched Chromium) | Upgraded to Electron 45 |
| 15 | Low | Config/store files world-readable; contain UUIDs/passwords | Fixed: 0600 files, 0700 dirs |
| 16 | Low | Unused `openssl.exe` + OpenSSL DLLs shipped | Excluded from package |
| 17 | Low | No single-instance lock (two cores fighting over ports/proxy) | Fixed |
| 18 | Low | `path.basename` on macOS did not strip Windows paths in per-app list | Fixed (`path.win32.basename`) |

## OpenVPN-specific protections
- Imported `.ovpn` files are sanitized: no scripts, plugins, management, logging/file directives; external file references rejected.
- Our safety flags are passed after `--config` so they override the file (`--script-security 1` on Windows).
- Passwords encrypted at rest with OS key storage (`safeStorage`); sent to OpenVPN over a password-protected local management socket; `--auth-nocache`.
- macOS root launch: files copied to a root-only dir and the config hash verified inside the privileged shell (prevents config swap → root code execution).
- The renderer never receives config text or passwords.

## User-facing protections
- **Kill switch** (opt-in): when the core dies unexpectedly, the OS proxy keeps pointing at the dead local port so proxy-aware apps fail closed instead of leaking. Limitation: apps that ignore the system proxy, and TUN mode (routes are removed by the OS), are not covered — a firewall-level kill switch is on the roadmap.
- **Auto-reconnect** (default on): 3 retries with back-off.
- DNS: remote DoH (1.1.1.1) through the tunnel; only the server's own hostname and (if Bypass Iran) Iranian domains use local DNS.
- IPv6 is blocked in sing-box routing to prevent IPv6 leaks; STUN ports forced through the proxy.

## Known remaining risks
- Builds are **unsigned** (no Apple Developer ID / Windows Authenticode certificate): Gatekeeper and SmartScreen will warn. Signing + notarization needed before public release.
- `store.json` is protected by file permissions, not encrypted (consider Electron `safeStorage`).
- Subscriptions over plain `http://` are still allowed (flag `insecureTransport` is returned to the UI).
- Mixed proxy inbound on 127.0.0.1 has no auth (any local process can use the tunnel) — standard for V2Ray clients.
- macOS system proxy uses `networksetup`; on some managed Macs it may require admin approval.

## Verification
`npm run check` asserts: TLS verify default, allowInsecure opt-in, Clash API secret + loopback binding, renderer-patch whitelist, per-app rule per platform.
