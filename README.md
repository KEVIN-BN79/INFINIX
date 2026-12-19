<div align="center">

<img src="client/build/icon.png" width="120" alt="INFINIX">

# ♾️ INFINIX

### پنل مدیریت سرور + کلاینت ویندوز و اندروید
### Server management panel + Windows & Android client

![Panel](https://img.shields.io/badge/Panel-3.17.1-6C5CE7?style=for-the-badge)
![Client](https://img.shields.io/badge/Client-Windows_1.2.2_%7C_Android_1.0.1-00B894?style=for-the-badge)
![Go](https://img.shields.io/badge/Go-00ADD8?style=for-the-badge&logo=go&logoColor=white)
![React](https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)
![Electron](https://img.shields.io/badge/Electron-2B2E3A?style=for-the-badge&logo=electron&logoColor=9FEAF9)
![Kotlin](https://img.shields.io/badge/Kotlin-7F52FF?style=for-the-badge&logo=kotlin&logoColor=white)
![License](https://img.shields.io/badge/Panel_License-GPL--3.0-E17055?style=for-the-badge)

**🇮🇷 [فارسی](#-فارسی)** &nbsp;·&nbsp; **🇬🇧 [English](#-english)**

</div>

<p align="center">
  <img src="screenshots/client/dark-dashboard-connected.png" width="64%" alt="INFINIX Client on Windows">
  <img src="screenshots/client/android-dark-home.png" width="22%" alt="INFINIX Client on Android">
</p>
<p align="center">
  <img src="screenshots/panel/panel-dark-dashboard.png" width="87%" alt="INFINIX Panel dashboard">
</p>

---

<div dir="rtl">

## 🇮🇷 فارسی

‏**اینفینیکس** دو بخش دارد که کنار هم کار می‌کنند: یک **پنل** برای ساخت و مدیریت سرورها و یک **کلاینت** برای وصل شدن به آن‌ها. 🚀

| 📁 پوشه | 🧩 چیست | 🛠️ فناوری |
|---|---|---|
| [`panel/‎`](panel) | 🖥️ **پنل اینفینیکس** — پنل تحت وب برای راه‌اندازی و مدیریت سرورهای Xray-core: اینباندها، کاربران، محدودیت حجم، سابسکریپشن، نودها و مسیریابی | Go و React |
| [`client/‎`](client) | 📱 **کلاینت اینفینیکس** — برنامه ویندوز و اندروید که به سرورهایی که اضافه می‌کنید وصل می‌شود (لینک، سابسکریپشن، QR، فایل کانفیگ) | Electron و Kotlin |

### 🖥️ پنل اینفینیکس

- 📊 **داشبورد** با نمایش زنده CPU، رم، ترافیک و اتصال‌ها
- 🔌 **اینباند** برای VLESS / VMess / Trojan / Shadowsocks / Hysteria2 / TUIC / WireGuard / AmneziaWG / MTProto و بیشتر، همراه REALITY و TLS
- 👥 **کاربران** با محدودیت حجم، تاریخ انقضا، محدودیت IP و لینک سابسکریپشن اختصاصی (Raw، JSON، Clash)
- 🌐 **چند سروره:** یک پنل اصلی، چندین نود را مدیریت می‌کند
- 🔐 **OpenVPN و L2TP/IPsec داخلی:** نام کاربری اختصاصی، محدودیت حجم و انقضا، لیست صفحه‌بندی‌شده و خروجی جدا برای هر کاربر (هر اوت‌باند یا از طریق یکی از اینباندهای V2Ray)
- 🛒 **فروشگاه تلگرام:** پلن‌ها (V2Ray، OpenVPN، L2TP یا همه با هم) و اطلاعات پرداخت (کارت به کارت و تتر) را تعریف می‌کنید؛ کاربر در ربات خرید می‌کند و رسید می‌فرستد و بعد از تأیید ادمین (در تلگرام یا دیسکورد) کانفیگ خودکار ساخته و ارسال می‌شود ✅
- 🤖 **ربات تلگرام** با ۱۴ زبان که هر کاربر خودش انتخاب می‌کند (`/lang`)؛ نام، بیو و عکس ربات از داخل پنل قابل تغییر است
- 💬 **ربات دیسکورد** سفارش‌های فروشگاه را نمایش و تأیید می‌کند؛ دیسکورد و ویچت سفارش‌های جدید را اطلاع می‌دهند
- 📖 **راهنمای داخلی** با توضیح همه بخش‌ها به هر ۱۴ زبان
- 🧭 مسیریابی، اوت‌باند، 💾 بکاپ (همراه اطلاعات فروشگاه و OpenVPN/L2TP)، REST API و ۱۴ زبان

#### 🆕 تازه در 3.17

- 🎨 **ظاهر جدید:** نوار کناری، ورود، داشبورد، کلاینت‌ها، فروشگاه، مهاجرت و صفحه‌های OpenVPN و L2TP از نو طراحی شده‌اند؛ تم روشن، تیره و تیره فوق‌العاده، روی کامپیوتر و موبایل
- 🔤 **فونت وزیرمتن بولد** در همه زبان‌ها و همه صفحه‌های پنل، ورود و سابسکریپشن
- 🗺️ **نقشهٔ زندهٔ ترافیک:** از اینباند تا این سرور و سرورهای مقصد، با سرعت لحظه‌ای در هر دو جهت و نام پرمصرف‌ترین کلاینت‌ها؛ جدول ترافیک زنده با یک دکمه پاک می‌شود
- 🚚 **مهاجرت به سرور جدید:** اطلاع به مشتری‌ها، بکاپ کامل، وارد کردن در سرور جدید و بازگشایی فروش، مرحله به مرحله
- ❄️ **بررسی فیلتر و فریز خودکار:** اگر سرور از کشور انتخابی بسته باشد، زمان و حجم کاربران فریز و بعداً برگردانده می‌شود
- 🧑‍💼 **ادمین فروش و چت پشتیبانی:** حسابی که فقط فروشگاه را می‌بیند؛ تأیید سفارش در پنل، تلگرام یا دیسکورد و پاسخ به مشتری در ربات
- 🧹 **پاک کردن تاریخچه سفارش‌ها** با یک دکمه؛ سفارش‌های در انتظار و ناتمام دست نمی‌خورند
- 🛡️ **پایداری بیشتر:** رفع قفل شدن پنل وقتی حجم یا زمان یک کلاینت درست هنگام اعمال تنظیمات تمام می‌شد؛ کلاینتی که هم‌زمان روی Trojan و Shadowsocks-2022 باشد دیگر Xray را از کار نمی‌اندازد
- 🇮🇷 **سایت‌های داخلی بدون پروکسی** با همان لینک ساب معمولی، بدون مصرف ترافیک سرور
- 🕶️ **سایت پوششی:** با `infinix decoy` پنل پشت یک سایت معمولی روی دامنهٔ خودتان پنهان می‌شود
- 🔁 **هماهنگی خودکار با Nginx:** با تغییر مسیر، پورت یا گواهی پنل (از منو یا تنظیمات)، سایت پوششی و کانفیگ Nginx خودتان به‌روز می‌شود و آدرس درست نمایش داده می‌شود
- 📖 **راهنمای پنل** برای همه این قابلیت‌ها به‌روز شده است

#### ⚡ نصب (سرور لینوکس، با کاربر root)

</div>

```bash
bash <(curl -Ls https://github.com/KEVIN-BN79/INFINIX/releases/download/panel/install.sh)
```

<div dir="rtl">

در پایان نصب، آدرس پنل و اطلاعات ورود نمایش داده می‌شود (در `/etc/infinix/install-result.env` هم ذخیره می‌شود). بعد از آن پنل را با دستور `infinix` مدیریت کنید:

| ⌨️ دستور | 🎯 کار |
|---|---|
| `infinix‎` | منوی مدیریت (پورت، رمز، SSL، فایروال، BBR و …) |
| `infinix start / stop / restart / status‎` | کنترل سرویس |
| `infinix settings‎` | نمایش آدرس پنل، پورت و نام کاربری |
| `infinix log‎` | لاگ‌های پنل |
| `infinix update‎` | آپدیت به آخرین نسخه، اطلاعات حفظ می‌شود |
| `infinix decoy‎` | ساخت یا حذف سایت پوششی |
| `infinix uninstall‎` | ⚠️ حذف پنل **همراه دیتابیس** |

📘 راهنمای کامل نصب، نصب خودکار و همه دستورها: [`panel/README.md`](panel/README.md)

<p align="center">
  <img src="screenshots/panel/panel-dark-traffic-map.png" width="98%" alt="نقشهٔ زندهٔ ترافیک">
  <img src="screenshots/panel/panel-fa-dashboard.png" width="49%" alt="داشبورد فارسی">
  <img src="screenshots/panel/panel-fa-help.png" width="49%" alt="راهنمای پنل">
  <img src="screenshots/panel/panel-dark-nodes.png" width="49%" alt="نودها">
  <img src="screenshots/panel/panel-light-dashboard.png" width="49%" alt="داشبورد">
  <img src="screenshots/panel/panel-light-shop.png" width="49%" alt="فروشگاه تلگرام">
  <img src="screenshots/panel/panel-dark-openvpn.png" width="49%" alt="سرور OpenVPN">
</p>

### 📱 کلاینت اینفینیکس

- 🔀 **چهار نوع اتصال در یک برنامه:** V2Ray (شامل VLESS، VMess، Trojan، Shadowsocks و REALITY)، OpenVPN، SSH (با UDPGW) و وایرگارد
- ⚙️ **دو هسته:** Xray-core و sing-box
- 🧱 **حالت‌ها:** پروکسی سیستم، برنامه‌به‌برنامه و تانل کامل (TUN)
- 🛑 کیل‌سوییچ، 🔄 اتصال مجدد خودکار، 🎯 انتخاب هوشمند سرور بر اساس پینگ
- 🇮🇷 بای‌پس سایت‌های داخلی، 🔒 بدون نشت IP و DNS و WebRTC
- 📷 سابسکریپشن، اسکن QR، 🌗 تم روشن و تیره، 🌍 ۶ زبان

> 💡 کلاینت سرور ندارد: از سرورهای خودتان (مثلاً ساخته‌شده با پنل اینفینیکس) یا سابسکریپشن ارائه‌دهنده‌تان استفاده کنید.

#### تازه در اندروید 1.0.1

- هنگام قطعی اینترنت یا تونل، اعلان نمایش داده می‌شود و برنامه برای اتصال مجدد به همان کانفیگ تلاش می‌کند.
- ترافیک برنامه‌های تحت پوشش تونل هنگام اتصال مجدد مسدود می‌ماند. مسیریابی WebRTC/STUN و کنترل IPv6 هم بهبود یافته‌اند.
- برای حفظ کانفیگ‌ها، APK متناسب با گوشی را روی نسخه امضاشده ۱.۰.۰ نصب کنید و برنامه را حذف نکنید.

#### 🆕 تازه در 1.2.2 (فقط ویندوز): رفتار درست هنگام قطعی

- ⚡ جدا شدن کابل LAN یا Wi‑Fi فوری نشان داده می‌شود؛ مودم بی‌اینترنت یا سرور خاموش در چند ثانیه
- 🛑 با قطع اینترنت یا کانفیگ، ترافیک کلاینت مسدود می‌شود و برنامه تا وصل شدن دوباره، قطع دستی یا انتخاب کانفیگ دیگر تلاش می‌کند
- 🔎 ردیاب روان‌تر: مصرف زنده برنامه‌ها با هر دو هسته، تغییر مسیر بدون قطع اتصال، و اتصال‌های خود کلاینت دیگر در لیست نیستند

#### 📡 از نسخه 1.2.1 (فقط ویندوز): تشخیص قطع اینترنت

- 📡 بدون اینترنت دیگر «متصل» نشان داده نمی‌شود؛ برنامه می‌گوید اینترنت وصل نیست
- 🔔 اگر وسط کار اینترنت قطع شود، وضعیت به «در حال اتصال» می‌رود و پیام داخل برنامه و نوتیفیکیشن می‌آید؛ با برگشتن اینترنت خودکار ادامه می‌دهد
- 🌐 برای همه پروتکل‌ها: V2Ray، SSH، OpenVPN و وایرگارد

#### 🎛️ از نسخه 1.2.0 (فقط ویندوز): قانون برای هر برنامه

> 🪟 **فقط نسخه ویندوز:** این امکانات در اندروید و نسخه‌های دیگر وجود ندارند.

در صفحه ردیاب روی نام هر برنامه بزنید و مسیر آن را انتخاب کنید:

- 🟣 **از کانفیگ:** ترافیک برنامه همیشه از سرور شما رد می‌شود
- 🟢 **بای‌پس:** برنامه مستقیم و با اینترنت خودتان وصل می‌شود
- 🔴 **مسدود:** اینترنت برنامه قطع می‌شود؛ با دسترسی مدیر، فایروال ویندوز آن را حتی وقتی کلاینت بسته است نگه می‌دارد
- 🔁 برنامه مسدود همیشه در لیست می‌ماند، حتی بعد از «پاک کردن» یا باز کردن مجدد کلاینت، تا هر وقت خواستید آزادش کنید
- 🌐 **همه پروتکل‌ها:** قانون برنامه‌ها و بای‌پس ایران حالا با **OpenVPN** و **وایرگارد** هم کار می‌کند
- 🛑 **کیل‌سوییچ برای همه پروتکل‌ها:** اگر تونل قطع شود، هیچ برنامه‌ای بدون آن به اینترنت وصل نمی‌شود؛ با «قطع اتصال» آزاد می‌شود
- 🧭 **ردیاب برای همه پروتکل‌ها:** حالا علاوه بر V2Ray، اتصال‌های **OpenVPN**، **وایرگارد** و **SSH** هم نمایش داده می‌شوند

> اگر یک کانفیگ OpenVPN یا وایرگارد با موتور داخلی کار نکند، موتور رسمی استفاده می‌شود و آنجا بای‌پس در دسترس نیست. در حالت پروکسی سیستم، «از کانفیگ» و «بای‌پس» فقط برای برنامه‌هایی است که از پروکسی ویندوز استفاده می‌کنند؛ برای همه برنامه‌ها TUN را روشن کنید.

<p align="center">
  <img src="screenshots/client/dark-trace-rules-fa.png" width="49%" alt="قانون برای هر برنامه">
  <img src="screenshots/client/dark-trace-openvpn.png" width="49%" alt="ردیاب برای OpenVPN">
</p>

#### 🧭 ردیاب شبکه (از نسخه 1.1.0، فقط ویندوز)

> 🪟 **فقط نسخه ویندوز:** ردیاب شبکه و بهبودهای نسخه 1.1.0 فقط به برنامه ویندوز اضافه شده‌اند و در اندروید و نسخه‌های دیگر وجود ندارند.

صفحه **ردیاب** زنده نشان می‌دهد هر برنامه به کجا وصل می‌شود، از چه مسیری می‌رود و **کدام قانون** آن مسیر را انتخاب کرده است.

- 🗺️ **نقشه متحرک** اتصال‌ها: از برنامه تا قانون و مقصد
- 🚦 **مسیر هر اتصال:** پروکسی، مستقیم، مسدود یا DNS
- 🌍 **نوع قانون:** جغرافیایی (مثل IR)، دامنه، برنامه، شبکه محلی، مسدودی IPv6، محافظ نشت UDP و پیش‌فرض
- 📋 **لاگ زنده** با زمان، برنامه، مقصد، قانون و حجم؛ همراه فیلتر، جستجو و دکمه توقف
- 🔒 اطلاعات فقط روی سیستم خودتان می‌ماند و ردیاب فقط وقتی صفحه‌اش باز است کار می‌کند

> جزئیات کامل با هسته sing-box نمایش داده می‌شود؛ هسته Xray فقط مقصد و مسیر را گزارش می‌کند.

🛠️ **بهبودهای دیگر:** لوگوی درست برنامه‌ها، رفع پرپر زدن بخش «برنامه‌هایی که از کلاینت استفاده می‌کنند» و لاگ سبک‌تر با مصرف کمتر CPU.

<p align="center">
  <img src="screenshots/client/dark-trace-fa.png" width="49%" alt="ردیاب شبکه">
  <img src="screenshots/client/dark-live-apps.png" width="49%" alt="برنامه‌هایی که از کلاینت استفاده می‌کنند">
</p>

#### ⬇️ دانلود (ویندوز 1.2.2 · اندروید 1.0.1)

| 💻 سیستم | 📦 فایل |
|---|---|
| 🪟 ویندوز ۱۰ و ۱۱ (۶۴ و ۳۲ بیتی) | [InfinixClient-Setup-1.2.2.exe](https://github.com/KEVIN-BN79/INFINIX/releases/download/v1.2.2/InfinixClient-Setup-1.2.2.exe) |
| 🤖 اندروید ۱۱ به بالا — بیشتر گوشی‌ها | [InfinixClient-1.0.1-arm64-v8a.apk](https://github.com/KEVIN-BN79/INFINIX/releases/download/v1.0.1/InfinixClient-1.0.1-arm64-v8a.apk) |
| 🤖 اندروید — گوشی‌های قدیمی ۳۲ بیتی | [InfinixClient-1.0.1-armeabi-v7a.apk](https://github.com/KEVIN-BN79/INFINIX/releases/download/v1.0.1/InfinixClient-1.0.1-armeabi-v7a.apk) |
| 🤖 اندروید — شبیه‌ساز و کروم‌بوک | [InfinixClient-1.0.1-x86_64.apk](https://github.com/KEVIN-BN79/INFINIX/releases/download/v1.0.1/InfinixClient-1.0.1-x86_64.apk) |

🔏 هش فایل‌ها: [ویندوز](https://github.com/KEVIN-BN79/INFINIX/releases/download/v1.2.2/SHA256SUMS.txt) · [اندروید](https://github.com/KEVIN-BN79/INFINIX/releases/download/v1.0.1/SHA256SUMS.txt) · 📂 همه فایل‌ها: [Releases](https://github.com/KEVIN-BN79/INFINIX/releases)

- 🪟 **ویندوز:** فایل نصب را اجرا کنید. هنوز امضای دیجیتال ندارد؛ اگر پیام «Windows protected your PC» آمد، *More info* و بعد *Run anyway* را بزنید.
- 🤖 **اندروید:** فایل APK را باز کنید و اجازه «نصب برنامه‌های ناشناس» را به مرورگر یا فایل‌منیجر بدهید. بار اول اتصال، درخواست اتصال اندروید را تأیید کنید.

🛠️ ساخت از سورس: [`client/docs/BUILD.md`](client/docs/BUILD.md) · [`panel/CONTRIBUTING.md`](panel/CONTRIBUTING.md)

<p align="center">
  <img src="screenshots/client/dark-dashboard-connected-fa.png" width="64%" alt="کلاینت ویندوز">
  <img src="screenshots/client/android-dark-home-fa.png" width="22%" alt="کلاینت اندروید">
</p>

### 📜 مجوز

پوشه `panel/` فورکی از [3x-ui](https://github.com/MHSanaei/3x-ui) است و تحت مجوز **GPL-3.0** منتشر می‌شود ([`panel/LICENSE`](panel/LICENSE)). کلاینت هسته‌های شخص ثالث (Xray-core، sing-box، OpenVPN، WireGuard) را با مجوز خودشان همراه دارد.

</div>

---

## 🇬🇧 English

**INFINIX** has two parts that work together: a **Panel** to run and manage servers, and a **Client** to connect to them. 🚀

| 📁 Folder | 🧩 What it is | 🛠️ Stack |
|---|---|---|
| [`panel/`](panel) | 🖥️ **INFINIX Panel** — a web panel to run and manage Xray-core servers: inbounds, clients, traffic limits, subscriptions, nodes, routing | Go, React (shadcn/ui + Ant Design) |
| [`client/`](client) | 📱 **INFINIX Client** — a desktop and mobile app that connects to servers you add (share links, subscriptions, QR codes, config files) | Electron (Windows), Kotlin (Android) |

### 🖥️ INFINIX Panel

- 📊 **Dashboard** with live CPU, RAM, traffic and connection stats
- 🔌 **Inbounds** for VLESS / VMess / Trojan / Shadowsocks / Hysteria2 / TUIC / WireGuard / AmneziaWG / MTProto and more, with REALITY and TLS
- 👥 **Clients** with traffic quota, expiry date, IP limit and per-client subscription links (raw, JSON, Clash)
- 🌐 **Multi-node:** one master panel manages many servers
- 🔐 **Built-in OpenVPN and L2TP/IPsec servers:** per-user logins, quotas and expiry, a paginated user list, and per-user exits (any outbound, or through one of your V2Ray inbounds)
- 🛒 **Telegram shop:** you define plans (V2Ray, OpenVPN, L2TP or all together) and payment details (card-to-card, USDT); users buy in the bot, send a receipt, and after an admin approves (in Telegram or Discord) the config is created and delivered automatically ✅
- 🤖 **Telegram bot in 14 languages** that each user picks for themself (`/lang`); the bot's name, bio and photo can be changed from the panel
- 💬 **Discord bot** can list and approve shop orders; Discord and WeChat announce new orders
- 📖 **Built-in Help page** explaining every panel section, in all 14 languages
- 🧭 Routing, outbounds, 💾 backups (shop and tunnel data included), REST API and 14 interface languages

#### 🆕 New in 3.17

- 🎨 **New design** for the sidebar, login, dashboard, clients, shop, migration and OpenVPN / L2TP pages; light, dark and ultra-dark, on desktop and mobile
- 🔤 **Vazirmatn Bold** in every language, on the panel, login and subscription pages
- 🗺️ **Live traffic map:** inbounds → this server → destination servers, with the current speed both ways and the busiest clients named; one button clears the live table
- 🚚 **Move to a new server:** notify customers, take a full backup, import it on the new server and reopen sales, step by step
- ❄️ **Filter check and auto freeze:** when the server is unreachable from the country you pick, client time and traffic are frozen and given back later
- 🧑‍💼 **Sales admins and support chat:** accounts that see only the shop; approve orders in the panel, Telegram or Discord, and answer customers in the bot
- 🧹 **Clear order history** with one button; waiting and unfinished orders are kept
- 🛡️ **More stable:** the panel no longer freezes when a client runs out exactly while settings are being applied, and a client on both Trojan and Shadowsocks-2022 no longer stops Xray
- 🏠 **Domestic sites without the proxy** through the normal subscription link, using no server traffic
- 🕶️ **Decoy website:** `infinix decoy` hides the panel behind an ordinary-looking site on your own domain
- 🔁 **Stays in step with Nginx:** after a change of the panel path, port or certificate (menu or settings page), the decoy website and your own Nginx configuration are updated, and the address shown is the one that works
- 📖 **The built-in Help page** covers all of the above

#### ⚡ Install (Linux server, as root)

```bash
bash <(curl -Ls https://github.com/KEVIN-BN79/INFINIX/releases/download/panel/install.sh)
```

At the end the installer prints the panel address and login (also saved in `/etc/infinix/install-result.env`). Then manage the panel with the `infinix` command:

| ⌨️ Command | 🎯 What it does |
|---|---|
| `infinix` | management menu (port, login, SSL, firewall, BBR, …) |
| `infinix start` / `stop` / `restart` / `status` | control the service |
| `infinix settings` | show the panel URL, port and login user |
| `infinix log` | panel logs |
| `infinix update` | update to the latest release, data is kept |
| `infinix decoy` | set up or remove the decoy website |
| `infinix uninstall` | ⚠️ remove the panel **and its database** |

📘 Full install guide, automatic install options and all commands: [`panel/README.md`](panel/README.md)

<p align="center">
  <img src="screenshots/panel/panel-light-traffic-map.png" width="98%" alt="Live traffic map">
  <img src="screenshots/panel/panel-dark-inbounds.png" width="49%" alt="Inbounds">
  <img src="screenshots/panel/panel-dark-clients.png" width="49%" alt="Clients">
  <img src="screenshots/panel/panel-light-routing.png" width="49%" alt="Routing">
  <img src="screenshots/panel/panel-light-settings.png" width="49%" alt="Settings">
  <img src="screenshots/panel/panel-dark-shop.png" width="49%" alt="Telegram shop">
  <img src="screenshots/panel/panel-light-openvpn.png" width="49%" alt="OpenVPN server">
  <img src="screenshots/panel/panel-light-help.png" width="49%" alt="Help guide">
  <img src="screenshots/panel/panel-light-dashboard.png" width="49%" alt="Dashboard (light)">
  <img src="screenshots/panel/panel-dark-migration.png" width="49%" alt="Migration to a new server">
  <img src="screenshots/panel/panel-dark-help.png" width="49%" alt="Help guide (dark)">
</p>

### 📱 INFINIX Client

- 🔀 **Four connection types in one app:** V2Ray (VLESS / VMess / Trojan / Shadowsocks, REALITY), OpenVPN, SSH (with UDPGW) and WireGuard
- ⚙️ **Two cores:** Xray-core and sing-box
- 🧱 **Modes:** system proxy, per-app, and full TUN tunnel
- 🛑 Kill switch, 🔄 auto-reconnect, 🎯 smart server selection by latency
- 🇮🇷 Domestic-sites bypass, 🔒 no IP / DNS / WebRTC leaks
- 📷 Subscriptions, QR import, 🌗 light & dark themes, 🌍 6 languages (English, فارسی, Русский, العربية, 中文, Türkçe)

> 💡 The client does not include servers: use your own servers (for example from INFINIX Panel) or a subscription from your provider.

#### New in Android 1.0.1

- Shows an outage notification and retries the selected configuration when the network or tunnel drops.
- Blocks traffic for apps covered by the tunnel during recovery and improves WebRTC/STUN routing and IPv6 handling.
- Install the matching APK over the signed 1.0.0 build to keep your saved configurations.

#### 🆕 New in 1.2.2 (Windows only): Outages handled properly

- ⚡ A pulled LAN cable or lost Wi‑Fi shows at once; a modem without internet or a dead server within seconds
- 🛑 When the internet or the config drops, the client's traffic is blocked and it keeps trying until it is back, you disconnect, or you choose another config
- 🔎 Smoother tracer: live usage of apps with both engines, route changes without a reconnect, and the client's own connections are no longer listed

#### 📡 Since 1.2.1 (Windows only): Internet outage notice

- 📡 Never shows "connected" without internet; the app tells you that the internet is missing
- 🔔 If the internet goes away, the status changes to "Reconnecting" with a message in the app and a notification; it continues by itself when the internet is back
- 🌐 Works with every protocol: V2Ray, SSH, OpenVPN and WireGuard

#### 🎛️ Since 1.2.0 (Windows only): Per-app rules

> 🪟 **Windows only:** these features are not in the Android app or any other version.

Select an app on the Tracer page and choose its route:

- 🟣 **Through config:** the app always uses your server
- 🟢 **Bypass:** the app connects directly with your own internet
- 🔴 **Block:** the app has no internet access; with Administrator rights, Windows Firewall keeps it blocked even while the client is closed
- 🔁 A blocked app always stays in the list, also after Clear or a restart of the client, so you can release it at any time
- 🌐 **Every protocol:** per-app rules and Bypass Iran now also work with **OpenVPN** and **WireGuard**
- 🛑 **Kill switch for every protocol:** if the tunnel drops, no app reaches the internet without it; Disconnect releases it
- 🧭 **Tracer for every protocol:** besides V2Ray it now shows **OpenVPN**, **WireGuard** and **SSH** connections

> If an OpenVPN or WireGuard config does not work with the built-in engine, the official engine is used, and Bypass is not available there. In system proxy mode, "Through config" and "Bypass" apply only to apps that use the Windows proxy; turn on TUN to cover every app.

<p align="center">
  <img src="screenshots/client/dark-trace-rules.png" width="49%" alt="Per-app rules, dark theme">
  <img src="screenshots/client/light-trace-wireguard.png" width="49%" alt="Tracer with WireGuard, light theme">
</p>

#### 🧭 Network tracer (since 1.1.0, Windows only)

> 🪟 **Windows only:** the network tracer and the other 1.1.0 changes are in the Windows app only. They are not in the Android app or any other version.

The **Tracer** page shows live where every app connects, which way the traffic goes, and **which rule** chose that route.

- 🗺️ **Animated map** of connections: app → rule → destination
- 🚦 **Route of each connection:** proxy, direct, blocked or DNS
- 🌍 **Rule type:** geo-location (for example IR), domain, app, local network, IPv6 block, UDP leak guard and default
- 📋 **Live log** with time, app, destination, rule and data used, plus filters, search and pause
- 🔒 Everything stays on your computer, and the tracer works only while its page is open

> Full details need the sing-box core; the Xray core reports only the destination and route.

🛠️ **Also improved:** correct app logos, no more flicker in "Apps using the client", and lighter logging that uses less CPU.

<p align="center">
  <img src="screenshots/client/dark-trace.png" width="49%" alt="Network tracer, dark theme">
  <img src="screenshots/client/light-trace.png" width="49%" alt="Network tracer, light theme">
</p>

#### ⬇️ Download (Windows 1.2.2 · Android 1.0.1)

| 💻 Platform | 📦 File |
|---|---|
| 🪟 Windows 10 / 11 (64 and 32-bit) | [InfinixClient-Setup-1.2.2.exe](https://github.com/KEVIN-BN79/INFINIX/releases/download/v1.2.2/InfinixClient-Setup-1.2.2.exe) |
| 🤖 Android 11+ — most phones | [InfinixClient-1.0.1-arm64-v8a.apk](https://github.com/KEVIN-BN79/INFINIX/releases/download/v1.0.1/InfinixClient-1.0.1-arm64-v8a.apk) |
| 🤖 Android 11+ — older 32-bit phones | [InfinixClient-1.0.1-armeabi-v7a.apk](https://github.com/KEVIN-BN79/INFINIX/releases/download/v1.0.1/InfinixClient-1.0.1-armeabi-v7a.apk) |
| 🤖 Android 11+ — emulators, Chromebooks | [InfinixClient-1.0.1-x86_64.apk](https://github.com/KEVIN-BN79/INFINIX/releases/download/v1.0.1/InfinixClient-1.0.1-x86_64.apk) |

🔏 Checksums: [Windows](https://github.com/KEVIN-BN79/INFINIX/releases/download/v1.2.2/SHA256SUMS.txt) · [Android](https://github.com/KEVIN-BN79/INFINIX/releases/download/v1.0.1/SHA256SUMS.txt) · 📂 All files: [Releases](https://github.com/KEVIN-BN79/INFINIX/releases)

- 🪟 **Windows:** run the installer. It is not code-signed yet: on "Windows protected your PC" choose *More info → Run anyway*.
- 🤖 **Android:** open the APK and allow "install unknown apps" for your browser or file manager. Accept the connection request the first time you connect.

🛠️ Build from source: [`client/docs/BUILD.md`](client/docs/BUILD.md) · [`panel/CONTRIBUTING.md`](panel/CONTRIBUTING.md)

<p align="center">
  <img src="screenshots/client/light-dashboard-connected.png" width="49%" alt="Light theme">
  <img src="screenshots/client/dark-servers.png" width="49%" alt="Servers">
  <img src="screenshots/client/dark-perapp.png" width="49%" alt="Per-app mode">
  <img src="screenshots/client/dark-settings.png" width="49%" alt="Settings">
</p>
<p align="center">
  <img src="screenshots/client/android-dark-servers.png" width="24%" alt="Android servers">
  <img src="screenshots/client/android-dark-apps.png" width="24%" alt="Android apps">
  <img src="screenshots/client/android-light-home.png" width="24%" alt="Android light">
  <img src="screenshots/client/android-light-connection.png" width="24%" alt="Android settings">
</p>

### 📜 License

`panel/` is a fork of [3x-ui](https://github.com/MHSanaei/3x-ui) and is licensed under **GPL-3.0** — see [`panel/LICENSE`](panel/LICENSE).
The client bundles third-party cores (Xray-core, sing-box, OpenVPN, WireGuard) under their own licenses.

<div align="center">

---

♾️ Made with ❤️ by **INFINIX**

</div>
