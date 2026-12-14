# AGENT.md — INFINIX Panel

Complete guide for AI coding agents (and humans) working on the **INFINIX Panel**, the
web control panel in [`panel/`](panel/). Read this file before changing anything.
Deeper references live next to the code:

- [`panel/CLAUDE.md`](panel/CLAUDE.md) — the short must-follow rules.
- [`panel/docs/architecture.md`](panel/docs/architecture.md) — full navigation map.
- [`panel/frontend/CLAUDE.md`](panel/frontend/CLAUDE.md) — frontend rules.
- [`panel/CONTRIBUTING.md`](panel/CONTRIBUTING.md) — setup and testing philosophy.
- [`panel/README.md`](panel/README.md) — install / operate guide for server owners.

All paths below are relative to `panel/` unless they start with `/` (server paths).

---

## 1. What the panel is

INFINIX Panel is a web panel for running and managing [Xray-core](https://github.com/XTLS/Xray-core)
servers: inbounds, clients, traffic quotas, expiry dates, subscriptions, multi-node,
routing, Telegram / Discord / WeChat bots and alerts, email alerts, a Telegram shop and a
REST + MCP API. It is a rebranded fork of 3x-ui (GPL-3.0). Current version: see
`internal/config/version` (3.17.1 at the time of writing).

The Go backend is the source of truth. It stores inbounds, clients and settings in a DB,
renders an Xray JSON config from that state, supervises the Xray child process and exposes
a REST + WebSocket API. A React SPA, built by Vite and embedded into the Go binary, is the
UI. A second, separate HTTP server hands out **subscription links** to end users.

### Processes and servers (all started from `main.go`)

| Server / process | Package                           | Purpose                                              | Default port      |
| ---------------- | --------------------------------- | ---------------------------------------------------- | ----------------- |
| Panel            | `internal/web`                    | Admin REST/WS/MCP API + embedded SPA                 | 2053              |
| Subscription     | `internal/sub`                    | Public endpoint for client configs (raw/JSON/Clash)  | `subPort` setting |
| Xray-core        | supervised by `internal/xray`     | The proxy engine; a child process                    | per inbound       |
| mtg-multi        | supervised by `internal/mtproto`  | MTProto proxy, one process per MTProto inbound       | per inbound       |
| tuic-server      | supervised by `internal/tuic`     | TUIC v5 sidecar + native Go UDP relay metering       | per inbound       |
| OpenVPN          | `internal/openvpn`                | One OpenVPN server (management socket + PKI), driven by `openvpn*` settings | `openvpnPort` (1194) |
| L2TP             | `internal/l2tp`                   | One strongSwan IKEv1 PSK + xl2tpd + pppd server, driven by `l2tp*` settings | 1701/500/4500     |

OpenVPN and L2TP are **not inbounds**. Each is a single global server switched on by
settings (`openvpnEnable`, `l2tpEnable`); its users live in the `openvpnClients` /
`l2tpClients` settings and are matched to panel clients by `service/openvpn.go` and
`service/l2tp.go`. Their traffic leaves through `openvpnOutbound` / `l2tpOutbound`
(any Xray outbound, or a V2Ray inbound via `internal/tproxy/`). Reconciled every 10 s by
`openvpn_job` / `l2tp_job`.

AmneziaWG runs **in-process** (`internal/amneziawgnet/`: amneziawg-go over a gVisor
userspace netstack) or through the kernel module (`internal/amneziawgkern/`). Its
traffic enters Xray through loopback per-peer-auth SOCKS5 inbounds.
`internal/tproxy/` sends a tunnel's TCP/UDP into a loopback Xray TPROXY inbound so the
panel's routing picks the outbound.

### Inbound protocols

`model.Protocol` (`internal/database/model/model.go`): `vmess`, `vless`, `trojan`,
`shadowsocks`, `wireguard`, `hysteria`, `http`, `mixed`, `tunnel`, `mtproto`,
`amneziawg`, `tuic`, `masque`. Pseudo-protocols that Xray does not know (for example
`amneziawg` outbounds) are rewritten into loopback SOCKS bridges at config-generation time.

### Two ideas that explain most of the complexity

1. **DB → Xray config pipeline.** Every change regenerates the Xray config and applies it,
   preferring a *hot diff* (live gRPC mutation) over a full process restart (§5.1).
2. **Runtime abstraction (multi-node).** A panel can manage remote nodes (other INFINIX
   panels). Every state-changing inbound/client operation is dispatched through
   `runtime.Runtime`, which is either `Local` (this box's Xray gRPC API) or `Remote`
   (HTTPS to a child node). This is the most important abstraction in the project (§5.2).

---

## 2. Tech stack

**Backend** — Go 1.27, module `github.com/KEVIN-BN79/INFINIX/panel/v3`.

- Gin (+ cookie sessions, gzip), GORM.
- SQLite by default (`/etc/infinix/infinix.db` on Linux; executable dir on Windows),
  PostgreSQL optional (`XUI_DB_TYPE=postgres` + `XUI_DB_DSN`). The CGo SQLite driver
  (`mattn/go-sqlite3`) needs a C compiler: `CGO_ENABLED=0` builds fail.
- robfig/cron/v3 (seconds precision) for background jobs.
- `xtls/xray-core` imported for config types and the gRPC stats/handler/router API.
- Telegram bot (`mymmrac/telego`), Discord bot (REST v10 + Gateway v10), WeChat / WeCom
  webhook notifier, SMTP email.
- i18n via `nicksnyder/go-i18n`; gopsutil, go-qrcode, gotp (TOTP 2FA).
- MCP server on the official go-sdk.

**Frontend** (`frontend/`) — React 19, shadcn/ui + Ant Design 6, Vite 8 (pinned exactly), TypeScript
strict, TanStack Query over Fetch, Zod 4, React Hook Form, react-router, uPlot, CodeMirror 6.
Node 26 (`.nvmrc`). Built into `internal/web/dist/` (gitignored) and embedded with
`go:embed`. Three HTML entries: `index.html` (panel SPA), `login.html`, `subpage.html`.
There is no legacy Go-template UI any more.

**Docs site** (`docs/`) — separate Next.js / Fumadocs site (pnpm, own CI `docs-ci.yml`).
It holds a **third** independent implementation of link / subscription generation in
`docs/lib/xray/`: check it whenever share-link or install-command output changes.

---

## 3. Request lifecycle

### 3.1 Admin API request (for example "add a client")

```
Browser (React, fetch)
  → POST {basePath}/panel/api/...
    → Gin engine (internal/web/web.go: initRouter)
      → SecurityHeaders → MaxBodyBytes (10 MiB; importDB exempt)
        → [DomainValidator if webDomain set] → gzip → sessions("infinix")
        → base-path / cache-control context → Localizer
        → API routes: ConfigEnvelope (zstd + SHA-256) → CSRF
          → Controller (internal/web/controller/*.go)   bind, validate, respond
            → Service (internal/web/service/*.go)        business logic + transactions
              → GORM → DB (internal/database)
              → runtime.Runtime
                  Local:  internal/xray (gRPC API or config regen + restart)
                  Remote: internal/web/runtime/remote.go → HTTPS → child node API
```

Controllers are thin. Behaviour bugs are almost always in a service file.

### 3.2 Subscription request

```
End user → GET {subPath}/{subId}         (separate server, internal/sub)
  → internal/sub/controller.go           raw / JSON / Clash routes
    → internal/sub/service.go            link/config builder (~2.5k lines)
      → inbounds + clients + Host rows from DB → share links / Clash YAML / JSON
```

### 3.3 MCP request

`POST /panel/api/mcp` (`internal/web/mcp/`, stateless). Tools never call services: each
re-enters the router through `dispatcher.call` with the caller's credentials, so auth,
scopes and `runtime.Runtime` all apply. One file per toolset (`tools_<set>.go`, filtered by
`?toolsets=`). Every tool needs a `toolCase`, or `TestToolsHitDocumentedRoutes` fails.
Niche routes stay reachable through the generic `call_api` tool.

---

## 4. Repository map

```
INFINIX/                         (this GitHub repository)
├── AGENT.md                     this file
├── README.md                    project overview
├── panel/                       the panel (Go + React) — everything below
├── client/                      INFINIX Client apps for Windows + Android (separate project, own AGENTS.md)
└── screenshots/                 README images
```

```
panel/
├── main.go                      entry point + `infinix` CLI (§7)
├── internal/
│   ├── config/                  every XUI_* env var is read here
│   ├── database/                db.go: InitDB, AutoMigrate, hand-written migrations
│   │   ├── migrate_data.go      data migrations / seeders
│   │   ├── dialect.go           SQLite vs Postgres differences
│   │   ├── dbtest/              fast throwaway test DB (template copy)
│   │   └── model/               ALL GORM models (start here for data shape)
│   ├── xray/                    Xray child process, config model, gRPC API, hot diff
│   │   └── geodata/             streaming geosite/geoip .dat reader + token parsing
│   ├── mtproto/                 mtg-multi sidecar manager
│   ├── tuic/                    TUIC v5 sidecar supervisor + relay metering
│   ├── openvpn/                 OpenVPN manager, management socket, PKI
│   ├── l2tp/                    L2TP/IPsec server manager
│   ├── amneziawg/               AmneziaWG shape: peers, 3.1 obfuscation params, port-forwards
│   ├── amneziawgnet/            embedded AmneziaWG runtime (userspace netstack)
│   ├── amneziawgkern/           kernel-module AmneziaWG runtime
│   ├── tproxy/                  tunnel → Xray TPROXY redirect
│   ├── pia/                     PIA WireGuard client (auth, signed server list, /addKey)
│   ├── sub/                     subscription server (raw / JSON / Clash, Host overrides)
│   ├── eventbus/                in-process pub/sub
│   ├── tunnelmonitor/           optional tunnel health watchdog (env-only)
│   ├── logger/                  logger + rotation
│   ├── crypto/                  token encryption helpers
│   ├── nodee2e/                 real master + node end-to-end tests
│   ├── testpg/                  Postgres test helpers
│   ├── util/                    leaf helpers only (link, crypto, sys, ldap, netsafe, …)
│   └── web/
│       ├── web.go               initRouter (all routes) + startTask (all cron jobs)
│       ├── controller/          HTTP handlers, one file per resource
│       ├── service/             business logic (InboundService, XrayService, NodeService, …)
│       │   ├── tgbot/ discord/ email/ wechat/   notifiers (tgbot/ also runs the shop screens)
│       │   ├── shop.go          Telegram shop: plans, orders, approve/reject, fulfilment
│       │   ├── sub_balancer.go  client-side JSON-subscription balancers
│       │   ├── openvpn.go l2tp.go   settings ↔ server + client mapping
│       │   ├── integration/     WARP / Nord / PIA providers
│       │   ├── outbound/        outbound config service
│       │   └── panel/           admin user, API tokens, WS push
│       ├── runtime/             Local / Remote node abstraction (§5.2)
│       ├── job/                 cron jobs, one file per job (§5.4)
│       ├── mcp/                 MCP server
│       ├── middleware/          security headers, body limit, domain check, CSRF, envelope
│       ├── session/ network/ websocket/ global/ entity/
│       ├── locale/ + translation/   i18n: 14 locale JSON files shared with the frontend
│       └── dist/                Vite output (generated, gitignored, embedded)
├── frontend/                    React SPA
│   └── src/
│       ├── main.tsx, routes/panelRoutes.tsx   entry + single route list
│       ├── entries/             login.tsx, subpage.tsx
│       ├── pages/               inbounds, clients, nodes, hosts, xray, index, settings, groups, shop, migration, openvpn, traffic-map, sub, api-docs …
│       ├── api/                 HTTP, QueryProvider, queryKeys, websocket bridge, queries/
│       ├── schemas/             Zod schemas — source of truth for the xray config model
│       ├── generated/           GENERATED from Go — never edit
│       ├── components/shadcn/   shadcn/ui components used by the migrated pages (§11)
│       ├── components/ lib/ hooks/ layouts/ i18n/ utils/ styles/
│       └── test/                Vitest, golden fixtures, contract tests
├── tools/openapigen/            Go → TS/Zod/JSON-schema generator (StructAllow allowlist)
├── docs/                        Next.js docs site + architecture.md and other notes
├── scripts/                     release build scripts
├── install.sh / update.sh / infinix.sh       server installer + management menu
├── infinix.service.{debian,rhel,arch}, infinix.rc   service units
├── Dockerfile, docker-compose.yml, DockerInit.sh, DockerEntrypoint.sh
├── windows_files/, winres/      Windows service support
└── .github/workflows/           ci, codeql, docker, release, mutation, docs-ci, docs-deploy, …
```

---

## 5. Core subsystems

### 5.1 DB → Xray config pipeline

1. A service mutates DB state (inbound / client / setting).
2. `XrayService` (`service/xray.go`, `GetXrayConfig`) builds a fresh `xray.Config` from the DB.
3. `tryHotApply` → `xray/hot_diff.go` diffs old vs new and pushes only the deltas over the
   gRPC API (add/remove inbound, add/remove user). No restart; live connections survive.
4. If the diff is structural, it falls back to a full restart (`xray/process.go`).

Restarts are debounced by an atomic "need restart" flag (`SetToNeedRestart` /
`IsNeedRestartAndSetFalse`) consumed by a `@every 30s` task: many mutations → at most one
restart. A change that "should be hot" but restarts means `hot_diff.go` did not classify it.

### 5.2 Runtime abstraction — Local vs Remote (most important)

- Interface: `internal/web/runtime/runtime.go` (`AddInbound`, `DelInbound`, `UpdateInbound`,
  `AddUser`, `RemoveUser`, `UpdateUser`, `DeleteUser`, `AddClient`, `RestartXray`,
  `ResetClientTraffic`, `ResetInboundTraffic`, `ResetAllTraffics`, …).
- `local.go` → this box's Xray gRPC API. `remote.go` → HTTPS to a child node.
- `manager.go`: `RuntimeFor(nodeID *int)`; `nil` → Local, otherwise a cached Remote.
  `InvalidateNode(id)` drops a cached client.
- TLS modes per node (`tls_client.go`, `TlsVerifyMode`): `verify` (system CAs, default),
  `skip`, `pin` (leaf SHA-256 = `PinnedCertSha256`), `mtls` (master client cert;
  `service/node_mtls.go`, `service/setting_mtls.go`).
- Inbounds carry `NodeID` **and** `OriginNodeGuid`. Traffic and online clients are attributed
  across hops by stable GUIDs (`service/inbound_node.go`: `ReconcileNode`, `SetRemoteTraffic`,
  `synthNodeGuid`). Node "dirty" flags drive anti-entropy reconciliation after a node returns.

API token scopes:

| Scope        | Access                                                            |
| ------------ | ----------------------------------------------------------------- |
| `monitor`    | read-only status, version and metric endpoints                    |
| `node-sync`  | node config, inbound/client sync, traffic and Xray                |
| `node-admin` | `node-sync` + `POST /panel/api/server/updatePanel`                |
| `admin`      | every panel API endpoint                                          |

### 5.3 Traffic accounting

Counters come from Xray's stats API (`job/xray_traffic_job.go`) and are written in batches
(`service/traffic_writer.go`, `service/inbound_traffic.go`). Node traffic is pulled and merged
with GUID baselines to avoid double counting (`job/node_traffic_sync_job.go`,
`model.NodeClientTraffic`). Cross-master totals live in `model.ClientGlobalTraffic`. A client
reset on a node is queued in `model.NodePendingReset` and replayed until the node accepts it.
Periodic resets: `job/periodic_traffic_reset_job.go` keyed off `Inbound.TrafficReset`.
MTProto quotas live in the sidecar too: a panel-side reset also calls
`POST /secrets/{name}/reset-quota` on mtg-multi.

### 5.4 Background jobs

Registered in `web.go` → `startTask()`; one struct with `Run()` per file in `internal/web/job/`.

| Schedule          | Job                                   | Purpose                                                 |
| ----------------- | ------------------------------------- | ------------------------------------------------------- |
| `@every 1s`       | `check_xray_running_job`              | restart Xray if it died (2 down checks)                 |
| `@every 30s`      | inline in `startTask`                 | debounced Xray restart                                  |
| `@every 5s`       | `xray_traffic_job`                    | pull Xray traffic stats                                 |
| `@every 5s`       | `node_heartbeat_job`                  | probe child nodes                                       |
| `@every 5s`       | `node_traffic_sync_job`               | pull + merge node traffic, push reconciliation          |
| `@every 10s`      | `check_client_ip_job`                 | record client IPs, enforce IP limits (fail2ban)         |
| `@every 10s`      | `mtproto_job`, `amneziawg_job`, `tuic_job`, `openvpn_job`, `l2tp_job` | reconcile sidecars / runtimes with enabled inbounds |
| `@every 5m`       | `outbound_subscription_job`           | refresh outbound provider configs                       |
| `@every 5m`       | `reap_sync_orphans_job`               | repair expiries, reap sync orphans                      |
| `@every 10m`      | `PruneXrayLogsJob` (in `clear_logs_job.go`) | truncate Xray access/error logs over 64 MiB       |
| `@every 10m`      | `reality_watch_job`                   | check watched REALITY targets, replace a dead one       |
| `@every 5m`       | `remote_routing_job`                  | keep remote Happ / Clash routing URLs warm              |
| `@every 2m`       | `check_hash_storage`                  | expire Telegram bot callback hashes                     |
| `@hourly`         | `warp_ip_job`, `periodic_traffic_reset_job("hourly")` | WARP IP rotation, hourly resets         |
| `@daily`          | `ClearLogsJob`, `periodic_traffic_reset_job("daily")` and `("monthly")` | log cleanup, daily + due monthly resets |
| `@weekly`         | `periodic_traffic_reset_job("weekly")` | weekly resets                                          |
| configurable      | `ldap_sync_job` (default `@every 1m`), `stats_notify_job`, `discord_notify_job`, `wechat_notify_job` (default `@daily`) | only when enabled |
| `@every 1m`       | `check_cpu_usage`, `check_memory_usage` | publish `cpu.high` / `memory.high` when an alarm is set |
| every N minutes   | `free_os_memory` (`MemoryReleaseJob`) | only when `sys.MemoryReleaseIntervalMinutes() > 0`      |
| helper            | `external_traffic_inform`, `ip_limit_allowlist`, `tuic_journal` | not cron entries: external traffic POSTs, IP-limit allowlist, TUIC journal parsing |

Change *when* a job runs in `startTask()`; change *what* it does in the job file.

### 5.5 Type generation (Go → TypeScript)

Go is the schema source of truth. `tools/openapigen` (allowlist `StructAllow` in
`tools/openapigen/main.go`) emits `frontend/src/generated/{schemas,types,zod,examples}.ts`.
`frontend/scripts/build-openapi.mjs` assembles `frontend/public/openapi.json` from those plus
the hand-maintained registry `frontend/src/pages/api-docs/endpoints.ts`. Run `make gen`
(or `cd frontend && npm run gen`). Never hand-edit `src/generated/`.

### 5.6 Share links and subscriptions

- Panel "copy link" / QR: `service/client_link.go` + `util/link/outbound.go`.
- Subscription endpoint: `internal/sub/service.go` (raw), `json_service.go`, `clash_service.go`.
  `model.Host` rows override address / SNI / path / security per inbound (`sub/host_sub.go`).
- Frontend: `frontend/src/lib/xray/` (golden fixtures in `frontend/src/test/`).
- Docs site: `docs/lib/xray/`.

All implementations must agree per protocol. A malformed link for one protocol/transport
combo is usually a field-lookup mismatch in `internal/sub/service.go` or `util/link/outbound.go`.

### 5.7 Event bus

`internal/eventbus/`: buffered-channel pub/sub with non-blocking `Publish`. Events:
`outbound.down|up`, `xray.crash`, `node.down|up`, `cpu.high`, `memory.high`, `login.attempt`.
Consumers: Telegram bot, Discord bot, email notifier. Producers publish events instead of
importing notifier services.

### 5.8 Tunnel health monitor

`internal/tunnelmonitor/`, configured **only** by `XUI_TUNNEL_HEALTH_*` env vars so it works
from a systemd `EnvironmentFile` even when the panel UI is unreachable. Probes an HTTP URL
(default Cloudflare trace) through the tunnel; after N failures (default 3) restarts Xray.

### 5.9 MTProto sidecar

`mtg-multi` is a multi-secret mtg fork, **not** a Go dependency: its prebuilt binary is
fetched at build time by `DockerInit.sh` and `release.yml`. One process per inbound serves
every client's FakeTLS secret (`[secrets]`), per-client ad-tags (`[secret-ad-tags]`) and
per-client quota/expiry (`[secret-limits]`, from `totalGB` / `expiryTime`). Edits are
hot-applied through its management API (`PUT /secrets`, bearer token); older binaries fall
back to a process restart.

### 5.10 Telegram shop

`service/shop.go` (`ShopService`) owns plans, orders and approval; REST under the shop
controller (`/plans`, `/plans/save`, `/orders`, `/config`). Users buy through the Telegram
bot (`service/tgbot/tgbot_shop.go`, callback payloads carry raw data because strangers have
no hash-storage slot), send a receipt, and an admin approves in Telegram or Discord
(`service/discord/shop.go`). `Approve` / `Reject` claim the order atomically (`claim`), then
`fulfil` creates the logins the plan `Kind` asks for (`v2ray`, `openvpn`, `l2tp` or `all`)
and delivers them. New-order announcements
go to every registered announcer (`RegisterShopAnnouncer`: Discord, WeChat).

Later additions (all hook-based, so the bots never import each other):

- **Plan limit.** `ShopPlan.LimitIP` is the simultaneous-user limit of the created client
  (enforced for V2Ray, OpenVPN and L2TP) and is shown in the bot's plan text.
- **Sales on/off.** `ShopService.SetEnabled` flips only `ShopConfig.Enabled`, so sales admins may
  use it (`POST /shop/enabled`, Telegram `shop:toggle:on|off`, Discord `!shop on|off`). A change
  is announced through `RegisterShopStateAnnouncer` (Telegram staff, Discord, WeChat).
- **Roles.** `model.User.Role` is `admin` or `sales`. A sales admin (panel account with its own
  2FA secret in `User.TwoFactorToken`, managed by `service/panel/sales_admin.go` and
  `/salesAdmins*`) may only reach `/panel/shop`, plans/orders/config-read and
  `/inbounds/options`; the whole whitelist is `salesAPIAllowed` in `controller/api.go`, plus
  `salesPageAllowed` (pages) and the websocket refusal. In the bots, `tgBotSalesIds` /
  `discordSalesIds` name sales staff who may list, approve and reject orders (Telegram
  `isShopStaff`, Discord `isSales`: `!orders`, `!approve`, `!reject`, `!shop`).
- **Support chat.** `service/support.go` + `support_hooks.go` (`SupportThread`,
  `SupportMessage`; hard caps: 1000 chars, 100 messages per thread, 30 customer messages an
  hour, 500 open threads, closed threads pruned after 30 days). Customers write in the
  Telegram bot (`sup:` callbacks, states `support_chat` / `support_reply:<id>`); admins reply,
  close or delete there or with Discord `!tickets/!ticket/!reply/!close/!delete`; WeChat only
  announces. Delivery goes through `SetSupportDeliverer`.
- **Bot languages.** `tgbot_lang.go`: every locale of `internal/web/translation` is selectable
  per user (`tgUserLangs` setting); the menu key text is matched in all languages.

**Delivery, panel orders, PKI in backups:**

- Delivery (`tgbot_shop.go` `sendShopOutcome`): v2ray/all = one photo message, QR first and the delivery text as its caption (<=1024 runes, else text then QR); `all` = a single subscription link that holds every service; `openvpn` = text (link + login) then the `.ovpn` file, no QR; `l2tp` = link only, no QR/login. Account creation is per plan kind (`shop.go` `fulfil`).
- Subscription link host (`buildSubscriptionURLs`): subDomain, webDomain, domain read from the sub cert, from the web cert, then public IP. Port/path always the sub's, never the panel's base path.
- Panel can approve/reject orders: `POST /panel/api/shop/orders/:id/decide {approve}` (admin and sales; whitelisted in `salesAPIAllowed`), same `ShopService.Decide` the bots use.
- `POST /panel/api/shop/orders/clear` (main admin only, not in `salesAPIAllowed`) deletes decided orders. It keeps `pending` rows and `approved` rows without a `client_email`: those are mid-`fulfil` and may fall back to pending.
- **Lock order.** `restartXrayFrom` holds the package `lock` (`service/xray.go`) and waits for the traffic writer (`GetXrayConfig` calls `AddTraffic`). Code that runs on the writer must never block on that `lock`; use `TryLock` or a compare-and-swap (`DropInboundUsers`).
- **One password per client.** Trojan, MASQUE, TUIC and Shadowsocks share `clients.password`. Shadowsocks 2022 needs a base64 key of the exact size, so `mintShadowsocksKeyFirst` runs before any other protocol mints one; `GetXrayConfig` leaves out a client whose key is invalid, because the core refuses to start over one.
- **nginx in front of the panel** (`infinix.sh`): `nginx_sync` compares the current port, base path and scheme with `/etc/infinix/nginx.state`, rewrites the decoy site (`decoy_sync`) or the administrator's own configuration (`nginx_follow`, backup in `/etc/infinix/nginx-backup`, restored when `nginx -t` fails) and reloads. The panel's sandbox cannot write `/etc/nginx`, so `markPanelStarted` (`main.go`) touches `/etc/infinix/panel.started` and the `infinix-nginx.path` unit runs `infinix nginx-sync`. `nginx_panel_url` / `infinix panel-url` print the public address; use them instead of building one from the panel port. Tests: `scripts_nginx_test.go`.
- OpenVPN CA is mirrored into setting `openvpnPki` (`openvpn.PKILoad/PKISave`, wired in `service/openvpn_pki_store.go`); the stored copy wins on `EnsurePKI`, so a DB backup/migration keeps customers' profiles valid.
- OpenVPN/L2TP pages re-read settings + clients on open and every 30 s while nothing is unsaved (bots add users behind the page's back); the server status refreshes every 10 s.
- Help page (`pages/help/HelpPage.tsx`, `HELP_SECTIONS`): one collapsible section per feature, text in `pages.help.sections.<id>.{title,body}` in all 14 locales. A user-visible feature needs a section here; 3.17.1 added `appearance`, `trafficMap`, `shopTeam` and `decoy`.
- Customer bot menu: one row per bought config (`screenClientHome`); tapping opens `screenClientLinks`, or `screenTunnelInfo` (`screen_client_tunnel.go`) for OpenVPN/L2TP-only configs (login/PSK in `<code>`, `.ovpn` file). "Get one" and invite-link buttons are gone. Every config screen has a one-tap copy button (`copySubRow`, Telegram `copy_text`).
- Sales reopen: `ShopService.setEnabled(true, true)` also notices past buyers (`MigrationReopened`); migration restore passes false (own notice).
- Filter freeze (`service/filter_freeze.go`): a blocked check snapshots usage and sets `filterFreeze`; `disableInvalidClients` skips while `IsFrozen()`; `Unfreeze` (on migration restore or when the block lifts) adds the elapsed days (ceil) and used bytes back, also for clients with no inbound. State lives in the DB so it travels with a backup.
- Direct countries (`internal/sub/direct_countries.go`): a plain link cannot carry routing, so with a country chosen the normal link serves JSON to the apps in `directJSONUserAgent` and Clash YAML to Clash apps, even when those formats are off. Happ/INCY get a `Routing` header from `happDirectRouting`.

### 5.11 Migration and filter check

`service/migration.go` + `controller/migration.go` (`/panel/api/migration/*`, panel page
`/migration`). Moving servers: (1) old panel `POST /migration/announce` closes sales and tells
every Telegram customer (orders, clients with `tgId`, support threads) that servers are being
changed; (2) `GET /server/getDb` exports everything (bot tokens and settings included, so the
bots reconnect by themselves); (3) new panel `POST /server/importDB`; (4) `POST /migration/restore`
opens sales, resends config + QR + remaining days to customers with an active client and tells
past buyers service is back. Sending is paced (40 ms), single-flight and capped at 20000
people; Telegram plugs in with `SetMigrationSender`. Turn the old server's bots off: two
servers polling one token fight each other.

`service/filter_check.go` asks check-host.net (probe nodes per country) to open TCP
connections to this server's public IP on the panel port and up to two enabled TCP inbounds.
All probes failing = blocked. `FilterConfig{country, auto}` lives in the `filterCheckConfig`
setting; `job.FilterCheckJob` runs every 30 minutes when `auto` is on and calls the
announcers registered with `RegisterFilterAnnouncer` on a new block (Telegram admins, Discord,
WeChat). Manual checks: panel page, Telegram maintenance menu, Discord `!filter <cc>`. It sends
the server IP to a third party, so it only runs when an admin asks or enables auto.

### 5.12 Traffic map

Panel page `/traffic-map` (`frontend/src/pages/traffic-map/`): inbounds → this server → its
destination servers on a canvas, plus a table of the last 200 samples with the busiest clients.
It is frontend-only: `useTrafficMap.ts` reads the existing `traffic` WebSocket event and
`topology.ts` (pure, tested by `src/test/traffic-topology.test.ts`) builds the graph. Xray
reports no inbound-to-outbound pairs, so every line goes through the server card. A client
marked `~` was active on several inbounds in one poll: its size is the total. The Clear button
(`clearLog`) only empties the in-memory table; it resets no counter or quota.

---

## 6. Data model

GORM models in `internal/database/model/`, registered for AutoMigrate in
`internal/database/db.go`. **Any model change needs a migration in `db.go`.**

| Model                           | Role                                | Notable fields |
| ------------------------------- | ----------------------------------- | -------------- |
| `User`                          | admin login                         | bcrypt password, `LoginEpoch` |
| `Inbound`                       | one Xray inbound                    | `Tag` (unique), `Port`, `Protocol`, `Settings` / `StreamSettings` / `Sniffing` (raw JSON strings), `Enable`, `TrafficReset`, `NodeID`, `OriginNodeGuid` |
| `ClientRecord` (`clients`)      | persisted client                    | `Email` (unique), `SubID`, `UUID`, `TotalGB`, `ExpiryTime`, `LimitIP`, `Group`, `Reset` |
| `ClientGroup` / `ClientInbound` | grouping + client↔inbound join      | `FlowOverride` |
| `ClientExternalLink`            | extra links on a client             | `Kind`, `Value`, `Remark` |
| `ClientHwid`                    | registered device ids per client    | HWID limit |
| `ClientTrafficWindow` / `ClientChangeLog` | usage history + client change log | drive usage charts and merge/audit |
| `ShopPlan` / `ShopOrder`        | Telegram shop catalogue + orders    | plan price/protocols; order status `pending` → `approved` / `rejected`, receipt |
| `SubBalancer`                   | JSON-subscription balancer          | read per request by `internal/sub`, no Xray restart |
| `HostTombstone`                 | deleted-host marker                 | keeps node sync from resurrecting hosts |
| `TuicTrafficReceipt` / `XrayTrafficReceipt` | traffic dedup receipts  | stop double counting after retries |
| `Host`                          | subscription host override          | `Address`, `Port`, `Sni`, `Path`, `Security`, `Fingerprint` |
| `Node`                          | managed child panel                 | `Guid`, `Address`, `Status`, `TlsVerifyMode`, `PinnedCertSha256`, `ConfigDirty` |
| `NodeClientTraffic`             | per-node traffic baseline           | anti double-count |
| `NodePendingReset`              | unconfirmed client reset on a node  | `NodeId`, `Email`, `QueuedAt` |
| `NodeClientIp`                  | per-node client IPs                 | `NodeGuid`, `Email`, `Ips` |
| `ClientGlobalTraffic`           | cross-master usage totals           | `MasterGuid`, `Email`, `Up`, `Down` |
| `xray.ClientTraffic`            | per-client counters                 | `Email`, `Up`, `Down`, `Total`, `ExpiryTime`, `LastOnline` |
| `InboundClientIps`              | IP set per client                   | drives IP-limit enforcement |
| `OutboundTraffics`              | outbound counters                   | per outbound tag |
| `OutboundSubscription`          | external provider subscriptions     | WARP / Nord style |
| `InboundFallback`               | fallbacks on a shared port          | SNI / ALPN / path → dest |
| `Setting`                       | key/value panel settings            | everything configurable |
| `ApiToken`                      | REST/MCP API tokens                 | SHA-256 hash, scope |
| `HistoryOfSeeders`              | seeder bookkeeping                  | stops one-off migrations re-running |

---

## 7. Runtime configuration and operations

### 7.1 Environment variables (`internal/config/`)

| Variable | Meaning |
|---|---|
| `XUI_DEBUG` | dev mode: serves JS/CSS from disk (HTML stays embedded) |
| `XUI_LOG_LEVEL`, `XUI_LOG_FOLDER` | logging |
| `XUI_BIN_FOLDER` | Xray binary + geo files |
| `XUI_DB_FOLDER`, `XUI_DB_TYPE`, `XUI_DB_DSN` | database location / Postgres |
| `XUI_PORT` | override panel port |
| `XUI_SKIP_HSTS` | disable HSTS header |
| `XUI_NODE_TOKEN_KEY`, `XUI_NODE_TOKEN_KEY_FILE` | key for encrypting stored node tokens |
| `XUI_TUNNEL_HEALTH_MONITOR`, `_URL`, `_INTERVAL`, `_TIMEOUT`, `_FAILURES`, `_COOLDOWN`, `_PROXY` | tunnel watchdog |

Installer-only variables (`install.sh`): `XUI_NONINTERACTIVE`, `XUI_PANEL_PORT`,
`XUI_USERNAME`, `XUI_PASSWORD`, `XUI_WEB_BASE_PATH`, `XUI_SSL_MODE` (`none`/`ip`/`domain`),
`XUI_DOMAIN`, `XUI_ACME_EMAIL`.

### 7.2 Binary CLI (`main.go`)

`infinix run` · `migrate` · `migrate-db` · `encrypt-tokens` · `setting` (show / change port,
user, password, web base path, …) · `cert` · `install-awg-kernel`.

### 7.3 Server management command (`infinix.sh` → `/usr/bin/infinix`)

`infinix` (menu), `start` / `stop` / `restart`, `restart-xray`, `status`, `settings`,
`enable` / `disable`, `log`, `banlog`, `update`, `update-all-geofiles`, `migrateDB [file]`,
`install`, `uninstall`. The menu also covers credential / path / port reset, SSL (acme.sh,
Cloudflare), IP limit, firewall, SSH port forwarding, PostgreSQL, BBR and speed tests.

### 7.4 Install layout

| Path | Content |
|---|---|
| `/usr/local/infinix/` | program, Xray-core, geo files |
| `/etc/infinix/infinix.db` | database |
| `/etc/infinix/install-result.env` | URL + login from install (mode 600) |
| `/var/log/infinix/` | logs |
| `/usr/bin/infinix` | management command |

Install: `bash <(curl -Ls https://github.com/KEVIN-BN79/INFINIX/releases/download/panel/install.sh)`.
Releases are uploaded to the GitHub release tag `panel`:
`infinix-linux-<arch>.tar.gz` + `.sha256`, scripts and `latest.json` (built by
`scripts/build-release.sh` in Docker).

---

## 8. Hard rules (non-negotiable)

1. **Correct fix over small fix.** Fix the root cause however many files it takes. No guard
   that hides a symptom. Add nothing speculative; unrelated cleanup goes in its own commit.
   Stop and ask only for a deliberate user-visible behaviour change or a real design trade-off.
2. **Comments:** at most 2 lines per comment block in Go/TS. Names carry meaning; comments
   carry the *why*. Directives (`//go:build`, `//go:generate`) are exempt.
3. **New route** (`g.POST` / `g.GET` in `internal/web/controller/`):
   1. add it to `frontend/src/pages/api-docs/endpoints.ts`;
   2. run `make gen`;
   3. new response structs need `example:` tags and an entry in openapigen's `StructAllow`;
   4. copy `frontend/public/openapi.json` → `docs/public/openapi.json`, then
      `cd docs && pnpm gen:api`.
   `TestRouteRegistryContract` (`internal/web/routes_contract_test.go`) fails on a missing or
   stale entry; `make verify` and `docs-ci.yml` fail on stale copies.
4. **i18n:** a new English key goes into **all 14** files in `internal/web/translation/` and
   must be referenced from `frontend/src` or Go in the same commit
   (`frontend/src/test/i18n-dead-keys.test.ts`). Interpolation uses `{var}`, not `{{var}}`
   (the same test rejects a lowercase `{{var}}`: it renders as a stray `}`).
5. **DB/model change ⇒ migration** in `internal/database/db.go`.
6. **Every state-changing inbound/client op goes through `runtime.Runtime`** — never straight
   to `internal/xray/api.go`, never from a controller or cron job. A direct call passes all
   local tests and silently breaks every multi-node deployment.
7. **Layering:** controllers only bind/validate/respond; services own logic and transactions;
   `internal/util/*` imports no service/controller/database; admin features in `internal/web`,
   end-user fetches in `internal/sub`; notifications through `internal/eventbus`.
8. **Never hand-edit generated files:** `frontend/src/generated/*`, `internal/web/dist/*`.
9. **Conventional commits:** `type(area): short imperative summary` + a body explaining why.
   Types: `fix`, `feat`, `chore`, `refactor`, `perf`, `docs`, `style`.
10. **Public wording:** product names are "INFINIX Panel" and "INFINIX Client". Do not
    describe the products with the generic three-letter tunnelling acronym in public text;
    third-party names (OpenVPN, AmneziaVPN, Android `VpnService`) and code identifiers stay.

---

## 9. Testing (TDD, only tests that can fail)

- Red → green → refactor. A bug fix starts with a test that reproduces it and fails for the
  reported reason. A test written after the code must be proven by reverting the code and
  watching it go red.
- Every test names the failure it catches. Where no test can reach a change (workflow YAML,
  pure wiring, layout), say so and name the command that demonstrates it.
- Forbidden: tests of getters/constants/renames, tests that restate the implementation,
  mocking the unit under test, weak assertions (`err != nil`, `len > 0`, `toBeDefined()`),
  snapshots regenerated to match new output, coverage-only cases.
- **Go:** stdlib `testing` only (no testify), table-driven, `t.Run`, `t.Helper()`. Assert exact
  values / typed errors. Use a real DB: `dbtest.InitDB(t, filepath.Join(t.TempDir(), "infinix.db"))`;
  `httptest` for HTTP. Code must pass `golangci-lint run` (gofumpt + goimports).
- Skipped unless env is set: Postgres (`XUI_TEST_PG_DSN`, `XUI_DB_TYPE` + `XUI_DB_DSN`),
  Xray gRPC e2e (`XRAY_E2E_BINARY`), master + node (`XUI_NODE_E2E_BINARY`), scale
  (`XUI_SCALE_TEST`). A green `go test ./...` does not mean those ran.
- Node sync: every `runtime.Remote` method needs a cell in `internal/web/node_contract_test.go`;
  multi-tick flows get one in `internal/nodee2e/node_sync_test.go`.
- **Frontend:** Vitest + headless-Chromium Storybook project
  (`npx playwright install --with-deps chromium` once). Share-link changes in `src/lib/xray/`
  must pass golden fixtures; regenerate snapshots (`npx vitest run -u`) only for intentional
  output changes.

---

## 10. Build, run, verify

A fresh clone has no `internal/web/dist/`, so a bare `go build ./...` fails with
`pattern all:dist: no matching files found`. Run `make dist-stub` once, or use the `make`
targets (they depend on it).

```bash
make help          # all targets
make gen           # regenerate Zod / OpenAPI from Go
make lint          # Go + frontend lint
make test          # Go (-shuffle=on) + frontend
make race          # Go race detector
make build         # full build
make verify        # gen-check + lint + typecheck + test + build + build-storybook + docs-openapi-check
```

`make verify` is the local gate. CI (`ci.yml`) also runs `make race`, `make vulncheck`, a live
Postgres job (a SKIP counts as failure), `make node-e2e`, `make xray-e2e` and a 30 s fuzz smoke
on `FuzzParseLink` / `FuzzDecodeCertPin`. Run those locally when touching DB/dialect, node sync,
the Xray gRPC API, hot apply or parsers.

Frontend loop (`cd frontend`, Node 26):

```bash
npm install
npm run dev        # Vite on :5173, proxies to the Go panel on :2053 (start Go first)
npm run typecheck && npm run lint && npm run test
npm run build      # gen:api + vite build → ../internal/web/dist
```

After `npm run build`, **restart** `go run .`: with `XUI_DEBUG=true` HTML comes from the
embedded FS but JS/CSS from disk, so a stale process gives a blank page with 404s.

Definition of done: `make verify` passes and the diff is focused (refactors separate).

---

## 11. Frontend conventions

- **Ant Design reset stays layered.** Never import `antd/dist/reset.css` from TS; use `styles/antd-reset.css` or `shadcn.css`. Vendor CSS is one chunk for all pages, so an unlayered copy overrides button colours everywhere.
- **Two UI layers, one palette.** Sidebar, login, dashboard, clients, traffic map, shop, migration
  and OpenVPN/L2TP use shadcn components from `src/components/shadcn`. Every other page, and the
  large edit forms, stay on Ant Design 6. New screens use shadcn. Function components + hooks.
- Tailwind 4 classes carry the `tw:` prefix (`tw:flex`) and there is no preflight; the small reset
  in `styles/shadcn.css` only touches elements with `data-slot`. Use logical utilities
  (`tw:ms-2`, `tw:text-start`), never left/right ones.
- Colours live once, in `styles/infinix.css` (light, dark, ultra-dark). `--ix-*` variables and the
  Ant Design tokens in `hooks/useTheme.tsx` map to them: change a colour there, not per page.
- One font: `--ix-font` in `styles/infinix.css` is Vazirmatn Bold for every language and weight; the
  system stack behind it only draws scripts the file lacks (Cyrillic, CJK). Code stays monospace.
  Canvas text cannot read the variable, so `components/viz/Sparkline.tsx` names the font itself.
- Ant Design injects an unlayered `a { color }`, so a link styled with Tailwind needs `!` on its
  colour.
- `subpage.html` (the end users' page) must not import `src/components/shadcn` or `radix-ui`: it is
  opened on slow networks. `DirectionRoot` is therefore mounted by `main.tsx` and `login.tsx` only.
- Form state: React Hook Form (`useForm` + `FormField` from `@/components/form/rhf`,
  `FormProvider`), per-field `rules={{ validate: rhfZodValidate(Schema.shape.field) }}`.
  AntD `<Form>` is only a layout wrapper (except FinalMask / Sniffing / Sockopt islands in
  `src/lib/xray/forms/fields/`).
- Server state: TanStack Query (`src/api/`, keys in `src/api/queryKeys.ts`); WebSocket pushes
  feed the cache (`src/api/websocketBridge.ts`). HTTP through `HttpUtil` (`src/utils/index.ts`).
- Zod in `src/schemas/` is the source of truth; infer with `z.infer`; `no-explicit-any` is an error.
- New panel route: `src/pages/<page>/<Page>.tsx` + one entry in `src/routes/panelRoutes.tsx`
  (router, sidebar, page title and command palette all read it;
  `src/test/navigation-contract.test.tsx` guards it).
- RTL (Persian / Arabic) is first-class; Persian has a Jalali calendar. Keep code identifiers
  on their own line inside Persian labels / toasts.
- Reusable components get a co-located `<Component>.stories.tsx` with `tags: ['autodocs']`.

---

## 12. Symptom → file index

| Symptom / task | Start in | Then check |
|---|---|---|
| Add / change an API endpoint | `controller/<resource>.go` | matching `service/*.go`, `endpoints.ts` |
| Inbound create/update/delete | `service/inbound.go`, `service/inbound_clients.go` | `runtime/*`, `service/xray.go` |
| Client CRUD / limits / expiry | `service/client_crud.go`, `service/client_inbound_apply.go` | `ClientRecord`, `service/inbound_traffic.go` |
| Bulk client ops | `service/client_bulk.go` | `service/client_paging.go` |
| Xray won't apply a change | `service/xray.go` (`tryHotApply`) | `xray/hot_diff.go`, `xray/process.go` |
| Xray restarts when it shouldn't | `xray/hot_diff.go` | `service/xray.go` |
| Traffic wrong / resets | `service/inbound_traffic.go`, `job/xray_traffic_job.go` | `service/traffic_writer.go`, `job/periodic_traffic_reset_job.go` |
| Node op not propagating | `runtime/remote.go`, `runtime/manager.go` | `service/inbound_node.go` |
| Cross-node attribution wrong | `service/inbound_node.go` | `service/node.go`, `OriginNodeGuid` |
| Node offline / stale | `job/node_heartbeat_job.go`, `service/node.go` | `runtime/tls_client.go` |
| Node TLS / mTLS failures | `runtime/tls_client.go`, `service/node_mtls.go` | `service/node.go` (`FetchCertFingerprint`) |
| Share link / QR malformed | `service/client_link.go`, `util/link/outbound.go` | `frontend/src/lib/xray/`, `docs/lib/xray/` |
| Subscription output wrong | `internal/sub/service.go` | `json_service.go`, `clash_service.go`, golden tests |
| Host overrides ignored | `service/host.go`, `sub/host_sub.go` | `model.Host`, `frontend/src/pages/hosts/` |
| Settings not saving | `service/setting.go`, `controller/setting.go` | `model.Setting` |
| Login / 2FA / CSRF | `controller/index.go`, `service/panel/user.go`, `middleware/` | `session/` |
| API tokens / scopes | `service/panel/api_token.go` | `model.ApiToken` |
| MCP tool | `internal/web/mcp/tools_<set>.go` | `dispatcher.call`, `toolCase` |
| Port conflict | `service/port_conflict.go` | `controller/inbound.go` |
| Fallbacks on shared 443 | `service/fallback.go` | `model.InboundFallback` |
| Geo browser / `geosite:` tokens | `xray/geodata/`, `service/geodata.go` | `frontend/src/lib/xray/geoTokens.ts` |
| MTProto | `internal/mtproto/manager.go` | `job/mtproto_job.go` |
| TUIC | `internal/tuic/` | `job/tuic_job.go` |
| AmneziaWG | `internal/amneziawgnet/`, `internal/amneziawgkern/` | `job/amneziawg_job.go` |
| OpenVPN / L2TP | `internal/openvpn/`, `internal/l2tp/`, `service/openvpn.go`, `service/l2tp.go` | `job/openvpn_job.go`, `job/l2tp_job.go`, `openvpn*` / `l2tp*` settings |
| Telegram shop / orders | `service/shop.go`, `service/tgbot/tgbot_shop.go` | `controller/shop.go`, `service/discord/shop.go`, `model.ShopPlan` / `ShopOrder` |
| Sub balancer | `service/sub_balancer.go`, `controller/sub_balancer.go` | `internal/sub/`, `model.SubBalancer` |
| WeChat notifications | `service/wechat/`, `service/setting_wechat.go` | `controller/wechat.go`, `job/wechat_notify_job.go` |
| Settings 2FA modal | `frontend/src/pages/settings/TwoFactorModal.tsx` | `controller/index.go`, `service/panel/user.go` |
| WARP / Nord / PIA | `service/integration/` | `internal/pia/` |
| Telegram / Discord / email | `service/tgbot/`, `service/discord/`, `service/email/` | `internal/eventbus/` |
| CPU / memory alerts | `job/check_cpu_usage.go`, `job/check_memory_usage.go` | `internal/eventbus/` |
| Dead tunnel auto-restart | `internal/tunnelmonitor/` | `XUI_TUNNEL_HEALTH_*` |
| DB migration / new column | `internal/database/db.go`, `migrate_data.go` | `model/model.go` |
| Live traffic map | `frontend/src/pages/traffic-map/topology.ts`, `useTrafficMap.ts` | `job/xray_traffic_job.go` (the `traffic` event) |
| Panel colours / theme | `frontend/src/styles/infinix.css`, `frontend/src/hooks/useTheme.tsx` | `frontend/src/styles/shadcn.css` |
| Migration / filter check | `service/migration.go`, `service/filter_check.go`, `service/filter_freeze.go` | `controller/migration.go`, `frontend/src/pages/migration/` |
| Cron schedule | `web.go` → `startTask()` | `job/*.go` |
| Env vars / paths | `internal/config/config.go` | — |
| Frontend screen | `frontend/src/pages/<area>/`, `routes/panelRoutes.tsx` | `frontend/src/api/queries/` |
| Front/back type mismatch | `make gen` | `frontend/src/generated/` |

---

## 13. Gotchas

- Module path ends in `/v3`: imports are `github.com/KEVIN-BN79/INFINIX/panel/v3/internal/...`.
- `Inbound.Settings` / `StreamSettings` / `Sniffing` are raw JSON strings, parsed in services
  and `internal/xray`, not by GORM.
- Some SQL is dialect-aware (`database/dialect.go`): test SQLite **and** Postgres when touching
  raw queries.
- Hot apply is the default, restart the fallback.
- `main.go` traps SIGHUP to restart the panel + sub servers; `global.SetRestartHook` uses the
  same path.
- Go's locale lookup returns `""` for an unknown key; the frontend falls back to en-US.
- `amneziawg` outbounds are swapped by `amneziawgnet.BuildSocksBridge` into loopback SOCKS
  outbounds at config generation; an unbridgeable entry fails generation on purpose, because
  a leftover `protocol: "amneziawg"` makes Xray reject the whole config.
- Docs site (`docs/`) is outside `make verify` except for the OpenAPI copy check.
