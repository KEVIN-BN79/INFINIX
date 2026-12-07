# Build & Release

## Requirements
- Node 20+ (tested 22), npm
- macOS builds: a Mac (arm64 tested)
- Windows builds: a Windows host **or** Docker on macOS/Linux (Homebrew's `wine-stable` cask is disabled since 2026-09, so use the Docker image)

```bash
npm install
npm run check                     # security/logic self-check
npm start                         # dev run
```

## macOS (arm64)
```bash
npm run dist:mac
# → dist/InfinixClient-<ver>-mac-arm64.dmg, dist/INFINIX Client-<ver>-arm64-mac.zip
```
Core: `core_darwin/sing-box` (from the official release, SHA-256 verified) + `core_darwin/rules`.
To update: download `sing-box-<ver>-darwin-arm64.tar.gz` from https://github.com/SagerNet/sing-box/releases, check the
sha256 shown on the release page, replace `core_darwin/sing-box`.

Unsigned build: first launch → right-click the app → Open (or `xattr -dr com.apple.quarantine "/Applications/INFINIX Client.app"`).
For distribution set `mac.identity`, `hardenedRuntime: true` and notarize.

TUN on macOS needs root: `sudo "/Applications/INFINIX Client.app/Contents/MacOS/INFINIX Client"`.

## Windows 10/11 (x64)
Two steps: package the app (`dist/win-unpacked`), then compile the installer from `build/windows-installer.nsi`.

On macOS (Apple Silicon) / Linux:
```bash
npm run dist:win:docker   # electron-builder --dir in the official image, then NSIS in an arm64 Debian container
# → dist/InfinixClient-Setup-<ver>-x64.exe
```
Why not plain `electron-builder --win nsis` on a Mac: its NSIS step runs the installer under Wine to extract the
uninstaller, and Wine crashes under QEMU on Apple Silicon (16K pages); Homebrew's `wine-stable` cask is disabled and
Homebrew `makensis` 3.13 crashes (bad_alloc) on this macOS. Native NSIS in Docker needs no Wine.

On Windows: `npm run dist:win` (x64 only) or `build-release.bat` / `node tools/build-win.js --with-x86` (one installer
for 64-bit + 32-bit Windows 10/11). NSIS: uses `makensis` on PATH, else downloads the electron-builder NSIS 3.13 bundle
into `build/.nsis` (run with `NSISDIR` = its `windows\` folder).

Installer (`build/windows-installer.nsi`): English/Persian, refuses pre-Windows-10 systems (and 32-bit ones unless built with `--with-x86`), per-machine install to
`C:\Program Files\INFINIX Client` (UAC once), closes a running copy (only processes from the install dir), desktop + Start-menu
shortcuts, Add/Remove Programs entry, launches the app un-elevated after install, uninstaller resets the system proxy and
WebRTC policies and keeps user data (`%APPDATA%\INFINIX Client`).
App runs `asInvoker`; TUN mode asks to relaunch as Administrator (needs `wintun.dll`, shipped in `core/`).
Unsigned → SmartScreen shows "Windows protected your PC" → More info → Run anyway. Buy an Authenticode cert to remove it.

Windows x86 (32-bit, Windows 10 only — Windows 11 has no 32-bit edition): `--with-x86` packs it into the same Setup.exe,
which installs the right edition automatically. Notes:
- Electron 44+ ships no win32-ia32 build, so the 32-bit edition uses Electron **43.x** (`ELECTRON_IA32` in
  `tools/build-win.js`; bump to the newest 43.x patch each release — 43 leaves security support when Electron 46 ships).
- Engines in `core_x86\` come from `tools/fetch-x86-cores.js` (pinned to the same sing-box / Xray / OpenVPN versions as
  `core\`; OpenVPN and WireGuard MSIs are Authenticode-checked). Update the pins there when `core\` is updated.
- The 32-bit OpenVPN has no ovpn-dco driver: `openvpnManager` detects that and uses tap-windows6.

## Win10 / Win11 install checklist
- [x] Electron 45 supports Windows 10 1809+ and 11 (x64)
- [x] Per-machine install path with spaces (`Program Files\INFINIX Client`) — all spawns use arg arrays / quoted paths
- [x] No writes into the install dir at runtime (data → `%APPDATA%\INFINIX Client`)
- [x] Core dir not user-writable (was a privilege-escalation hole in the old Inno script)
- [x] Upgrade keeps user data (old script deleted `store.json`)
- [x] Uninstall resets proxy
- [x] Single instance (second launch focuses the window)
- [ ] Manual test on real Win10 22H2 and Win11 24H2 VMs (not possible from the macOS build host)

## Screenshots
```bash
npx electron tools/screenshots.js docs/screenshots
```
Uses throwaway demo data (`INFINIX_DATA_DIR`), never connects.
