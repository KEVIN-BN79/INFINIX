# Architecture

```
┌──────────── Renderer (sandboxed, CSP) ────────────┐        ┌────────────── Main process ──────────────┐
│ index.html + tokens.css + styles.css              │  IPC   │ main.js  handle() ← sender validation     │
│ app.js  (state, setConnectionPhase, rendering)    │◄──────►│   storage.sanitizePatch (input whitelist) │
│ i18n.js (en fa ru ar zh tr)                       │ invoke │ CoreManager ─ spawn sing-box / xray        │
│ window.api  ← preload.js (contextBridge)          │ events │ SystemProxy ─ registry / networksetup      │
└───────────────────────────────────────────────────┘        │ TrafficMonitor ─ Clash API (Bearer)        │
                                                             │ CoreUpdater (win) ─ GitHub + SHA-256       │
                                                             └───────────────┬───────────────────────────┘
                                                                             │ spawn
                                                     sing-box run -c run/active_config.json -D <coreDir>
                                                     mixed inbound 127.0.0.1:20808 · clash_api 127.0.0.1:20809
```

## Connection lifecycle
1. Renderer `connect(serverId)` → main `connect` → `CoreManager.start(server, appState)`.
2. `start` stops any previous core **and waits for it to exit** (port release), builds config, writes it
   (mode 0600) to the runtime dir, spawns the core, waits for the mixed port (3 s).
3. On success: OS proxy enabled (`systemProxy.enable`, writes `run/proxy_enabled.marker`),
   `onStateChange(true, …)` → main starts `TrafficMonitor` and emits `state-changed`.
4. User disconnect → `stop()` (sets `userStopping`) → proxy disabled → `state-changed {connected:false}`.
5. Unexpected core exit → `handleExit(code)`:
   - kill switch OFF → proxy disabled; kill switch ON → proxy left pointing at the dead port (proxy-aware apps can't leak);
   - `autoReconnect` (default on) → up to 3 retries (1 s, 2 s, 3 s) emitting `state-changed {reconnecting:true}`;
   - final failure → `state-changed {error, killSwitchEngaged}`.
6. Quit (tray, Cmd+Q, OS shutdown) → `before-quit` awaits `cleanup()` so the proxy is always restored.
7. Startup → `systemProxy.recoverIfStale()` resets the proxy only if the marker exists (previous crash).

## IPC contract (`window.api`)
| Method | Returns |
|---|---|
| `platform` | `'win32' \| 'darwin' \| 'linux'` (property) |
| `getInitialState()` | app state + `platform`, `isConnected`, `activeServerId` |
| `saveState(patch)` | `bool`; only keys in `sanitizePatch` are applied |
| `connect(serverId)` / `disconnect()` | `{success, error?, server?}` |
| `testPing(id)` / `testAllPings()` | `{latency, text, color}` / `true` (+ `ping-updated` events) |
| `getRunningApps()` | `[{exeName, title, isRunning}]` (macOS: `exeName` = .app bundle name) |
| `parseLinks(text)` / `fetchSubscription(url, name)` | servers / `{success, servers, traffic, count, insecureTransport}` |
| `getLogs()`, `isAdmin()`, `relaunchAsAdmin()` (win only) | |
| `getCoreVersions()`, `checkCoreUpdates()`, `updateCore({coreType, downloadUrl})` (win only), `setCoreType(t)` | |
| events: `onStateChange`, `onLogReceived`, `onPingUpdated`, `onTrafficUpdated`, `onCoreUpdateProgress` | |

`state-changed` payload: `{ connected, statusText, server, mode, reconnecting?, error?, killSwitchEngaged? }`.

## Persisted state (`data/store.json`)
`theme, language, mode, coreType, mixedPort, clashApiPort, bypassIran, killSwitch, autoReconnect,
proxiedApps, selectedServerId, servers[], subscriptions[]`.
Location: dev checkout → `<repo>/data`; packaged → Electron `userData` (`%APPDATA%\INFINIX Client`, `~/Library/Application Support/INFINIX Client`).

## Platform notes
| | Windows 10/11 | macOS |
|---|---|---|
| Core dir (packaged) | `resources/core` (from `core/`) | `Contents/Resources/core` (from `core_darwin/`) |
| System proxy | HKCU Internet Settings + WinINet refresh | `networksetup` on every enabled network service |
| Per-app | `process_name` (`Telegram.exe`) | `process_path_regex` on the .app bundle (covers helper processes) |
| TUN | needs Administrator + `wintun.dll` | needs root (run from Terminal with sudo) |
| Core updater | yes | no (bundled core) |
| Xray | bundled | not bundled (sing-box only) |

## OpenVPN engine (`src/Services/openvpnManager.js`)
- `appState.vpnType` selects the engine: `'v2ray'` (sing-box/Xray) or `'openvpn'`. Only one runs at a time (`connectActive` in main stops the other).
- Profiles live in `appState.openvpnProfiles` (main-only): `{id, name, config, remote, port, proto, needsAuth, username, passwordEnc, createdAt}`.
  `passwordEnc` = Electron `safeStorage` (DPAPI / Keychain). The renderer only ever sees `publicProfile()` (no config, no password, `hasPassword` flag).
- Import (`openvpn-import`): native file picker or pasted text → `sanitizeConfig()` strips every directive that can run code or touch files
  (`up/down/*-verify/plugin/script-security/management/log/daemon/…`), rejects external file references (inline `<ca>` etc. required).
- Connect: config written 0600 to the runtime dir, OpenVPN started with our overrides **after** `--config`
  (`--management 127.0.0.1 <random port> <pw file> --management-hold --management-query-passwords --auth-nocache --script-security 1`).
  Credentials are sent over the management socket (never written to disk). States/bytecount/logs come from the management interface.
  - Windows: requires Administrator. First connect installs ovpn-dco (Win10/Win11 build) + tap-windows6 drivers with `pnputil` and creates adapters with `tapctl`.
  - macOS: `osascript … with administrator privileges` (system password prompt). The privileged shell copies the files into `/var/run/infinixvpn` (root-only) and checks the config SHA-256 before launch (no swap race). OpenVPN runs as `--daemon`; stop is `signal SIGTERM` via management. Pushed DNS is applied by the bundled trusted `core/openvpn-dns.sh` (scutil).
- Kill switch for OpenVPN (`openvpnKillSwitch`, default **off**, recommended off): adds `--persist-tun`, so while OpenVPN reconnects the tunnel and routes stay up and traffic is held instead of leaking. If the OpenVPN process itself dies, the OS removes the routes (not covered).
- Binaries: `core/openvpn/` (Windows, from the GPG-verified official MSI 2.6.23 + tap-windows6 9.27), `core_darwin/openvpn` (static universal 2.6.23 from Tunnelblick 10.0.3, SHA-256 verified DMG). See `SOURCE.txt` / `OPENVPN-SOURCE.txt`.
