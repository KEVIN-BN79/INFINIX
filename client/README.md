<div align="center">

<img src="build/icon.png" width="120" alt="INFINIX Client">

# INFINIX Client

**Fast, private and unblocked internet — a free, open-source Client client for Windows and Android.**

V2Ray (VLESS + REALITY, VMess, Trojan, Shadowsocks) · OpenVPN · SSH · WireGuard

[**⬇ Download v1.2.0**](https://github.com/KEVIN-BN79/INFINIX/releases/latest) ·
[Website](https://prinfinix.online) ·
[فارسی](#فارسی)

</div>

<p align="center">
  <img src="../screenshots/client/dark-dashboard-connected.png" width="68%" alt="INFINIX Client on Windows">
  <img src="../screenshots/client/android-dark-home.png" width="22%" alt="INFINIX Client on Android">
</p>

> Screenshots use demo data only (example.com servers).

## Features

- **Four Client types in one app** — V2Ray, OpenVPN, SSH (with UDPGW) and WireGuard.
- **Every V2Ray protocol** — VLESS with REALITY, Vision and post-quantum ML-KEM, VMess, Trojan, Shadowsocks. Engines: **sing-box** and **Xray** (configs one core can't handle fall back to the other automatically).
- **Kill Switch & auto-reconnect** — works with every protocol: if the connection drops, apps stay offline until it is back; tap again to cancel a connection at any time.
- **Bypass** — domestic Iranian websites and IPs go direct, everything else through the client.
- **No IP / DNS leaks** — IPv6 blocked, WebRTC/STUN through the tunnel, DNS over HTTPS inside the client.
- **Three modes on Windows** — System proxy, Per-app (split tunnelling) and TUN (whole device).
- **Subscriptions, share links, QR codes, .ovpn and .conf import**, smart location & latency test.
- **Network tracer** (Windows only) — live map and log of every connection, with the rule that routed it: proxy, direct, geo-location, blocked or DNS. Works with V2Ray, SSH, OpenVPN and WireGuard.
- **Per-app rules** (Windows only) — pick an app in the tracer and send it through the config, bypass the client, or cut its internet access completely. Works with V2Ray, SSH, OpenVPN and WireGuard.
- **Time & data usage** charts, live speed.
- **Encrypted settings** on the device; local proxy is password-protected; core updates SHA-256 verified.
- **6 languages** — English, فارسی, Русский, العربية, 中文, Türkçe (full RTL) · dark & light theme.

INFINIX Client is a **client**: it does not include servers. Use your own servers or a subscription from your provider.

## Download

Windows: [**v1.2.0**](https://github.com/KEVIN-BN79/INFINIX/releases/tag/v1.2.0) · Android: [**v1.0.0**](https://github.com/KEVIN-BN79/INFINIX/releases/tag/v1.0.0).

| Platform | File | Requirements |
|---|---|---|
| **Windows** | `InfinixClient-Setup-1.2.0.exe` | Windows 10 / 11 — one installer for 64-bit and 32-bit |
| **Android** (most phones) | `InfinixClient-1.0.0-arm64-v8a.apk` | Android 11 or newer |
| Android (older 32-bit phones) | `InfinixClient-1.0.0-armeabi-v7a.apk` | Android 11 or newer |
| Android (emulators, Chromebooks) | `InfinixClient-1.0.0-x86_64.apk` | Android 11 or newer |

SHA-256 checksums are listed in each release. macOS, Linux and iOS versions are coming soon.

## Install on Windows

1. Download **`InfinixClient-Setup-1.2.0.exe`** from the [latest release](https://github.com/KEVIN-BN79/INFINIX/releases/latest).
2. Run it. If **Windows SmartScreen** shows *“Windows protected your PC”*, click **More info → Run anyway** (the installer is not code-signed yet).
3. Follow the installer. It picks the 64-bit or 32-bit version automatically and creates Start-menu and desktop shortcuts.
4. Open **INFINIX Client**, add a server — paste a share link or subscription URL, scan a QR code, or import a `.ovpn` / `.conf` file — and press the connect button.
5. **TUN mode, SSH, WireGuard and OpenVPN need Administrator rights**: the app asks to restart as administrator when needed.

Updating: just run the new installer — your servers and settings are kept.
Uninstalling: *Settings → Apps → INFINIX Client → Uninstall* (it asks whether to keep your settings).

## Install on Android

1. Pick the right file — almost every phone today needs **`arm64-v8a`**. Use `armeabi-v7a` only for very old 32-bit phones, `x86_64` for emulators and Chromebooks.
   *(Not sure? Install arm64-v8a; if Android says “App not installed”, try armeabi-v7a.)*
2. Download the `.apk` on your phone and open it.
3. Allow **Install unknown apps** for your browser or file manager when Android asks, then tap **Install**.
4. Open INFINIX Client, add a server, and tap connect. Accept the Android **Client connection request** the first time.
5. Optional: add the **INFINIX Client tile** to Quick Settings to connect from the notification shade.

Requires Android 11 or newer.

## Build from source

```bash
npm install
npm start            # run on Windows / macOS in dev mode
npm run check        # self-test
npm run dist:win     # Windows installer → dist/
```

Android: open `android/` in Android Studio (see [`android/README.md`](android/README.md)).
Website: [`landing/`](landing/README.md) (React + Vite, deployed to Cloudflare Workers).
More: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/SECURITY.md`](docs/SECURITY.md), [`docs/BUILD.md`](docs/BUILD.md).

## License

MIT. Bundled third-party engines keep their own licenses (sing-box GPLv3, Xray MPL-2.0, OpenVPN GPLv2, WireGuard). Build scripts for the Android OpenVPN binary are in `tools/`.

---

<div dir="rtl" align="right">

## فارسی

**اینفینیکس وی‌پی‌ان** یک کلاینت کلاینت رایگان و متن‌باز برای ویندوز و اندروید است که از **V2Ray** (VLESS + REALITY، VMess، Trojan، Shadowsocks)، **OpenVPN**، **SSH** و **WireGuard** پشتیبانی می‌کند.

### امکانات
- چهار نوع کلاینت در یک برنامه: V2Ray، OpenVPN، SSH و وایرگارد
- رمزنگاری پساکوانتومی ML-KEM، هسته‌های sing-box و Xray
- **کیل‌سوییچ** و اتصال مجدد خودکار؛ لغو اتصال در هر لحظه
- **بای‌پس ایران**: سایت‌ها و IPهای داخلی مستقیم، بقیه از کلاینت
- بدون نشت IP و DNS (مسدود بودن IPv6، عبور WebRTC از تونل، DNS از طریق HTTPS)
- **ردیاب شبکه** (فقط ویندوز): نقشه و لاگ زنده هر اتصال همراه قانونی که مسیرش را تعیین کرده؛ برای V2Ray، SSH، OpenVPN و وایرگارد
- **قانون برای هر برنامه** (فقط ویندوز): عبور از کانفیگ، بای‌پس، یا قطع کامل اینترنت برنامه از داخل ردیاب؛ با همه پروتکل‌ها
- سه حالت در ویندوز: پراکسی سیستم، برنامه به برنامه و TUN
- اشتراک، لینک، QR کد، فایل .ovpn و .conf؛ انتخاب هوشمند سرور
- ۶ زبان و تم روشن و تیره

این برنامه **سرور ندارد**؛ سرور یا اشتراک خودتان را اضافه کنید.

### دانلود
ویندوز: [**نسخه 1.2.0**](https://github.com/KEVIN-BN79/INFINIX/releases/tag/v1.2.0) · اندروید: [**نسخه 1.0.0**](https://github.com/KEVIN-BN79/INFINIX/releases/tag/v1.0.0)

| پلتفرم | فایل |
|---|---|
| ویندوز ۱۰ و ۱۱ (۶۴ و ۳۲ بیتی) | `InfinixClient-Setup-1.2.0.exe` |
| اندروید — بیشتر گوشی‌ها | `InfinixClient-1.0.0-arm64-v8a.apk` |
| اندروید — گوشی‌های قدیمی ۳۲ بیتی | `InfinixClient-1.0.0-armeabi-v7a.apk` |
| اندروید — شبیه‌ساز و کروم‌بوک | `InfinixClient-1.0.0-x86_64.apk` |

### راهنمای نصب ویندوز
1. فایل **`InfinixClient-Setup-1.2.0.exe`** را دانلود کنید.
2. اجرا کنید. اگر پیغام آبی **Windows protected your PC** آمد، روی **More info** و بعد **Run anyway** بزنید (فایل نصب هنوز امضای دیجیتال ندارد).
3. مراحل نصب را ادامه دهید؛ نسخه ۶۴ یا ۳۲ بیتی خودکار انتخاب می‌شود.
4. برنامه را باز کنید، سرور اضافه کنید (لینک، اشتراک، QR کد یا فایل .ovpn / .conf) و دکمه اتصال را بزنید.
5. حالت TUN، SSH، وایرگارد و OpenVPN به دسترسی **Administrator** نیاز دارند؛ برنامه خودش درخواست می‌کند.

برای به‌روزرسانی فقط نصب‌کننده جدید را اجرا کنید؛ سرورها و تنظیمات شما حفظ می‌شوند.

### راهنمای نصب اندروید
1. نسخه درست را انتخاب کنید: تقریباً همه گوشی‌های امروزی **`arm64-v8a`** هستند. `armeabi-v7a` فقط برای گوشی‌های خیلی قدیمی و `x86_64` برای شبیه‌ساز و کروم‌بوک است. (اگر مطمئن نیستید arm64-v8a را نصب کنید؛ اگر خطای «برنامه نصب نشد» داد، armeabi-v7a را امتحان کنید.)
2. فایل APK را روی گوشی دانلود و باز کنید.
3. وقتی اندروید پرسید، اجازه **نصب برنامه‌های ناشناس** را برای مرورگر یا فایل‌منیجر بدهید و **نصب** را بزنید.
4. برنامه را باز کنید، سرور اضافه کنید و اتصال را بزنید. بار اول درخواست **اتصال کلاینت** اندروید را تأیید کنید.
5. اختیاری: کاشی INFINIX Client را به تنظیمات سریع (Quick Settings) اضافه کنید.

حداقل نسخه: اندروید ۱۱.

</div>
