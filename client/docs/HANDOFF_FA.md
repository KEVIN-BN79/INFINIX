# وضعیت پروژه INFINIX Client — یادداشت انتقال (۱۸ نوامبر ۲۰۲۶)

این فایل برای ادامه کار روی سیستم جدید است. اول `AGENTS.md` را بخوانید، بعد این را.

## نسخه‌ها

| بخش | آخرین نسخه ساخته‌شده (در `dist/`) | نسخه سورس فعلی | وضعیت |
| --- | --- | --- | --- |
| ویندوز | **Setup-1.0.0** (۶۴ و ۳۲ بیتی در یک فایل، ۱۹ نوامبر) | 1.0.0 | ساخته شد؛ اجرای هر دو نسخه چک شد؛ **اتصال واقعی هنوز تست نشده** |
| اندروید | **1.0.0** (APK arm64 ۳۰.۵ مگ، AAB ۸۵.۳ مگ، ۲۱ نوامبر؛ با کلید debug) | 1.0.0 (versionCode 40004، targetSdk 36) | روی امولاتور و گوشی تست شد؛ همه .so ها ۱۶ کیلوبایت؛ **فقط کلید امضای Play مانده** |

## دور ۲۱ نوامبر (پایانی) — نسخه 1.0.0 و مرتب‌سازی پروژه
- نسخه اندروید = **1.0.0** هم‌خط با ویندوز 1.0.0. `versionCode` = **40004** (نباید پایین بیاید: 40003 روی گوشی‌ها نصب است؛ کد کمتر نصب نمی‌شود و Play رد می‌کند). به‌روزرسانی روی 4.0.3 کانفیگ‌ها را نگه داشت (امولاتور و گوشی).
- `dist/` فقط: `InfinixClient-Setup-1.0.0.exe`، `InfinixClient-1.0.0-{arm64-v8a,armeabi-v7a,x86_64}-debugkey.apk`، `InfinixClient-1.0.0-playstore-UNSIGNED-debugkey.aab`. سایت (`landing/`) با `sync-downloads` و build به 1.0.0 رسید.
- به Recycle Bin منتقل شد (قابل برگشت): خروجی‌های 4.0.1/4.0.3 و Setup-3.0.0، `dist/win-unpacked` و `win-ia32-unpacked`، کش‌های بیلد اندروید، `_backup_before_fix`، `Claude outputs`، `data` و `run` (داده حالت توسعه)، `run-dev.log`، و اسکریپت‌های منسوخ `tools/fetch-android-singbox.js`، `setup_portable_openvpn.js`، `verify_all.js`، `process_logo.ps1`.
- macOS (`core_darwin`) به درخواست کاربر نگه داشته شد. **کار بعدی**: همه تغییرات این دورهای اندروید (موتور OpenVPN، امنیت پروکسی محلی، پایداری) برای نسخه مک هم بررسی/اعمال شود.

