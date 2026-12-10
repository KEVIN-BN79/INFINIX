# AGENT.md — INFINIX Client (Windows · macOS · Android)

Full project documentation for the **INFINIX Client** apps (this `client/` folder), written for coding agents
(Claude, Codex, Cursor, …) and developers who continue this project. The panel (`../panel/`) is a separate
project and is not covered here.

> **خلاصه فارسی:** این فایل مستند کامل کلاینت‌های INFINIX است: نسخه دسکتاپ (Electron — ویندوز ۱۰/۱۱ x64 و x86،
> و macOS arm64) و نسخه اندروید (Kotlin + `VpnService` با همان رابط کاربری `src/renderer/`). موتورها: sing-box
> (و Xray)، OpenVPN، WireGuard و SSH Direct. پروتکل‌ها: VLESS (+REALITY/Vision)، VMess، Trojan، Shadowsocks،
> Hysteria2، TUIC. حالت‌ها: پروکسی سیستم، پروکسی برای برنامه‌های خاص، TUN. رابط کاربری به ۶ زبان (en, fa, ru,
> ar, zh, tr؛ فارسی و عربی راست‌به‌چپ). قبل از هر تغییر بخش «قوانین» را بخوانید و قبل از پایان کار
> `npm run check` را اجرا کنید. به‌روزرسانی‌ها هرگز نباید کانفیگ‌های کاربر را پاک کنند.

---

## 1. What this is

| | Desktop | Android |
|---|---|---|
| Stack | Electron 45 (x64), Electron 43.x (Windows x86 edition), Node 20+ | Kotlin, `VpnService`, hardened WebView |
| Platforms | Windows 10/11 x64 + x86 (one installer), macOS arm64 | Android 11–16 (API 30–36) |
| UI | `src/renderer/` | the same renderer, synced into `android/app/src/main/assets/renderer/` |
| V2Ray engine | sing-box 1.13.x (default) or Xray 26.x | Xray-core (`libv2ray.aar`) + `hev-socks5-tunnel`; sing-box `libsingbox.so` built from source |
| Other engines | OpenVPN 2.6, WireGuard (official WireGuard for Windows), SSH Direct (pure-Node SSH-2 client) | OpenVPN 2.6 (`libovpnexec.so`), WireGuard, SSH tunnel |
| Modes | system proxy, per-app proxy, TUN | full-device VPN, per-app split tunnelling |
| Version | 1.0.0 (`package.json`) | 1.0.0, `versionCode` 40005, `applicationId` `com.infinix.client` |

Protocols: **VLESS** (+REALITY / XTLS Vision, ML-KEM), **VMess**, **Trojan**, **Shadowsocks**, **Hysteria2**, **TUIC**,
plus imported **OpenVPN** (`.ovpn`), **WireGuard** (`.conf`, links, QR) and **SSH** accounts (password and
keyboard-interactive, optional UDPGW).

Inputs: share links, subscription URLs (with traffic/expiry info), QR codes, config files, clipboard.

UI languages: `en`, `fa`, `ru`, `ar`, `zh`, `tr` (`fa` and `ar` are RTL).

---

## 2. Repository map (`client/`)

