<p align="center"><img src="./media/infinix-dark.png" alt="Infinix" width="160"></p>

# INFINIX Panel

[English](#english) · [فارسی](#فارسی)

## Screenshots · تصاویر

| Dashboard · داشبورد | Inbounds · اینباندها |
|---|---|
| <img src="../screenshots/panel/panel-dark-dashboard.png" alt="Dashboard"> | <img src="../screenshots/panel/panel-dark-inbounds.png" alt="Inbounds"> |
| **Clients · کاربران** | **Nodes · نودها** |
| <img src="../screenshots/panel/panel-dark-clients.png" alt="Clients"> | <img src="../screenshots/panel/panel-dark-nodes.png" alt="Nodes"> |
| **Routing · مسیریابی** | **Settings · تنظیمات** |
| <img src="../screenshots/panel/panel-dark-routing.png" alt="Routing"> | <img src="../screenshots/panel/panel-dark-settings.png" alt="Settings"> |
| **Traffic map · نقشهٔ ترافیک** | **Migration · مهاجرت** |
| <img src="../screenshots/panel/panel-dark-traffic-map.png" alt="Traffic map"> | <img src="../screenshots/panel/panel-dark-migration.png" alt="Migration"> |

<details>
<summary>Light theme · تم روشن</summary>

| | |
|---|---|
| <img src="../screenshots/panel/panel-light-dashboard.png" alt="Dashboard light"> | <img src="../screenshots/panel/panel-light-inbounds.png" alt="Inbounds light"> |
| <img src="../screenshots/panel/panel-light-clients.png" alt="Clients light"> | <img src="../screenshots/panel/panel-light-nodes.png" alt="Nodes light"> |
| <img src="../screenshots/panel/panel-light-routing.png" alt="Routing light"> | <img src="../screenshots/panel/panel-light-settings.png" alt="Settings light"> |

</details>

## English

Web panel for running and managing Xray-core servers: inbounds, clients, traffic quotas, expiry dates, subscriptions, multi-node, routing, Telegram bot and REST API.

### Requirements

- 64-bit Linux server (`amd64` or `arm64`): Ubuntu, Debian, CentOS / AlmaLinux / Rocky, Fedora, Arch, openSUSE or Alpine (Ubuntu 22.04 / 24.04 or Debian 12 recommended)
- `root` access and a public IP; one free TCP port for the panel
- 1 CPU core and 512 MB RAM are enough for small setups

### Install

Run as root:

```bash
bash <(curl -Ls https://github.com/KEVIN-BN79/INFINIX/releases/download/panel/install.sh)
```

The installer:

1. installs the required packages (`curl`, `tar`, `socat`, `cron`, …);
2. downloads the latest panel build for your CPU from GitHub Releases and checks its SHA-256;
3. asks for the panel port, a username / password and a random web path, and optionally issues an SSL certificate (domain or IP, via acme.sh);
4. installs the `infinix` systemd service and the `infinix` management command.

At the end it prints the panel address, for example `https://SERVER-IP:PORT/WEB-PATH/`, with the login. The same details are saved to `/etc/infinix/install-result.env`.

**Automatic (non-interactive) install** — for scripts and cloud-init:

```bash
XUI_NONINTERACTIVE=1 XUI_SSL_MODE=none XUI_PANEL_PORT=2053 \
XUI_USERNAME=admin XUI_PASSWORD='change-me' \
bash <(curl -Ls https://github.com/KEVIN-BN79/INFINIX/releases/download/panel/install.sh)
```

| Variable | Meaning |
|---|---|
| `XUI_NONINTERACTIVE=1` | no questions (also used automatically when there is no terminal) |
| `XUI_PANEL_PORT` | panel port (random if empty) |
| `XUI_USERNAME`, `XUI_PASSWORD`, `XUI_WEB_BASE_PATH` | login and URL path (random if empty) |
| `XUI_SSL_MODE` | `none`, `ip` or `domain` |
| `XUI_DOMAIN`, `XUI_ACME_EMAIL` | needed for `XUI_SSL_MODE=domain` |
| `XUI_DB_TYPE`, `XUI_DB_DSN` | use PostgreSQL instead of the default SQLite |

### Management commands

Type `infinix` for the full menu, or use a subcommand:

| Command | What it does |
|---|---|
| `infinix` | open the management menu |
| `infinix start` / `stop` / `restart` | start, stop or restart the panel |
| `infinix restart-xray` | restart only Xray-core |
| `infinix status` | service status |
| `infinix settings` | show port, web path, login user and panel URL |
| `infinix enable` / `disable` | turn start-on-boot on or off |
| `infinix log` | panel logs |
| `infinix banlog` | Fail2ban (IP limit) ban log |
| `infinix update` | update to the latest release (users and settings are kept) |
| `infinix decoy` | set up or remove the decoy website that hides the panel |
| `infinix update-all-geofiles` | update the geoip / geosite files |
| `infinix migrateDB [file]` | convert the SQLite database `.db` ↔ `.dump` |
| `infinix install` | run the installer again |
| `infinix uninstall` | remove the panel |

The menu also has: reset username / password, reset web path, reset all settings, change port, SSL certificates (acme.sh and Cloudflare), IP limit, firewall, SSH port forwarding, PostgreSQL, BBR, geo files and speed tests.

### Update

```bash
infinix update
```

Users, inbounds and settings are kept.

### Uninstall

```bash
infinix uninstall
```

After one confirmation it stops and removes the service, the program in `/usr/local/infinix`, the database and settings in `/etc/infinix` and the `infinix` command. **Everything is deleted**: copy `/etc/infinix/infinix.db` first if you want to keep users and inbounds.

### Files

| Path | Content |
|---|---|
| `/usr/local/infinix/` | program, Xray-core, geo files |
| `/etc/infinix/infinix.db` | database (users, inbounds, settings) |
| `/etc/infinix/install-result.env` | address and login from the install (mode 600) |
| `/var/log/infinix/` | logs |
| `/usr/bin/infinix` | management command |

### Troubleshooting

- **Cannot open the panel:** open the panel port in the server's and the cloud provider's firewall, then check `infinix settings` for the exact URL (the web path is part of it).
- **Forgot the login:** `infinix` → *Reset Username & Password*.
- **Service does not start:** `infinix status` and `infinix log`.

### Build from source

`scripts/build-release.sh` (Docker) writes `release/`: `infinix-linux-<arch>.tar.gz`, its `.sha256`, the scripts and `latest.json`. Upload them to the GitHub release `panel`:

```bash
gh release upload panel release/* --repo KEVIN-BN79/INFINIX --clobber
```

Developer guide: [`CONTRIBUTING.md`](CONTRIBUTING.md).

---

<div dir="rtl">

## فارسی

پنل تحت وب برای راه‌اندازی و مدیریت سرورهای Xray-core: اینباندها، کاربران، محدودیت حجم، تاریخ انقضا، سابسکریپشن، چند سروره (نود)، مسیریابی، ربات تلگرام و REST API.

### پیش‌نیازها

- سرور لینوکس ۶۴ بیتی (`amd64` یا `arm64`): اوبونتو، دبیان، CentOS / AlmaLinux / Rocky، فدورا، آرچ، openSUSE یا Alpine (پیشنهاد: اوبونتو ۲۲.۰۴ / ۲۴.۰۴ یا دبیان ۱۲)
- دسترسی `root` و IP عمومی؛ یک پورت TCP آزاد برای پنل
- برای استفاده معمولی ۱ هسته پردازنده و ۵۱۲ مگابایت رم کافی است

### نصب

با کاربر root این دستور را اجرا کنید:

</div>

```bash
bash <(curl -Ls https://github.com/KEVIN-BN79/INFINIX/releases/download/panel/install.sh)
```

<div dir="rtl">

نصب‌کننده:

1. پکیج‌های لازم را نصب می‌کند (`curl`، `tar`، `socat`، `cron` و …)؛
2. آخرین نسخه پنل را متناسب با پردازنده سرور از GitHub Releases دانلود و هش SHA-256 آن را بررسی می‌کند؛
3. پورت پنل، نام کاربری و رمز و مسیر وب تصادفی را می‌پرسد و در صورت تمایل گواهی SSL (برای دامنه یا IP با acme.sh) می‌گیرد؛
4. سرویس systemd به نام `infinix` و دستور مدیریتی `infinix` را نصب می‌کند.

در پایان، آدرس پنل (مثلاً `https://SERVER-IP:PORT/WEB-PATH/`) و اطلاعات ورود نمایش داده می‌شود و در فایل `/etc/infinix/install-result.env` هم ذخیره می‌شود.

**نصب خودکار (بدون سؤال)** برای اسکریپت‌ها و cloud-init:

</div>

```bash
XUI_NONINTERACTIVE=1 XUI_SSL_MODE=none XUI_PANEL_PORT=2053 \
XUI_USERNAME=admin XUI_PASSWORD='change-me' \
bash <(curl -Ls https://github.com/KEVIN-BN79/INFINIX/releases/download/panel/install.sh)
```

<div dir="rtl">

| متغیر | توضیح |
|---|---|
| `XUI_NONINTERACTIVE=1` | بدون سؤال (وقتی ترمینال نباشد هم خودکار فعال می‌شود) |
| `XUI_PANEL_PORT` | پورت پنل (خالی = تصادفی) |
| `XUI_USERNAME`، `XUI_PASSWORD`، `XUI_WEB_BASE_PATH` | اطلاعات ورود و مسیر وب (خالی = تصادفی) |
| `XUI_SSL_MODE` | `none`، `ip` یا `domain` |
| `XUI_DOMAIN`، `XUI_ACME_EMAIL` | برای `XUI_SSL_MODE=domain` لازم است |
| `XUI_DB_TYPE`، `XUI_DB_DSN` | استفاده از PostgreSQL به‌جای SQLite پیش‌فرض |

### دستورهای مدیریت

دستور `infinix` منوی کامل را باز می‌کند؛ یا از زیر‌دستورها استفاده کنید:

| دستور | کار |
|---|---|
| `infinix` | باز کردن منوی مدیریت |
| `infinix start` / `stop` / `restart` | روشن، خاموش یا ری‌استارت پنل |
| `infinix restart-xray` | ری‌استارت فقط هسته Xray |
| `infinix status` | وضعیت سرویس |
| `infinix settings` | نمایش پورت، مسیر وب، نام کاربری و آدرس پنل |
| `infinix enable` / `disable` | روشن یا خاموش کردن اجرای خودکار بعد از ریبوت |
| `infinix log` | لاگ‌های پنل |
| `infinix banlog` | لاگ مسدودسازی Fail2ban (محدودیت IP) |
| `infinix update` | آپدیت به آخرین نسخه (کاربران و تنظیمات حفظ می‌شوند) |
| `infinix decoy` | ساخت یا حذف سایت پوششی که پنل را پنهان می‌کند |
| `infinix update-all-geofiles` | آپدیت فایل‌های geoip و geosite |
| `infinix migrateDB [file]` | تبدیل دیتابیس SQLite بین `.db` و `.dump` |
| `infinix install` | اجرای دوباره نصب |
| `infinix uninstall` | حذف پنل |

در منو این موارد هم هست: ریست نام کاربری و رمز، ریست مسیر وب، ریست همه تنظیمات، تغییر پورت، گواهی SSL (acme.sh و Cloudflare)، محدودیت IP، فایروال، پورت‌فورواردینگ SSH، PostgreSQL، BBR، فایل‌های geo و تست سرعت.

### آپدیت

</div>

```bash
infinix update
```

<div dir="rtl">

کاربران، اینباندها و تنظیمات حفظ می‌شوند.

### حذف

</div>

```bash
infinix uninstall
```

<div dir="rtl">

بعد از یک تأیید، سرویس، برنامه در `/usr/local/infinix`، دیتابیس و تنظیمات در `/etc/infinix` و دستور `infinix` حذف می‌شوند. **همه‌چیز پاک می‌شود**؛ اگر کاربران و اینباندها را لازم دارید، قبلش از `/etc/infinix/infinix.db` کپی بگیرید.

### مسیر فایل‌ها

| مسیر | محتوا |
|---|---|
| `/usr/local/infinix/` | برنامه، هسته Xray و فایل‌های geo |
| `/etc/infinix/infinix.db` | دیتابیس (کاربران، اینباندها، تنظیمات) |
| `/etc/infinix/install-result.env` | آدرس و اطلاعات ورود زمان نصب (دسترسی 600) |
| `/var/log/infinix/` | لاگ‌ها |
| `/usr/bin/infinix` | دستور مدیریت |

### رفع مشکل

- **پنل باز نمی‌شود:** پورت پنل را در فایروال سرور و پنل دیتاسنتر باز کنید و آدرس دقیق (همراه مسیر وب) را با `infinix settings` ببینید.
- **رمز را فراموش کرده‌اید:** `infinix` ← *Reset Username & Password*.
- **سرویس بالا نمی‌آید:** `infinix status` و `infinix log`.

</div>

---

## License

INFINIX Panel is a modified version of [3x-ui](https://github.com/MHSanaei/3x-ui) by MHSanaei and contributors, released under the GNU GPL v3 (see `LICENSE`). Anyone you give this panel to is entitled to its source code.