## دور ۲۱ نوامبر (شب ۲) — OpenVPN روی گوشی واقعی + امنیت/پایداری اندروید
- **باگ اصلی «OpenVPN روی گوشی وصل نمی‌شود»**: OpenVPN پوشه موقت پیش‌فرض `/tmp` را چک می‌کند که روی بیشتر گوشی‌ها وجود ندارد (`Options error: --tmp-dir fails with '/tmp'`)؛ امولاتور `/tmp` دارد پس آنجا دیده نشد. حالا `--tmp-dir` و `TMPDIR` = `no_backup/openvpn`. روی گوشی Xiaomi (اندروید ۱۱، MIUI) با s1ovpn2 (UDP) تست شد: وصل، دانلود ۱ مگ، وای‌فای → موبایل ✅؛ V2Ray ✅. خطای نمایش داده‌شده حالا اولین «Options error» واقعی است.
- OpenVPN: حالت per-app (Split Tunneling) حالا روی OpenVPN هم اعمال می‌شود؛ وضعیت «reconnecting» بعد از اتصال (TUN با persist-tun می‌ماند، بدون نشت) و بعد از ۳ دقیقه ناموفق قطع؛ `--ping 10 --ping-restart 60` پیش‌فرض (کانفیگ/سرور می‌توانند عوض کنند)؛ تغییر شبکه → فرمان `network-change` (با peer-id فقط سوکت دوباره protect می‌شود، بدون peer-id اتصال مجدد)؛ پاسخ `PROTECTFD: fd` بعد از network-change درست مصرف می‌شود (قبلاً صف fd به هم می‌ریخت)؛ پروسه OpenVPN جامانده از کرش قبلی بسته می‌شود.
- شبکه زیرین کلاینت: قبلاً هر شبکه‌ای که در دسترس می‌آمد underlying می‌شد (با وای‌فای و موبایل هم‌زمان ممکن بود اشتباه باشد). حالا اندروید ۱۲+: `registerBestMatchingNetworkCallback` (بهترین شبکه غیر کلاینت)؛ اندروید ۱۱: اولین شبکه غیر کلاینت و در صورت قطع، شبکه دیگر. (`registerDefaultNetworkCallback` قابل استفاده نیست: بعد از وصل شدن خود کلاینت را گزارش می‌کند.)
- **امنیت — پروکسی محلی**: پورت‌های `127.0.0.1:20807/20808` (Xray و sing-box) و SOCKS محلی SSH بدون رمز بودند؛ هر برنامه دیگری روی گوشی می‌توانست از آن‌ها برای رسیدن به سرور کلاینت، پیدا کردن IP آن یا دور زدن Split Tunneling استفاده کند. حالا هر اتصال یک نام کاربری/رمز تصادفی دارد (inbound های Xray/sing-box، فایل hev، probe داخلی با Proxy-Authorization، SOCKS5 محلی SSH با RFC 1929). تست: بدون رمز → `407` / `05 ff`؛ V2Ray با Xray و دانلود ۱ مگ ✅؛ sing-box با users تست شد (`check` + 407).
- **امنیت — ساب‌سکریپشن**: (۱) هر اتصال (شامل redirect و جواب DNS) اگر به loopback/link-local برسد رد می‌شود (قبلاً redirect به 127.0.0.1 چک نمی‌شد). (۲) TrustManager «همه را قبول کن» برای ساب با IP و گواهی self-signed حذف شد — Google Play این را «Unsafe X509TrustManager» علامت می‌زند. جایگزین: trust-on-first-use؛ اولین گواهی (SHA-256) ذخیره می‌شود و دفعه‌های بعد باید همان باشد.
- پایداری: زمان «محافظت‌شده» بعد از اولین reconnect (SSH) دیگر متوقف نمی‌شود؛ thread کال‌بک WireGuard در پایان سرویس بسته می‌شود؛ خط اشتباه `wireGuard.stop()` در حلقه reconnect SSH حذف شد؛ فایل hev (رمز جلسه) با stop پاک می‌شود. در build دیباگ لاگ برنامه در logcat هم هست.
- حجم: APK arm64 ۳۰٫۴۹ مگ (قبل ۳۰٫۴۸)، AAB ۸۵٫۳ مگ، صفر کتابخانه BAD.
- SSH با سرور تست محلی (ssh2، ‏10.0.2.2:2222) روی امولاتور: ورود، Xray از طریق SOCKS محلیِ رمزدار، دانلود ۱ مگ ✅؛ SOCKS محلی SSH بدون رمز → `05 ff` ✅. WireGuard تغییر رفتاری ندارد (فقط بسته شدن thread).

