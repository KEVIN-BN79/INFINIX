<p align="center"><img src="./media/infinix-dark.png" alt="Infinix" width="160"></p>

# Infinix Panel

Web panel for managing Xray-core servers: inbounds, users, traffic limits, expiry, subscriptions, Telegram bot, multi-node.

## Install

Run as root on a Linux server:

```bash
bash <(curl -Ls https://prinfinix.online/panel/install.sh)
```

Then type `infinix` on the server for the management menu.

## نصب

روی سرور لینوکس با کاربر root:

```bash
bash <(curl -Ls https://prinfinix.online/panel/install.sh)
```

بعد از نصب، دستور `infinix` منوی مدیریت را باز می‌کند.

## Build a release

`scripts/build-release.sh` (runs in Docker) writes `release/` with `infinix-linux-<arch>.tar.gz`, its `.sha256`, the scripts and `latest.json`. The Worker at prinfinix.online serves that folder under `/dl/`.

## License

Infinix is a modified version of [3x-ui](https://github.com/MHSanaei/3x-ui) by MHSanaei and contributors, released under the GNU GPL v3 (see `LICENSE`). Anyone you give this panel to is entitled to its source code.
