# INFINIX Client — Design System

> **خلاصه فارسی:** همه‌ی رنگ‌ها، فاصله‌ها، شعاع‌ها، فونت‌ها، سایه‌ها و زمان‌بندی انیمیشن‌ها فقط در `src/renderer/tokens.css` تعریف می‌شوند و سه لایه دارند: **پایه** (`--p-*`)، **معنایی** (`--color-*`، `--state-*`، `--hero-*` برای تم تیره و روشن) و **کامپوننت** (`--btn-*`، `--card-*`، `--input-*`، `--power-*`). در `styles.css` هیچ رنگ خامی نباید نوشته شود. پالت برند: نیلی `#2707EE`، آبی `#3743FF`، پریوینکل `#5B6AA6`/`#5465A6`، آبی‌خاکستری `#36466D` و سرمه‌ای شب `#00080F`. سبز فقط برای «متصل»، آبی/نیلی برای «در حال اتصال» (زرد ممنوع)، قرمز برای خطا. فونت اصلی **Outfit** و برای فارسی/عربی **Vazirmatn** است. وضعیت اتصال فقط با `setConnectionPhase()` در `app.js` عوض می‌شود که `data-phase` را روی داشبورد می‌گذارد. انیمیشن‌ها فقط `transform`/`opacity` هستند و با `prefers-reduced-motion` خاموش می‌شوند. هر متن جدید باید در هر ۶ زبان اضافه شود و چیدمان در RTL هم درست باشد.

---

## 1. Files, assets and load order

| File | Role |
| --- | --- |
| `src/renderer/tokens.css` | **Only** place raw values live. Declares `@font-face` for Outfit (Latin) and Vazirmatn (fa/ar). Loaded first. |
| `src/renderer/styles.css` | Components/layout; semantic + component tokens only. |
| `src/renderer/app.js` | Behaviour; drives visuals through attributes (`data-phase`, `data-theme`, `data-platform`, `data-vpn`, `.active`). |
| `src/renderer/i18n.js` | Strings for `fa en ru ar zh tr`; every key exists in all six. |
| `src/renderer/fonts/Outfit-{400,500,600,700}.woff2` | From `@fontsource/outfit` (SIL OFL, `fonts/LICENSE-Outfit-OFL.txt`). |
| `src/renderer/assets/flags/*.svg` | 1×1 flags from `flag-icons` (MIT, `assets/flags/LICENSE-flag-icons.txt`). |
| `src/renderer/assets/logo-mark.svg` | Brand mark (shield + infinity) used in the top bar. |

No runtime reference to `node_modules`, no CDN (CSP `default-src 'self'`).

`<html>` attributes styles may key off:

- `data-theme="dark" | "light"` — `applyTheme()`.
- `dir` / `lang` — `applyLanguage()` (fa/ar are RTL).
- `data-platform="win32" | "darwin" | "linux"` — `.win-only` / `.mac-only` elements are hidden on other platforms.
- `data-vpn="v2ray" | "openvpn"` — `.v2ray-only` hidden and `.v2ray-feature` greyed + `inert` in OpenVPN mode; `.ovpn-only` shown only in OpenVPN mode.

## 2. Token layers

### 2.1 Primitives (`--p-*`) — never used directly by components

| Scale | Anchors |
| --- | --- |
| `--p-indigo-50 … 900` | `500 = #2707EE` (primary) |
| `--p-blue-200 … 700` | `500 = #3743FF` (hover / glow) |
| `--p-peri-100 … 950` | `500 = #5B6AA6`, `550 = #5465A6`, `700 = #36466D`, `950 = #00080F` |
| `--p-mist-0 … 200` | light-theme lavender-grey neutrals |
| `--p-green-*`, `--p-red-*`, `--p-amber-*` | functional (amber only for generic warnings, never connection state) |

Theme-independent scales (components may use): spacing `--space-*` (4px grid), radius `--radius-xs … 2xl, full`, motion `--duration-*` / `--ease-*`, z-index `--z-*`, layout `--layout-*`, `--hit-target-min` (32px).