## دور ۲۱ نوامبر (شب) — لاگ و کندی در استفاده طولانی
- لاگ‌ها از اندروید دسته‌ای به WebView می‌روند (حداکثر ۴ پیام در ثانیه، ۲۰۰ خط در هر دسته) نه یک پیام برای هر خط. جعبه لاگ فقط وقتی تب Logs باز است و حداکثر ~۳ بار در ثانیه دوباره کشیده می‌شود (قبلاً با هر خط، حتی روی تب‌های دیگر، ۱۵۰۰ خط بازنویسی می‌شد).
- **علت اصلی داغی/کندی**: انیمیشن‌های بی‌پایان صفحه اصلی (glow، حلقه‌های SVG چرخان) وقتی برنامه باز و وصل بود ~۸۹٪ یک هسته CPU را روی رندر WebView مصرف می‌کردند. حالا ۶ ثانیه بعد از هر تغییر وضعیت روی همان فریم متوقف می‌شوند (`motion-settled` در app.js/styles.css)؛ حالت‌های در حال اتصال همچنان متحرک‌اند؛ لمس دکمه دوباره فعالشان می‌کند. نتیجه روی امولاتور: ۸۹٪ → ~۵٪. این تغییر در رابط مشترک است، پس نسخه ویندوز هم از آن سود می‌برد (Setup ویندوز دوباره ساخته نشده).
- `UsageTracker` یک نمونه مشترک است (`UsageTracker.get`)؛ قبلاً صفحه آمار مصرف عدد قدیمی نشان می‌داد.
- تست طولانی: ۱۰ اتصال مجدد + ~۴۰ مگ ترافیک → حافظه برنامه ۱۸۲ → ۱۸۴ مگ (بدون نشت)، لاگ‌ها محدود ماندند، CPU در پس‌زمینه ~۰.۸٪.