| Path | What |
|---|---|
| `src/main.js` | Main process: window, tray, IPC handlers (all registered through `handle()` = sender validation), quit cleanup |
| `src/preload.js` | `window.api` bridge (sandboxed, `contextIsolation`) |
| `src/Services/coreManager.js` | Builds the sing-box config, spawns/stops the core, auto-reconnect + kill switch (`handleExit`). TUN for Xray-only configs = sing-box TUN front-end → Xray SOCKS (`buildTunFrontendConfig`) |
| `src/Services/xrayConfigBuilder.js` | Xray config builder |
| `src/Services/v2rayParser.js` | Share-link / subscription parser |
| `src/Services/openvpnManager.js` | OpenVPN engine: config sanitizer, encrypted credentials, management-interface control (Windows elevated / macOS `osascript`) |
| `src/Services/wireguardManager.js` | WireGuard via official `wireguard.exe` + WireGuardNT (`/installtunnelservice`), status from `wg.exe show … dump` |
| `src/Services/tunnelProfiles.js` | SSH Direct + WireGuard profiles: parsing (links, QR text, `.conf`), secret storage, server objects for CoreManager |
| `src/Services/sshClient.js` | Minimal SSH-2 client in pure Node (curve25519/ECDH/DH kex, ed25519/ecdsa/rsa host keys, aes-ctr, hmac-sha2), password + keyboard-interactive |
| `src/Services/sshTunnel.js` | Loopback SOCKS5 server whose CONNECTs become SSH `direct-tcpip` channels (like `ssh -D`) |
| `src/Services/udpgwBridge.js` | UDP over SSH through badvpn-udpgw (sing-box has no udpgw client) |
| `src/Services/storage.js` | `store.json` load/save (Windows: encrypted with `safeStorage`/DPAPI; atomic write + `.bak` recovery) + `sanitizePatch` (renderer input whitelist) |
| `src/Services/systemProxy.js` | OS proxy on/off (Windows registry, macOS `networksetup`) + crash-recovery marker |
| `src/Services/processHelper.js` | Running-app list for per-app mode (Windows PowerShell, macOS `ps`) |
| `src/Services/processTraffic.js` | macOS per-app traffic via `nettop` (for engines that cannot attribute traffic) |
| `src/Services/trafficMonitor.js` | Speed/traffic from the Clash API (Bearer secret) / Xray stats |
| `src/Services/usageStore.js` | Daily data usage + connected time, 90 days, `data/usage.json` (0600) |
| `src/Services/pingService.js` | TCP latency test (QUIC protocols reported as `UDP`) |
| `src/Services/coreUpdater.js` | Windows-only core updater (GitHub releases, URL allowlist, SHA-256 verified) |
| `src/Services/pathHelper.js` | Data / runtime / core directories per platform, packaged vs dev |
| `src/Services/messages.js` + `src/renderer/messages.json` | Native/main-process user messages in all 6 languages (`tr()` / `err()`) |
| `src/renderer/` | UI: `index.html`, `tokens.css` (design tokens), `styles.css`, `app.js`, `i18n.js`, `select.js` (custom dropdown for every `<select>`), fonts, flags, logo |
| `core/` | Windows x64 binaries: sing-box, Xray, OpenVPN (+ tap-windows6 / ovpn-dco), WireGuard, `wintun.dll`, `rules/` (geoip/geosite `.srs`) |
| `core_x86/` | Windows 32-bit engines (from `tools/fetch-x86-cores.js`, same pinned versions as `core/`) |
| `core_darwin/` | macOS arm64 `sing-box`, `openvpn` + `rules/` |
| `build/` | `windows-installer.nsi` (Windows installer), `installer.nsh` (electron-builder hooks), `icon.svg` (single logo source) |
| `tools/check.js` | Security/logic self-check (`npm run check`) |
| `tools/build-win.js` | Windows build (x64, optional `--with-x86`) |
| `tools/fetch-x86-cores.js` | Downloads pinned, verified 32-bit engines |
| `tools/build-android-singbox.ps1` | Builds Android `jniLibs/<abi>/libsingbox.so` from official sing-box source (Go + NDK r28+, 16 KB pages, slim tags) |
| `tools/build-android-openvpn.ps1` + `tools/android-openvpn/config.h` | Builds OpenVPN 2.6 + mbedTLS/LZ4/LZO into `jniLibs/<abi>/libovpnexec.so` (16 KB pages, pinned SHA-256 downloads; GPLv2 — keep script + sources available) |
| `tools/trim-geodat.js`, `tools/check-elf-align.js` | Trim Android geoip/geosite to used categories; Google Play 16 KB alignment check |
| `tools/preview/server.js` | Browser preview of the live UI with a mocked API (port 8765) |
| `tools/screenshots.js` | Demo-data UI screenshots (`npx electron tools/screenshots.js docs/screenshots`) |
| `tools/make_ico.js` | Builds icons from `build/icon.svg` |
| `android/` | Android app — see §7 |
| `docs/` | `ARCHITECTURE.md`, `SECURITY.md`, `BUILD.md`, `DESIGN_SYSTEM.md`, `ROADMAP.md`, `HANDOFF_FA.md`, `REPORT_FA.md` |

---

## 3. Rules (do not break)