### 2.2 Typography

Font stack `--font-sans`: **Outfit** → Vazirmatn → system. Style-guide scale:

| Token | px | Token | px |
| --- | --- | --- | --- |
| `--font-size-h1` | 40 | `--font-size-body-xl` | 18 |
| `--font-size-h2` | 32 | `--font-size-body-l` | 16 |
| `--font-size-h3` | 28 | `--font-size-body-m` | 14 |
| `--font-size-h4` | 24 | `--font-size-body-s` | 12 |
| `--font-size-h5` | 20 | `--font-size-body-xs` | 10 |

Weights `--font-weight-regular/medium/semibold/bold` (400/500/600/700). Desktop aliases `--font-size-2xs … 3xl` map onto this scale (2xs = 11 and sm = 13 are the only off-scale sizes, kept for dense desktop UI).

### 2.3 Semantic (under `[data-theme="dark"]` and `[data-theme="light"]`)

| Token | Dark | Light |
| --- | --- | --- |
| `--color-bg` (+ `-gradient-a/b/c`) | night `#00080F` → `#0b1230` with indigo glow | `#F5F6FB` |
| `--color-surface` / `-solid` / `-raised` / `-hover` / `-sunken` | translucent slate-blue on navy | white cards |
| `--color-text`, `-strong`, `-muted`, `-subtle`, `-inverse` | periwinkle-tinted whites | near-night text |
| `--color-border`, `-strong`, `--color-divider` | `#36466D` alphas | ink alphas |
| `--color-accent` / `--color-accent-2` | `#2707EE` / `#3743FF` (used as a gradient) | same |
| `--color-accent-text`, `--color-on-accent`, `-soft`, `-border`, `-glow` | AA-safe accent text, white on accent | |
| `--color-secondary`, `--color-brand` | periwinkle / bright blue | |
| `--color-success/warning/danger/info` (+ `-soft`), `--color-favorite` | feedback | |
| `--state-idle` | power button idle (blue / indigo) | |
| `--state-connecting` | **brand blue** (no yellow) | |
| `--state-connected` | green | |
| `--state-disconnected`, `--state-error` | red (badge dot, subline, error flash) | |
| `--hero-{off,busy,on}-{core,mid,edge,outer}`, `--hero-ring` | hero arc colours per phase (off/busy = indigo/blue, on = green only) | |
| `--blob-opacity` | SwitchVPN wave ring (dark 0.85, light 0) | |
| `--proto-*`, `--latency-*` | protocol tag + ping hues | |
| `--shadow-sm/md/lg`, `--shadow-power` | elevation | |
| `--focus-ring-color` | keyboard focus | |

### 2.4 Component tokens

Card `--card-*`; button `--btn-*` (`--btn-primary-bg` is the indigo→blue gradient); input `--input-*`; switch `--toggle-*`; hero/power `--hero-height` (200, 190 when height ≤ 700), `--power-size` (140 / 124), `--power-ring-width`.

## 3. Usage rules

1. No raw colours in `styles.css` (no hex/rgb/hsl). Tints: `color-mix(in srgb, var(--semantic) N%, transparent)`.
2. Components use semantic/component tokens only; to change the accent, change the semantic mapping in `tokens.css`.
3. Connection colours: idle/connecting = blue/indigo, connected = **green only** (hero, rings, glow, button), error = red. Never amber/yellow for connection state.
4. State visuals come from attributes/classes, never inline colours from data (`latencyClass()` → `.latency-*`, `protoClass()` → `.proto-*`; flags are `<img>` from a validated code set).
5. RTL-safe: logical properties, mirrored chevrons, LTR isolation for addresses/timers/latency.
6. Hit targets ≥ 32px; icon-only buttons get localized `aria-label` (via `data-tooltip-key`).
7. Visible `:focus-visible` outline everywhere.
8. Contrast: text ≥ 4.5:1, glyphs ≥ 3:1 in both themes; use `--color-accent-text` for accent-coloured text.
9. Strings in all six languages; `{os}`, `{n}`, `{name}` placeholders via `t(key, vars)`.
10. CSP: no inline scripts/handlers, no remote assets; every interpolated value in `innerHTML` goes through `escapeHtml()`.
11. No native dialogs: `showToast()` and `await showConfirm({ … })`.