## دور ۲۱ نوامبر — «وصل می‌شود ولی کروم/اپ‌ها چیزی باز نمی‌کنند» (اندروید)
- علت: تونل یک آدرس/مسیر IPv6 جعلی داشت؛ کروم IPv6 را ترجیح می‌داد، hev اتصال TCP را می‌پذیرفت و Xray آن را می‌بست، پس کروم هرگز به IPv4 برنمی‌گشت. حالا تونل فقط IPv4 است و اندروید خودش IPv6 را مسدود می‌کند (VpnService.Builder#allowFamily) — بدون نشت و با برگشت فوری به IPv4. برای V2Ray، SSH و OpenVPN.
- WireGuard با کتابخانه رسمی `com.wireguard.android:tunnel` (wireguard-go) در پروسه جدا `:wireguard` (WgHostService) — دو runtime زبان Go (Xray و wireguard-go) در یک پروسه برنامه را می‌کشتند.
- Google Maven از این شبکه 404 می‌دهد؛ androidx.annotation/collection روی نسخه‌های کش‌شده پین شدند (build.gradle.kts).
- تست با کروم (YouTube و Twitch): V2Ray ✅، SSH (سرور محلی) ✅، OpenVPN TCP (کلاینت Gate، کره) ✅. WireGuard و OpenVPN کاربر (هر دو UDP) تست نشدند چون اینترنت این کامپیوتر از تونل SSH برنامه ویندوز می‌گذرد و UDP رد نمی‌شود.
- **هسته sing-box در اندروید**: فایل اجرایی رسمی sing-box 1.14.4 (Android arm64/arm/amd64) با `node tools/fetch-android-singbox.js` دانلود و با SHA-256 گیت‌هاب چک می‌شود و در `jniLibs/<abi>/libsingbox.so` قرار می‌گیرد (`useLegacyPackaging = true` تا در nativeLibraryDir قابل اجرا باشد؛ APK/AAB حدود ۷۵ مگابایت بزرگ‌تر). CoreEngine آن را به‌صورت پروسه فرزند با `ConfigBuilder.buildSingboxProcessConfig` اجرا می‌کند و hev همان SOCKS را به TUN وصل می‌کند. کانفیگ‌هایی که sing-box پشتیبانی نمی‌کند (`singboxSupports`: xhttp، tcp+http header، ML-KEM، SSH/WireGuard) خودکار با Xray وصل می‌شوند و در لاگ ثبت می‌شود. تعویض هسته وسط اتصال = اتصال دوباره با هسته جدید (~۱ ثانیه). با سرور Shadowsocks محلی: sing-box ✅، Xray ✅، تعویض رفت و برگشت ✅ (کروم: YouTube/Twitch/Google).
- ساب کاربر روی هر دو هسته: روی Xray هر ۱۰ کانفیگ وصل شدند و یوتیوب/توییچ باز شد. کانفیگ‌های TCP/TTL از این شبکه وصل نمی‌شوند (روی xray.exe ویندوز هم همین است) و برنامه خودکار به HTU آلمان می‌رود. کانفیگ‌های HTU این ساب هم sing-box پشتیبانی نمی‌کند و با Xray وصل می‌شوند.
- **باگ SSH رفع شد**: JSch روی اندروید بدون Bouncy Castle کلید میزبان `ssh-ed25519` (پیش‌فرض OpenSSH جدید) را نمی‌شناخت و با «Algorithm negotiation fail» وصل نمی‌شد. `org.bouncycastle:bcprov-jdk18on:1.80` اضافه شد و تست شد (سرور ssh2 محلی، کروم ✅).
- **دور حجم/پایداری (۲۱ نوامبر عصر)**: geoip/geosite با `tools/trim-geodat.js` به دسته‌های استفاده‌شده (private, ir / private, category-ir) کم شد (۲۷ مگ → ۴۳ کیلوبایت؛ نصب‌های قبلی یک بار جایگزین می‌شوند مگر کاربر «به‌روزرسانی قوانین» زده باشد). منابع picnic بانسی‌کسل حذف شد. APK arm64 از ۵۲.۹ به ۴۴.۷ مگ رسید. پین کلید SSH حالا نوع کلید را هم ذخیره می‌کند؛ پین‌های قدیمی اول ترتیب قدیم و بعد لیست کامل را امتحان می‌کنند. sing-box: کانفیگ بعد از اجرا از دیسک پاک می‌شود، پروسه نیمه‌کاره کشته می‌شود، پروسه جامانده از کرش قبل از اجرا بسته می‌شود. لاگ و ترافیک وقتی برنامه در پس‌زمینه است به WebView فرستاده نمی‌شوند (هنگ موقع برگشت). WebView metrics خاموش. `tools/check-elf-align.js` برای شرط ۱۶ کیلوبایتی گوگل‌پلی.
- **sing-box اندروید حالا از سورس رسمی ساخته می‌شود**: `tools/build-android-singbox.ps1 -Go <go.exe> -Ndk <ndk>` (سورس از Go module proxy با تأیید sum.golang.org، NDK r30، تگ‌ها `with_quic,with_utls`، `-z max-page-size=16384`). ۸۰ → ۳۶ مگ برای هر ABI و هم‌ترازی ۱۶ کیلوبایت ✅. `tools/fetch-android-singbox.js` (باینری رسمی، ۴ کیلوبایت) دیگر استفاده نشود. ابزارهای این کامپیوتر: `C:\gotool\go` (Go 1.27.4) و `C:\ndk\android-ndk-r30`. APK arm64 نهایی: ۳۲.۸ مگ.
- ~~مانع انتشار در Play: `libovpn3.so` (tim06) با هم‌ترازی ۴ کیلوبایت~~ → **رفع شد (پایین را ببینید)**.
- **موتور OpenVPN جدید اندروید (۲۱ نوامبر)**: کتابخانه `io.github.tim06:openvpn` (OpenVPN3، سورس ناموجود، AGPLv3) حذف شد (وابستگی gradle، سرویس manifest، قوانین proguard). جایگزین: **OpenVPN 2.6.23 رسمی** + mbedTLS 3.6.8 (LTS) + LZ4 1.10.0 + LZO 2.10، ساخته‌شده از سورس با `powershell -File tools/build-android-openvpn.ps1 -Ndk C:\ndk\android-ndk-r30` (مستقیم با clang خود NDK، بدون cmake/autotools؛ `config.h` دست‌نویس در `tools/android-openvpn/`؛ همه دانلودها با SHA-256 پین‌شده چک می‌شوند و هش OpenVPN از دو مبدأ github و swupdate.openvpn.org یکسان بود). خروجی: `jniLibs/<abi>/libovpnexec.so` (~۱٫۲ مگ برای هر ABI، arm64/armv7/x86_64، `-z max-page-size=16384`) که مثل `libsingbox.so` از nativeLibraryDir به‌صورت پروسه فرزند اجرا می‌شود.
  - `OpenVpnEngine.kt` بازنویسی شد: کنترل با management interface روی سوکت یونیکس خصوصی (`no_backup/openvpn/mgmt-<n>.sock`)، حالت TARGET_ANDROID: OpenVPN درخواست IFCONFIG/ROUTE/DNSSERVER/OPENTUN می‌فرستد، برنامه TUN را با VpnService می‌سازد و fd را با SCM_RIGHTS پس می‌دهد؛ سوکت سرور با PROTECTFD → `protect()`. کانفیگ از stdin داده می‌شود (روی دیسک نمی‌رود)، نام کاربری/پسورد فقط از management (نه دیسک و نه خط فرمان). مسیرهایی که OpenVPN با gateway جعلی `127.100.103.119` («127.d.g.w» = شبکه فیزیکی) می‌فرستد داخل تونل اضافه نمی‌شوند.
  - حفظ رفتار قبلی: فیلتر دستورها + `OpenVpnEngine.BLOCKED_DIRECTIVES` (گسترش یافت: config، daemon، syslog، engine/providers، pkcs11-*، management-* و...؛ `SecureStorage` همان را هنگام import هم اعمال می‌کند)، ارجاع فایل خارجی (ca/cert/key… با مسیر) حذف می‌شود، `data-ciphers AES-256-GCM:AES-128-GCM:CHACHA20-POLY1305:AES-256-CBC:AES-128-CBC` + cipher خود کانفیگ (fallback برای سرورهای قدیمی بدون NCP)، `allow-compression asym`، `persist-tun` (بدون نشت هنگام reconnect)، فقط IPv4 (`pull-filter ignore` برای ifconfig-ipv6/route-ipv6 و IFCONFIG6/ROUTE6 نادیده)، خطاهای چندزبانه `Msg.t` (ovpnAuthFailed، ovpnNeedsCreds، ovpnKeyEncrypted، ovpnConnectTimeout ۶۰ ثانیه، ovpnClosedUnexpected، tunCreateFailed)، لغو با زدن دوباره دکمه (stop → `signal SIGTERM` → destroy)، آمار ترافیک از `bytecount 1`. BF-CBC در mbedTLS 3 نیست (کانفیگ‌های خیلی قدیمی BF-CBC وصل نمی‌شوند).
  - تست روی امولاتور (debug و release): «S1 OpenVPN» (UDP، AES-256-GCM) ✅ — DNS، دانلود ۱ مگ از adb shell، IPv6 مسدود، کروم YouTube/Twitch؛ کلاینت Gate ژاپن TCP (AES-128-CBC + SHA1، net30) ✅ — IP ژاپن، کروم YouTube/Twitch. (دانلود خام با nc از کلاینت Gate گاهی ناقص/400 بود — سمت سرور رایگان؛ OpenVPN هیچ خطا/ری‌استارتی نداشت.) قطع اتصال و لغو حین اتصال: پروسه و tun0 فوراً بسته می‌شوند.
  - `node tools/check-elf-align.js` روی AAB: **صفر کتابخانه BAD**. در build دیباگ لاگ برنامه در logcat هم هست (`adb logcat -s InfinixClient`).
  - **مجوز**: OpenVPN 2 = GPLv2 (با استثنای لینک OpenSSL)، LZO = GPLv2+، mbedTLS = Apache-2.0، LZ4 lib = BSD-2. چون باینری GPL منتشر می‌شود، باید سورس متناظر در دسترس باشد: سورس‌های رسمی بدون تغییر + `tools/build-android-openvpn.ps1` و `tools/android-openvpn/config.h` (پیشنهاد: لینک دانلود سورس + متن GPLv2 در صفحه About/Play listing). برنامه آن را به‌صورت پروسه جدا اجرا می‌کند (لینک نمی‌شود)، که برای کد خود برنامه «aggregate» محسوب می‌شود.
- خروجی‌ها: `dist/InfinixClient-4.0.3-{arm64-v8a,armeabi-v7a,x86_64}-debugkey.apk` و `dist/InfinixClient-4.0.3-playstore-UNSIGNED-debugkey.aab` (هنوز با کلید debug امضا شده‌اند).

## دور ۲۰ نوامبر (ظهر) — لغو اتصال در حین وصل شدن (Setup-1.0.0 دوباره ساخته شد)
- زدن دوباره دکمه در حالت «در حال اتصال» اتصال را لغو می‌کند؛ تعویض پروتکل یا انتخاب کانفیگ دیگر هم اول تلاش قبلی را لغو می‌کند. UI فوراً آزاد می‌شود (connectSeq در app.js).
- main.js: هر درخواست اتصال شماره نسل دارد؛ قطع توسط کاربر (دکمه، Tray، میانبر) تلاش جاری را باطل می‌کند و اگر تلاش باطل‌شده باز هم تمام شد (مثلاً پروکسی سیستم را روشن کرده بود) بلافاصله برگردانده می‌شود. WireGuard منتظر handshake نمی‌ماند.
- چون رابط کاربری مشترک است، اندروید هم بعد از ساخت بعدی همین رفتار را می‌گیرد (سمت native از قبل لغو را پشتیبانی می‌کند).

## دور ۲۰ نوامبر — تست واقعی همه نوع کلاینت روی اندروید + Setup-1.0.0 جدید
- SSH: سرورهایی که فقط keyboard-interactive دارند (اول یک دور بدون سؤال، بعد Password:) حالا درست لاگین می‌شوند.
- «SSH وصل شد ولی هیچی باز نشد»: DNS روی پورت 53 از سرورهای SSH که فقط پورت وب را فوروارد می‌کنند رد می‌شد. حالا DNS داخلی از DNS-over-HTTPS (443) می‌رود — اندروید (Xray) و ویندوز (sing-box). با یک سرور SSH آزمایشی محلی بازتولید و رفع شد.
- OpenVPN اندروید: سرورهای با cipher CBC (AES-128/256-CBC) بلافاصله قطع می‌شدند (`bad cipher for data channel use`) → `enableNonPreferredDCAlgorithms`. اگر کاربر نام کاربری/پسورد داده ولی کانفیگ `auth-user-pass` ندارد، اضافه می‌شود. با کلاینت Gate تست شد (IP ژاپن).
- V2Ray: ۲۰ اتصال پشت‌سرهم بدون خطا؛ DNS و HTTP واقعی از داخل تونل تست شد.
- ویندوز: اتصال‌های هم‌زمان (دکمه، Tray، میانبر) پشت سر هم اجرا می‌شوند.
- WireGuard: سرور واقعی برای تست در دسترس نبود (Docker و WSL روی این سیستم کار نمی‌کنند).

## دور ۱۹ نوامبر (شب) — اندروید 4.0.3 (versionCode 40003)، آماده‌سازی Google Play
- باگ اصلی «هیچ کلاینتی وصل نمی‌شود»: تلاش‌های اتصال هم‌زمان اجرا می‌شدند و هسته هم را می‌بستند + کرش ForegroundServiceDidNotStartInTimeException. حالا یک تلاش در هر لحظه (Mutex + شماره نسل) و stopSelf(startId).
- SSH: پسورد فقط یک بار ارسال می‌شود (خطای واضح به‌جای Too many authentication failures)؛ تغییر هاست/پورت اکانت بدون پسورد جدید ممنوع (ویندوز و اندروید).
- Play: اتصال بدون رمزنگاری (VLESS بدون TLS/Reality/ML-KEM، Shadowsocks none) در اندروید مسدود است؛ صفحه حریم خصوصی داخل تنظیمات + `docs/play/privacy-policy.html` (ایمیل تماس `CONTACT_EMAIL` باید جایگزین شود).
- امضای Release از `android/keystore.properties` (storeFile, storePassword, keyAlias, keyPassword). بدون آن با کلید debug امضا می‌شود و برای Play قابل آپلود نیست. `dist/InfinixClient-4.0.3-playstore-UNSIGNED-debugkey.aab` فقط برای تست است.
- Release با R8 روی امولاتور تست شد: وارد کردن لینک، اتصال، IP آلمان.

## دور ۱۹ نوامبر (عصر) — ویندوز: امنیت / پرفورمنس / پایداری (Setup-1.0.0 دوباره ساخته شد)
- Electron 45.4.1 (۳۲ بیتی 43.8.12) + Electron Fuses: RunAsNode، NODE_OPTIONS و --inspect خاموش؛ asar integrity و onlyLoadAppFromAsar روشن (تست شد).
- `INFINIX_DATA_DIR` فقط در حالت توسعه؛ Relaunch as admin بدون ساختن رشته PowerShell از مسیرها.
- لاگ‌ها حداکثر ۱۵۰۰ خط و رندر یک‌بار در هر فریم؛ وقتی پنجره در Tray است آپدیت‌های ثانیه‌ای ارسال نمی‌شود و backgroundThrottling روشن است.
- هسته‌های sing-box/Xray جامانده از کرش قبلی هنگام اجرا بسته می‌شوند (فقط از پوشه خود برنامه).
- همه پیغام‌ها از `src/renderer/messages.json` به ۶ زبان.

## دور ۱۹ نوامبر — اندروید (روی امولاتور تست شد، نسخه هنوز 4.0.2)
- SSH Direct (JSch + SOCKS5 محلی + UDPGW، پین کردن کلید سرور TOFU) و WireGuard (خروجی WireGuard خود Xray) اضافه شد؛ هر دو از همان مسیر TUN → hev → Xray و همان قوانین ضد نشت عبور می‌کنند. رمز SSH و کلیدهای WireGuard در `tunnel_secrets.enc.json` جدا و رمزنگاری‌شده‌اند و به WebView نمی‌روند.
- نشت DNS در V2Ray رفع شد: DNS داخلی Xray تگ `dns-internal` دارد و همیشه از تونل می‌رود. کانفیگ sing-box هم بلاک IPv6 و قانون STUN گرفت.
- ابزار ساخت: Gradle 9.1 + AGP 8.13.2 + Kotlin 2.2.21 (برای JDK 25 اندروید استودیو).
- روی این سیستم جاوا نمی‌تواند سوکت محلی را در پوشه Temp بسازد (`Unable to establish loopback connection`)؛ راه‌حل: `JAVA_TOOL_OPTIONS=-Djdk.net.unixdomain.tmpdir=C:\jtmp`.
- تست باقی‌مانده: اتصال واقعی SSH / WireGuard / V2Ray با سرور واقعی و browserleaks.com.

## دور ۱۹ نوامبر (ویندوز 1.0.0)
- نصب‌کننده واحد برای ویندوز ۱۰/۱۱، ۶۴ و ۳۲ بیتی (`build-release.bat`). نسخه ۳۲ بیتی با Electron 43.8.12 (Electron 44 به بعد ۳۲ بیتی ندارد).
- هسته‌های ۳۲ بیتی هم‌نسخه ۶۴ بیتی (sing-box 1.14.4، Xray 26.10.31، OpenVPN 2.6.23-I002) با بررسی امضای دیجیتال OpenVPN/WireGuard.
- امنیت: استخراج آپدیت هسته و لیست برنامه‌ها بدون رشته shell (execFile).
- پایداری: خاموش شدن پروکسی سیستم هنگام Shutdown/Logoff ویندوز؛ بازیابی خودکار پنجره بعد از کرش؛ خطاهای غیرمنتظره دیگر برنامه را نمی‌بندند.
- OpenVPN ۳۲ بیتی بدون درایور DCO با TAP کار می‌کند.

## کارهای انجام‌شده در دور ۱۸ نوامبر

**ویندوز (3.0.1)**
- حالت TUN برای کانفیگ‌هایی که فقط با Xray کار می‌کنند (ML-KEM، TCP-HTTP، HTTPUpgrade، xhttp): قبلاً بی‌صدا پروکسی سیستمی می‌شد و WebRTC آی‌پی واقعی را لو می‌داد. حالا sing-box کارت TUN را می‌سازد و همه ترافیک را به SOCKS خود Xray می‌دهد.
- نصب‌کننده دیگر تنظیمات کاربر را پاک نمی‌کند؛ اگر برنامه وسط اتصال بسته شود پروکسی را خاموش می‌کند؛ فقط پروسه‌های پوشه خودش را می‌بندد؛ حذف برنامه برای پاک کردن تنظیمات سؤال می‌پرسد.
- `store.json` در ویندوز رمزنگاری می‌شود، ذخیره اتمیک با نسخه پشتیبان.
- سابسکریپشن: ریدایرکت HTTPS به HTTP ممنوع؛ آپدیت هسته بدون SHA-256 انجام نمی‌شود.
- نسخه ۳۲ بیتی اختیاری شد (`--with-x86`)؛ پیش‌فرض فقط x64.

**اندروید (4.0.2)**
- تست اتصال قبل از وصل شدن: ۳ تلاش با زمان بیشتر (قبلاً سرورهای سالم ML-KEM رد می‌شدند).
- سروری که کاربر انتخاب کرده دیگر به خاطر اسم شبیه «ردیف اطلاعات» رد نمی‌شود.
- پینگ تکی درست شد (همیشه Timeout نشان می‌داد).
- ضد نشت: IPv6 مسدود، پورت‌های STUN اجباری از کلاینت، در OpenVPN IPv6 داخل تونل دور ریخته می‌شود.
- ذخیره‌سازی امن: فایل خراب هرگز با تنظیمات خالی بازنویسی نمی‌شود + پشتیبان.
- لینک `vless://` از سایت‌ها فقط با تأیید کاربر اضافه می‌شود.
- کرش کاشی Quick Settings روی اندروید ۱۴+ رفع شد.
- target API 36 (الزام Google Play از ۳۱ اوت ۲۰۲۶).

## کارهای باقی‌مانده (به ترتیب)

1. **کلید امضای اندروید (keystore) را پیدا کنید و به سیستم جدید ببرید.** داخل پوشه پروژه نیست. گواهی آن: `CN=INFINIX Client, O=INFINIX, C=US` (SHA-256 `09:40:41:6A:...:83:D7:AF:76`). بدون همین کلید، آپدیت روی نسخه‌های نصب‌شده کاربران ممکن نیست و کانفیگ‌هایشان از دست می‌رود.
2. ویندوز: `npm install` ← `npm run check` ← `npm run dist:win` (نیاز به اینترنت و فضای خالی کافی).
3. اندروید: در Android Studio پلتفرم SDK 36 را نصب کنید. `android/local.properties` مسیر SDK سیستم قبلی را دارد؛ Android Studio آن را خودش درست می‌کند. سپس `./gradlew assembleRelease bundleRelease` و امضا با همان keystore.
4. تست: اتصال با کانفیگ‌های سابسکریپشن (سه نوع ML-KEM / TLS+TCP-HTTP / HTTPUpgrade)، حالت TUN با browserleaks.com/webrtc، آپدیت از نسخه قبلی و باقی ماندن کانفیگ‌ها (ویندوز و اندروید).
5. Google Play: چک‌لیست در سند «INFINIX Client — چک‌لیست انتشار در Google Play» (Claude Docs).
6. وقتی 3.0.1 و 4.0.2 تأیید شدند، پوشه `_backup_before_fix` را پاک کنید.

## سؤال باز
- در نسخه Play، اتصال VLESS بدون رمزنگاری (بدون TLS و بدون ML-KEM) فقط هشدار بدهد یا کامل مسدود شود؟

## نکته امنیتی
`data/store.json` کانفیگ‌های تستی شما را دارد (شامل UUID سرورها). اگر پروژه را با کسی به اشتراک می‌گذارید یا در گیت قرار می‌دهید، این فایل را جدا کنید.
