# INFINIX Client for Android (API 30–35 / Android 11–16)

Native Kotlin `VpnService` + hardened `WebViewAssetLoader` shell reusing `src/renderer/` directly.

## Architecture & Security
- **Origin-locked WebView**: `src/renderer/` is synced into `app/src/main/assets/renderer/` at build time and served from `https://appassets.androidplatform.net/renderer/index.html` (`WebViewAssetLoader`). `file://`, `content://`, DOM storage, and external navigations are disabled.
- **Authenticated Bridge**: `WebViewCompat.addWebMessageListener` (`WebAppBridge`) verifies `isMainFrame == true` and `sourceOrigin == https://appassets.androidplatform.net` before dispatching whitelisted methods.
- **Encrypted Storage**: `SecureStorage` persists `store.enc.json` via Android Keystore `MasterKey` (`AES256_GCM_HKDF_4KB`) with `android:allowBackup="false"`.
- **Android 11–16 Compliance**:
  - Per-App Split Tunneling (`VpnService.Builder.addAllowedApplication`) lists apps via a `<queries>` LAUNCHER intent — no `QUERY_ALL_PACKAGES`.
  - Android 13+ runtime `POST_NOTIFICATIONS`.
  - Android 14+ `FOREGROUND_SERVICE_SPECIAL_USE` + `PROPERTY_SPECIAL_USE_FGS_SUBTYPE="vpn"`.
  - Android 15+ 16 KB page size: the Play Store AAB stores native libs uncompressed and 16 KB-aligned (`useLegacyPackaging = false` for bundles); direct APKs compress them (`extractNativeLibs=true`) to stay ~25 MB. `enableEdgeToEdge()`.
- **Engine**: Xray-core (`libv2ray.aar`, AndroidLibXrayLite) + `hev-socks5-tunnel` (TUN → local SOCKS5). libbox/sing-box is optional and not shipped.
- **IPv6, DNS & WebRTC Leak Protection**: Dual-stack TUN (`0.0.0.0/0` + `::/0`), IPv6 destinations blocked in Xray, STUN/WebRTC ports forced through the proxy, `addDisallowedApplication(packageName)` loop prevention. OpenVPN: IPv6 is captured and dropped when the server is IPv4-only.
- **Storage safety**: crash-safe encrypted writes (temp + backup + atomic rename); an unreadable store is never overwritten, so updates never lose configs.
- **Updates keep data**: same `applicationId`, same release signing key, higher `versionCode` → Android updates in place and keeps `store.enc.json`. Never change the key or the package name.

## Build Steps
1. Download the official Client core AARs (`libv2ray.aar`, `hev-socks5-tunnel.aar`; `libbox.aar` optional) into `android/app/libs/`:
   ```powershell
   .\android\scripts\fetch-cores.ps1
   ```
2. Open `android/` in **Android Studio** (or build via Gradle with JDK 17 + Android SDK 35):
   ```bash
   ./gradlew assembleRelease
   ```