## 4. Screens and components

| Area | Notes |
| --- | --- |
| Shell | Top bar (logo-mark + "INFINIX **Client**" wordmark, status badge, theme toggle); vertical icon rail: Home, Locations, Apps, Subscriptions, Logs, Settings (bottom). Rail is a `tablist` with arrow-key navigation. |
| Home | Hero arc (`.hero` > `.hero-arc` with 3 cross-fading layers) + power stage overlapping its bottom edge; V2Ray/OpenVPN switch floats in the hero corner; status title with lock icon, subline, session timer `00:00:00 · CONNECTED`; 4-column card grid: Selected location (flag, name, protocol, ping), Smart location (fastest, click = select + connect), Recent location, Time protected (7-day bars from `localStorage`), Protocol & mode (→ Settings), live speed chips. |
| Locations | Large search, segmented Recommended / All / Recent / Favorites, sections (Smart, Recent, then subscription groups — collapsible). Rows: round flag, `PROTO · 41ms` meta, name, address, signal bars, ★ favorite (`favorite: true` on the server, persisted through `saveState({ servers })`), ping, delete, selected check. In OpenVPN mode the screen shows OpenVPN profiles (import file / paste, edit, delete, radio select). |
| Settings | ExpressVPN-Options style icon tabs: General (theme, language), Connection (Client protocol, mode, Network Lock, Routing), Split tunneling, Advanced (core engine, core updates [Windows], local proxy). |
| Modals | `.modal-overlay` > `.modal-card`; Esc / backdrop close; confirm dialog is `role="alertdialog"`. |
| Toasts | `#toast-region`, `.toast-{info,success,warning,error}`. |

Flags: `detectCountry(tag)` reads emoji regional-indicator pairs, upper-case ISO tokens (`DE`, `[US]`, `UK`→`gb`) and ~150 English/Persian country/city names; unknown → globe icon. Emoji flags are stripped from display names (Windows can't render them).

## 5. Connection states

`setConnectionPhase(phase, statusText?)` sets `data-phase` on `#tab-dashboard` and `#conn-status-badge`; CSS derives `--phase-color`.

| Phase | Visual |
| --- | --- |
| `disconnected` | Indigo/blue hero arc, button idle (white in light, glowing indigo in dark), wave ring slowly turning, glow breathing |
| `connecting` / `reconnecting` | Hero cross-fades to the bright-blue "busy" arc and pulses; ring arc spins; 3 radar rings expand; icon pulses; wave ring speeds up |
| `connected` | Base arc fades out, green arc fades in (no blue left); burst ring once; shield + check draw in; slow green ripple + glow; timer line reveals |
| `disconnecting` | Reverse spin + shrink, radar rings contract, button scales to 0.94 (≥ 450ms) |
| `error` | Button shakes once with a red flash, then returns to `disconnected` after 1.1s |

Debug hook: `window.__setPhaseForDemo('connected')`.

## 6. Motion rules

- Only `transform` / `opacity` (exceptions: one-shot SVG `stroke-dashoffset` check-mark draw and the dark power-button halo `box-shadow` colour cross-fade).
- Use duration/easing tokens; enter = `--ease-out`/`--ease-emphasized`, exit = `--ease-in`, shorter.
- Loops only for ambient/in-progress states; one-shots run once per state entry.
- `prefers-reduced-motion: reduce`: loops off, decorative pulses hidden, everything else instant.

## 7. Accessibility checklist

- Status title `aria-live="polite"`; toasts in a polite region (`role="alert"` for errors).
- Power button label reflects action + state.
- Tabs (rail and settings) are proper tablists with keyboard navigation; location rows are keyboard-operable buttons/radios.
- Greyed V2Ray-only features are `inert` and explained by an on-screen note in OpenVPN mode.
- Min window 880×620, no horizontal scroll in LTR or RTL.
