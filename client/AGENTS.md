# AGENTS.md — INFINIX Client

Instructions for any coding agent (Claude, Codex, Cursor, …) continuing this project.
Read this first, then the doc for the area you touch.

## What this is
Electron desktop Client client (Windows 10/11 x64 + macOS arm64) plus a native Android app (`android/`, Kotlin VpnService + the same `src/renderer/` UI) with two engines: **sing-box** core
(optionally **Xray**) and **OpenVPN** (imported .ovpn profiles), to connect to V2Ray-family servers: VLESS (+REALITY/Vision), VMess, Trojan, Shadowsocks.
Modes: system proxy, per-app proxy, TUN. UI in 6 languages (en, fa, ru, ar, zh, tr; fa/ar are RTL).

## Map
| Path | What |
|---|---|
| `src/main.js` | Main process: window, tray, IPC handlers (all go through `handle()` = sender validation), quit cleanup |
| `src/preload.js` | `window.api` bridge (sandboxed, contextIsolation) |
| `src/Services/coreManager.js` | Builds sing-box config, spawns/stops core, auto-reconnect + kill switch (`handleExit`); TUN for Xray-only configs = sing-box TUN front-end → Xray SOCKS (`buildTunFrontendConfig`) |
| `src/Services/openvpnManager.js` | OpenVPN engine: config sanitizer, encrypted creds, management-interface control (Win elevated / macOS osascript) |
| `src/Services/xrayConfigBuilder.js` | Xray config builder |
| `src/Services/v2rayParser.js` | Share-link / subscription parser |
| `src/Services/storage.js` | `store.json` load/save (Windows: encrypted with safeStorage/DPAPI; atomic write + `.bak` recovery) + `sanitizePatch` (renderer input whitelist) |
| `src/Services/systemProxy.js` | OS proxy on/off (Windows registry, macOS `networksetup`) + crash recovery marker |
| `src/Services/processHelper.js` | Running-app list for per-app mode (Windows PowerShell, macOS `ps`) |
| `src/Services/coreUpdater.js` | Windows-only core updater (GitHub releases, SHA-256 verified) |
| `src/Services/trafficMonitor.js` | Speed/traffic from Clash API (Bearer secret) / Xray stats |
| `src/Services/pathHelper.js` | Data/runtime/core directories per platform & packaged/dev |
| `src/renderer/` | UI: `index.html`, `tokens.css` (design tokens), `styles.css`, `app.js`, `i18n.js`, `select.js` (custom dropdown for every `<select>`) |
| `src/renderer/messages.json` | Native/main-process user messages (errors, statuses, update progress) in all 6 languages. Desktop: `tr()` / `err()` from `src/Services/messages.js`; Android: `core/Msg.kt`. Never hard-code a user-facing message in one language; developer logs stay English |
| `core/` | Windows x64 core binaries (sing-box 1.13.x, Xray 26.1.2, OpenVPN) + `rules/` (geoip/geosite `.srs`) |
| `core_darwin/` | macOS arm64 `sing-box` + `rules/` |
| `build/installer.nsh` | electron-builder NSIS hooks (reset proxy; never delete user data) |
| `tools/check.js` | Security/logic self-check (`npm run check`) |
| `tools/build-android-singbox.ps1` | Builds the Android `jniLibs/<abi>/libsingbox.so` from official sing-box source (Go + NDK r28+, 16 KB pages, slim tags). Don't ship the official release binary (4 KB pages, ~80 MB) |
| `tools/build-android-openvpn.ps1` (+ `tools/android-openvpn/config.h`) | Builds official OpenVPN 2.6 + mbedTLS/LZ4/LZO with the NDK clang into `jniLibs/<abi>/libovpnexec.so` (16 KB pages, pinned SHA-256 downloads). Run by `vpn/OpenVpnEngine.kt` over its management socket (GPLv2 binary: keep the build script + sources available) |
| `tools/trim-geodat.js`, `tools/check-elf-align.js` | Trim Android geoip/geosite to used categories; Google Play 16 KB alignment check for an APK/AAB |
| `tools/preview/server.js` | Browser preview of the live UI with mocked API (`.claude/launch.json` → ui-preview, port 8765) |
| `build/windows-installer.nsi`, `build/icon.svg` | Windows installer script; single logo source (`node tools/make_ico.js`) |
| `tools/screenshots.js` | Demo-data UI screenshots (`npx electron tools/screenshots.js`) |
| `android/` | Android app (Kotlin): `vpn/` engine (Xray `libv2ray.aar` + `hev-socks5-tunnel`), `core/` storage/parser/config, `bridge/` WebView bridge. See `android/README.md` |
| `core_x86/` | Windows 32-bit engines (from `tools/fetch-x86-cores.js`), used for the x86 edition in the combined installer |
| `dist/` | Release outputs only (current: Windows Setup-1.0.0 = x64 + x86 in one file, Android 1.0.0 APKs/AAB, versionCode 40004). Rebuilt by the build commands |
| `landing/` | Download / landing site (React + Vite). `npm run sync-downloads` copies the current `dist/` builds into it |

Docs: `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, `docs/BUILD.md`, `docs/DESIGN_SYSTEM.md`, `docs/ROADMAP.md`, `docs/REPORT_FA.md` (Persian change report).

## Commands
```bash
npm install            # electron 45 + electron-builder 26
npm start              # run in dev
npm run check          # must pass before you finish
npm run dist:mac       # dist/*.dmg, *.zip (arm64, unsigned)
npm run dist:win:docker   # dist/*.exe via Docker wine image (macOS/Linux hosts)
npm run dist:win       # on a Windows host (x64 only; add -- --with-x86 only with a sing-box >= 1.12 in core_x86/)
npx electron tools/screenshots.js docs/screenshots
```

## Rules (do not break)
1. **Every IPC handler** is registered with `handle()` in `main.js` (validates the sender is our `index.html`). Never use `ipcMain.handle` directly.
2. **Renderer input is untrusted.** New persisted settings must be added to `sanitizePatch` in `storage.js` with type checks; ports are not renderer-writable.
3. **No `innerHTML` with unescaped data.** Use `escapeHtml()` for every server/subscription/app string. CSP forbids inline scripts and handlers.
4. **TLS verification stays on** unless the share link says `allowInsecure=1` (`server.allowInsecure`).
5. **Never execute downloaded code** except official sing-box/Xray release assets, URL-allowlisted and SHA-256 checked (`coreUpdater.js`).
6. **Spawn processes with `execFile`/`spawn` + arg arrays**, never shell strings with interpolated values.
7. Platform branches: `process.platform === 'win32' | 'darwin'`. Keep Windows behaviour unchanged when adding macOS code.
8. **UI uses semantic tokens only** (`var(--color-*)`, spacing/radius/motion tokens from `tokens.css`). No raw hex in `styles.css`. New strings → `i18n.js` in all 6 languages.
9. Any new `t('key')` / `data-i18n` must exist in every language (the renderer check script in DESIGN_SYSTEM.md shows how to verify).
10. OpenVPN configs from users are untrusted: extend `BLOCKED_DIRECTIVES`, never relax it; never send config/password to the renderer.
11. Run `npm run check` and `node --check` on changed files before finishing.
12. **Updates must keep user configs** (Windows and Android): never delete `%APPDATA%\INFINIX Client` in installers; on Android never change `applicationId` or the signing key, always raise `versionCode`, and never overwrite an unreadable `store.enc.json`.
13. **No IP leaks in TUN**: STUN/WebRTC ports go to the proxy before any bypass rule; IPv6 is blocked; the core's own server connection is the only direct path.

Current state and next steps: `docs/HANDOFF_FA.md`.