1. **Every IPC handler** is registered with `handle()` in `main.js` (validates that the sender is our `index.html`). Never call `ipcMain.handle` directly.
2. **Renderer input is untrusted.** New persisted settings must be added to `sanitizePatch` in `storage.js` with type checks. Ports are not renderer-writable.
3. **No `innerHTML` with unescaped data.** Use `escapeHtml()` for every server / subscription / app string. CSP forbids inline scripts and handlers.
4. **TLS verification stays on** unless the share link says `allowInsecure=1` (`server.allowInsecure`).
5. **Never execute downloaded code** except official sing-box/Xray release assets, URL-allowlisted and SHA-256 checked (`coreUpdater.js`).
6. **Spawn processes with `execFile`/`spawn` + argument arrays**, never shell strings with interpolated values.
7. Platform branches: `process.platform === 'win32' | 'darwin'`. Keep Windows behaviour unchanged when adding macOS code.
8. **UI uses semantic tokens only** (`var(--color-*)`, spacing/radius/motion tokens from `tokens.css`). No raw hex in `styles.css`.
9. Every new `t('key')` / `data-i18n` string exists in **all 6 languages** (`i18n.js`); native messages go in `messages.json` (Android: `core/Msg.kt`). Never hard-code a user-facing message in one language. Developer logs stay English.
10. OpenVPN configs from users are untrusted: extend `BLOCKED_DIRECTIVES`, never relax it. Never send a config or password to the renderer.
11. Run `npm run check` and `node --check` on changed files before finishing.
12. **Updates must keep user configs.** Windows: never delete `%APPDATA%\INFINIX Client` in installers. Android: never change `applicationId` or the signing key, always raise `versionCode`, never overwrite an unreadable `store.enc.json`.
13. **No IP leaks in TUN:** STUN/WebRTC ports go to the proxy before any bypass rule; IPv6 is blocked; the core's own server connection is the only direct path.

---

## 4. Desktop architecture

```
┌──────────── Renderer (sandboxed, CSP) ────────────┐        ┌────────────── Main process ──────────────┐
│ index.html + tokens.css + styles.css              │  IPC   │ main.js  handle() ← sender validation     │
│ app.js  (state, setConnectionPhase, rendering)    │◄──────►│   storage.sanitizePatch (input whitelist) │
│ i18n.js (en fa ru ar zh tr)                       │ invoke │ CoreManager ─ spawn sing-box / xray        │
│ window.api  ← preload.js (contextBridge)          │ events │ OpenVPN / WireGuard / SSH managers         │
└───────────────────────────────────────────────────┘        │ SystemProxy ─ registry / networksetup      │
                                                             │ TrafficMonitor ─ Clash API (Bearer)        │
                                                             │ CoreUpdater (win) ─ GitHub + SHA-256       │
                                                             └───────────────┬───────────────────────────┘
                                                                             │ spawn
                                                     sing-box run -c run/active_config.json -D <coreDir>
                                                     mixed inbound 127.0.0.1:20808 · clash_api 127.0.0.1:20809
```

### 4.1 Connection lifecycle
1. Renderer `connect(serverId)` → main `connect` → `CoreManager.start(server, appState)`.
2. `start` stops any previous core **and waits for it to exit** (port release), builds the config, writes it (mode 0600) to the runtime dir, spawns the core, waits for the mixed port (3 s).
3. On success: OS proxy enabled (`systemProxy.enable`, writes `run/proxy_enabled.marker`), `onStateChange(true, …)` → main starts `TrafficMonitor` and emits `state-changed`.
4. User disconnect → `stop()` (sets `userStopping`) → proxy disabled → `state-changed {connected:false}`. A connect can be cancelled while it is still connecting.
5. Unexpected core exit → `handleExit(code)`:
   - kill switch OFF → proxy disabled; kill switch ON → proxy left pointing at the dead port (proxy-aware apps can't leak);
   - `autoReconnect` (default on) → up to 3 retries (1 s, 2 s, 3 s), emitting `state-changed {reconnecting:true}`;
   - final failure → `state-changed {error, killSwitchEngaged}`.
6. Quit (tray, Cmd+Q, OS shutdown) → `before-quit` awaits `cleanup()` so the proxy is always restored.
7. Startup → `systemProxy.recoverIfStale()` resets the proxy only if the marker exists (previous crash).

### 4.2 Engines
- `appState.vpnType` selects the engine (`v2ray`, `openvpn`, …). Only one runs at a time (`connectActive` in main stops the others).
- **sing-box / Xray** — `coreType` picks the core; Xray-only features in TUN mode use a sing-box TUN front-end that forwards to Xray's SOCKS inbound.
- **OpenVPN** (`openvpnManager.js`):
  - Profiles in `appState.openvpnProfiles` (main-only): `{id, name, config, remote, port, proto, needsAuth, username, passwordEnc, createdAt}`. `passwordEnc` = Electron `safeStorage` (DPAPI / Keychain). The renderer only sees `publicProfile()` (no config, no password, `hasPassword` flag).
  - Import: native file picker or pasted text → `sanitizeConfig()` strips every directive that can run code or touch files (`up/down/*-verify/plugin/script-security/management/log/daemon/…`) and rejects external file references (inline `<ca>` etc. required).
  - Connect: config written 0600, OpenVPN started with our overrides **after** `--config` (`--management 127.0.0.1 <random port> <pw file> --management-hold --management-query-passwords --auth-nocache --script-security 1`). Credentials go over the management socket, never to disk.
  - Windows: needs Administrator. First connect installs ovpn-dco + tap-windows6 drivers (`pnputil`) and creates adapters (`tapctl`). The 32-bit edition has no ovpn-dco and uses tap-windows6.
  - macOS: `osascript … with administrator privileges`; files copied to root-only `/var/run/infinixvpn`, config SHA-256 checked before launch; pushed DNS via bundled `core/openvpn-dns.sh` (scutil).
  - Kill switch (`openvpnKillSwitch`, default off): adds `--persist-tun` so traffic is held during reconnects.
  - Binaries: Windows from the GPG-verified official MSI 2.6.23 + tap-windows6 9.27; macOS static universal 2.6.23 from Tunnelblick 10.0.3 (SHA-256 verified). See `SOURCE.txt` / `OPENVPN-SOURCE.txt`.
- **WireGuard** (Windows, `wireguardManager.js`): `wireguard.exe /installtunnelservice run\InfinixWG.conf` → service `WireGuardTunnel$InfinixWG`; disconnect `/uninstalltunnelservice InfinixWG`; status from `wg.exe show InfinixWG dump`. WireGuard's own firewall blocks untunnelled traffic when AllowedIPs = `0.0.0.0/0, ::/0`. Bypass Iran removes Iranian (geoip) and LAN ranges from AllowedIPs.
- **SSH Direct** (`sshClient.js`, `sshTunnel.js`, `udpgwBridge.js`): sing-box TUN sends TCP to a loopback SOCKS5 server that opens SSH `direct-tcpip` channels on one shared SSH connection; UDP goes through badvpn-udpgw over the same link. If the SSH link drops, requests fail (no leak) until a reconnect with back-off. Host keys are verified (TOFU via `onHostKey`).
- Profile secrets (SSH password, WireGuard private / pre-shared key) are encrypted at rest with the OS key and never sent to the renderer.

### 4.3 IPC contract (`window.api`)
| Method | Returns |
|---|---|
| `platform` | `'win32' \| 'darwin' \| 'linux'` (property) |
| `getInitialState()` | app state + `platform`, `isConnected`, `activeServerId` |
| `saveState(patch)` | `bool`; only keys in `sanitizePatch` are applied |
| `connect(serverId)` / `disconnect()` | `{success, error?, server?}` |
| `testPing(id)` / `testAllPings()` | `{latency, text, color}` / `true` (+ `ping-updated` events) |
| `getRunningApps()` | `[{exeName, title, isRunning}]` (macOS: `exeName` = .app bundle name) |
| `parseLinks(text)` / `fetchSubscription(url, name)` | servers / `{success, servers, traffic, count, insecureTransport}` |
| `getLogs()`, `isAdmin()`, `relaunchAsAdmin()` (Windows) | |
| `getCoreVersions()`, `checkCoreUpdates()`, `updateCore({coreType, downloadUrl})` (Windows), `setCoreType(t)` | |
| events: `onStateChange`, `onLogReceived`, `onPingUpdated`, `onTrafficUpdated`, `onCoreUpdateProgress` | |

`state-changed` payload: `{ connected, statusText, server, mode, reconnecting?, error?, killSwitchEngaged? }`.

### 4.4 Persisted state
`store.json`: `theme, language, mode, coreType, mixedPort, clashApiPort, bypassIran, killSwitch, autoReconnect,
proxiedApps, selectedServerId, servers[], subscriptions[], vpnType, openvpnProfiles[], …`.
Windows encrypts it with `safeStorage` (DPAPI); writes are atomic with a `.bak` for recovery.
Location: dev checkout → `<repo>/data`; packaged → Electron `userData`
(`%APPDATA%\INFINIX Client`, `~/Library/Application Support/INFINIX Client`). Usage history: `data/usage.json`.

### 4.5 Platform notes
| | Windows 10/11 | macOS |
|---|---|---|
| Core dir (packaged) | `resources/core` (from `core/`, or `core_x86/` for the x86 edition) | `Contents/Resources/core` (from `core_darwin/`) |
| System proxy | HKCU Internet Settings + WinINet refresh | `networksetup` on every enabled network service |
| Per-app | `process_name` (`Telegram.exe`) | `process_path_regex` on the .app bundle (covers helper processes) |
| TUN | needs Administrator + `wintun.dll` (app asks to relaunch elevated) | needs root (run with `sudo`) |
| Core updater | yes | no (bundled core) |
| Xray / WireGuard | bundled | not bundled (sing-box only) |

---

## 5. Security

### 5.1 Fixed audit findings (summary)
- TLS verification on by default; only `allowInsecure=1` links skip it.
- Core updater: official GitHub release URLs only, HTTPS, SHA-256 against the GitHub `digest`.
- Installer: per-machine install; the core dir is not user-writable (was a privilege-escalation hole).
- Subscription fetch: TLS verified, 10 MB cap, redirect limit, scheme check; plain `http://` flagged as `insecureTransport`.
- Clash API: random 48-hex secret per session, loopback only, Bearer auth.
- `save-state` goes through the `sanitizePatch` whitelist.
- Stale-process guard: an old core's `close` can't disconnect a new session; `stop()` waits for exit.
- `before-quit` awaits cleanup (proxy and WebRTC policy restored).
- `app.enableSandbox()`, strict CSP (`default-src 'self'`), IPC sender validation, navigation/webview blocked.
- Marker-based crash recovery instead of clobbering the user's own proxy on startup.
- WebRTC policies in HKCU only, removed on disconnect/uninstall.
- `execFile` + argument arrays everywhere.
- Config/store files 0600, directories 0700. Single-instance lock.

### 5.2 User-facing protections
- **Kill switch** (opt-in): on an unexpected core exit, the OS proxy keeps pointing at the dead port so proxy-aware apps fail closed. Not covered: apps ignoring the system proxy, and TUN (the OS removes the routes).
- **Auto-reconnect** (default on): 3 retries with back-off.
- **DNS**: remote DoH (1.1.1.1) through the tunnel; only the server's own hostname and (with Bypass Iran) Iranian domains use local DNS.
- **IPv6** blocked in routing; **STUN** ports forced through the proxy.

### 5.3 Known remaining risks
- Builds are **unsigned** (no Authenticode / Apple Developer ID): SmartScreen and Gatekeeper warn.
- The local mixed proxy on 127.0.0.1 has no auth (standard for V2Ray clients).
- macOS `networksetup` may need admin approval on managed Macs.

`npm run check` asserts: TLS verify default, `allowInsecure` opt-in, Clash API secret + loopback binding, renderer-patch whitelist, per-app rule per platform.

---

## 6. Desktop build & release

Requirements: Node 20+ (tested 22), npm. macOS builds need a Mac (arm64). Windows builds need a Windows host or Docker on macOS/Linux.

```bash
# run from client/
npm install            # electron 45 + electron-builder 26
npm run check          # must pass before you finish
npm start              # dev run (Windows: run-dev.bat)
npm run dist:win       # Windows host, x64 only
node tools/build-win.js --with-x86   # Windows host: one Setup.exe for 64-bit + 32-bit (or build-release.bat)
npm run dist:win:docker              # Windows build from macOS/Linux via Docker (no Wine)
npm run dist:mac       # dist/*.dmg, *.zip (arm64, unsigned)
npx electron tools/screenshots.js docs/screenshots
```

**Windows installer** (`build/windows-installer.nsi`): English/Persian; refuses pre-Windows-10 systems (and 32-bit ones unless built with `--with-x86`); per-machine install to `C:\Program Files\INFINIX Client` (UAC once); closes a running copy (only processes from the install dir); desktop + Start-menu shortcuts; Add/Remove Programs entry; launches un-elevated after install; uninstaller resets the system proxy and WebRTC policies and **keeps user data**. NSIS: `makensis` on PATH, else the electron-builder NSIS 3.13 bundle is downloaded into `build/.nsis`.

**Windows x86** (Windows 10 only): Electron 44+ has no win32-ia32 build, so the x86 edition uses Electron **43.x** (`ELECTRON_IA32` in `tools/build-win.js`; bump to the newest 43.x patch each release). Engines come from `tools/fetch-x86-cores.js` (OpenVPN / WireGuard MSIs Authenticode-checked); update its pins when `core/` changes.

**macOS**: core from the official sing-box release (`sing-box-<ver>-darwin-arm64.tar.gz`, check the SHA-256). Unsigned app: right-click → Open, or `xattr -dr com.apple.quarantine "/Applications/INFINIX Client.app"`. For distribution set `mac.identity`, `hardenedRuntime: true` and notarize.

Unsigned Windows build: SmartScreen → More info → Run anyway.

---

## 7. Android app (`android/`)

Native Kotlin `VpnService` + hardened `WebViewAssetLoader` shell that reuses `src/renderer/` directly.

### 7.1 Layout
| Path (`android/app/src/main/java/com/infinix/vpn/`) | What |
|---|---|
| `MainActivity.kt` | WebView host, edge-to-edge, permissions |
| `bridge/WebAppBridge.kt` | Authenticated JS ↔ Kotlin bridge (whitelisted methods) |
| `core/SecureStorage.kt` | Encrypted `store.enc.json` (Android Keystore, crash-safe writes) |
| `core/V2RayParser.kt`, `core/SubscriptionFetcher.kt`, `core/ConfigBuilder.kt` | Link/subscription parsing and Xray/sing-box config |
| `core/TunnelProfiles.kt` | SSH / WireGuard profiles |
| `core/PingService.kt`, `core/UsageTracker.kt`, `core/AppInventory.kt` | Latency, usage history, installed-app list for split tunnelling |
| `core/LogRedactor.kt`, `core/Msg.kt` | Credential-redacted logs; localized native messages (from `messages.json`) |
| `vpn/InfinixVpnService.kt` | The `VpnService` (TUN, routes, foreground notification) |
| `vpn/CoreEngine.kt` | Xray / sing-box engine control |
| `vpn/OpenVpnEngine.kt` | Runs `libovpnexec.so` over its management socket |
| `vpn/WireGuardEngine.kt`, `vpn/WgHostService.kt` | WireGuard |
| `vpn/SshTunnel.kt` | SSH tunnel |
| `vpn/InfinixTileService.kt` | Quick Settings tile |
| `assets/renderer/` | Synced copy of `src/renderer/` (+ `android-bridge.js`) |

### 7.2 Architecture & security
- **Origin-locked WebView**: served from `https://appassets.androidplatform.net/renderer/index.html`. `file://`, `content://`, DOM storage and external navigation are disabled.
- **Authenticated bridge**: `WebViewCompat.addWebMessageListener` checks `isMainFrame == true` and `sourceOrigin == https://appassets.androidplatform.net` before dispatching whitelisted methods.
- **Encrypted storage**: `store.enc.json` via Keystore `MasterKey` (`AES256_GCM_HKDF_4KB`), `android:allowBackup="false"`. Writes are temp + backup + atomic rename; an unreadable store is never overwritten.
- **Engine**: Xray-core (`libv2ray.aar`, AndroidLibXrayLite) + `hev-socks5-tunnel` (TUN → local SOCKS5). sing-box `libsingbox.so` is built from source (`tools/build-android-singbox.ps1`); never ship the official release binary (4 KB pages, ~80 MB).
- **Leak protection**: dual-stack TUN (`0.0.0.0/0` + `::/0`), IPv6 destinations blocked, STUN/WebRTC ports forced through the proxy, `addDisallowedApplication(packageName)` loop prevention. OpenVPN: IPv6 captured and dropped when the server is IPv4-only. The local SOCKS proxy is protected against other apps.
- **Android 11–16 compliance**: per-app split tunnelling via `addAllowedApplication` with a `<queries>` LAUNCHER intent (no `QUERY_ALL_PACKAGES`); Android 13+ `POST_NOTIFICATIONS`; Android 14+ `FOREGROUND_SERVICE_SPECIAL_USE` with subtype `vpn`; Android 15+ 16 KB pages (AAB stores native libs uncompressed and 16 KB-aligned; direct APKs compress them to stay small).

### 7.3 Build
```powershell
.\android\scripts\fetch-cores.ps1          # libv2ray.aar, hev-socks5-tunnel.aar into android/app/libs/
.\tools\build-android-openvpn.ps1          # libovpnexec.so (NDK r28+)
.\tools\build-android-singbox.ps1          # libsingbox.so (Go + NDK r28+)
cd android
./gradlew assembleRelease bundleRelease    # JDK 17, Android SDK 36
node ../tools/check-elf-align.js <apk|aab> # 16 KB alignment check before Play upload
```
Outputs: per-ABI APKs (`arm64-v8a`, `armeabi-v7a`, `x86_64`) and a Play Store AAB.

### 7.4 Updates must keep data
Same `applicationId` (`com.infinix.client`), **same release signing key**, higher `versionCode` → Android updates in place and keeps `store.enc.json`. Never lower `versionCode` (40003/40004 are installed on devices; current 40005). Losing the release keystore means users can't update without losing their configs — keep it backed up outside the repo and never commit it.

---

## 8. Design system (UI)

- All raw values live **only** in `src/renderer/tokens.css`, in three layers: primitives (`--p-*`), semantic (`--color-*`, `--state-*`, `--hero-*` for dark and light themes) and component tokens (`--btn-*`, `--card-*`, `--input-*`, `--toggle-*`, `--power-*`). `styles.css` uses semantic/component tokens only.
- Brand palette: indigo `#2707EE`, blue `#3743FF`, periwinkle `#5B6AA6` / `#5465A6`, slate blue `#36466D`, night navy `#00080F`.
- Connection colours: **green only for connected**, brand blue/indigo for connecting (**no yellow**), red for errors/disconnected.
- Fonts: **Outfit** (Latin), **Vazirmatn** (fa/ar). No CDN, no runtime `node_modules` references.
- `<html>` attributes: `data-theme`, `dir`/`lang`, `data-platform` (`.win-only` / `.mac-only`), `data-vpn` (`.v2ray-only`, `.v2ray-feature`, `.ovpn-only`).
- Connection state changes only through `setConnectionPhase()` in `app.js` (sets `data-phase` on the dashboard).
- Animations use `transform`/`opacity` only and are disabled by `prefers-reduced-motion`.
- Every new string in all 6 languages; layouts must work in RTL.
- Preview the UI in a browser with a mocked API: `node tools/preview/server.js` → `http://localhost:8765`.

Details: `docs/DESIGN_SYSTEM.md`.

---

## 9. Verification checklist before you finish

1. `npm run check` passes.
2. `node --check <file>` on every changed JS file.
3. New strings exist in all 6 languages (`i18n.js`, `messages.json`).
4. Renderer changes: copy synced to `android/app/src/main/assets/renderer/` when the Android UI must follow.
5. Android: `versionCode` raised for any release; 16 KB alignment check passes.
6. Manual tests that still matter: real connection on Windows with subscription configs (ML-KEM / TLS+TCP-HTTP / HTTPUpgrade), TUN leak test (browserleaks.com/webrtc), update over the previous version keeps configs (Windows and Android).

---

## 10. Roadmap (next)

- P0: smart location / fastest server (`urltest`), auto-failover, firewall-level kill switch (WFP / `pf`), code signing + notarization + auto-update, public IP / leak check card.
- P1: country flags + favorites, launch at login / auto-connect on untrusted Wi-Fi, ad/tracker blocking rule-sets, domain/IP split tunnelling, subscription auto-refresh with expiry notifications, anti-censorship options (TLS fragment, mux, ECH), system notifications + global hotkey.
- P2: built-in speed test, app lock (PIN / Touch ID), macOS privileged helper for TUN, macOS Intel/universal and Windows arm64 builds, redacted log export.
- macOS: port the recent Android/Windows changes (OpenVPN engine, local proxy hardening, stability) to the macOS build.
- Open question: in the Play build, should unencrypted VLESS (no TLS, no ML-KEM) only warn or be blocked?

Full history and per-round notes (Persian): `docs/HANDOFF_FA.md`, `docs/REPORT_FA.md`.
