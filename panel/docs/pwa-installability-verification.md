# PWA installability verification

This change adds a network-only PWA surface to the login and panel pages. It
does not cache panel data, API responses, credentials, or WebSocket traffic.

## Local checks

Run these commands from the repository root after installing the pinned Node
and Go toolchains:

```text
cd frontend
npm run typecheck
npm run lint
npx vitest run --project unit
npx vitest run --project components
npm run build
cd ..
go test ./...
go build ./...
```

The built binary must serve these paths beneath the configured `webBasePath`:

- `manifest.webmanifest`
- `pwa-register.js`
- `service-worker.js`
- `icons/infinix-16.png`
- `icons/infinix-24.png`
- `icons/infinix-32.png`
- `icons/infinix-64.png`
- `icons/infinix-192.png`
- `icons/infinix-512.png`

The login and panel HTML must contain a manifest link and registration script
whose URLs begin with the same runtime base path. The manifest must contain
`display: "standalone"`, relative `start_url` and `scope`, and all six icon
entries.

## Live rollout checks

Before replacing a server binary, record the current infinix binary checksum and
create a timestamped copy of the binary and `/etc/infinix/infinix.db`. Restart only
the `infinix` service after the candidate is staged. Because infinix manages Xray as
a child process, the restart can briefly interrupt connections.

After the restart, verify:

1. `infinix` is active and its child Xray process is running.
2. The existing panel URL serves HTML with the PWA manifest link.
3. The manifest, registration script, worker, and all six icons return `200`.
4. Login, authenticated API requests, panel navigation, logout, and the panel
   WebSocket all work.
5. At least one client can complete a fresh connection cycle.

If any check fails, restore the exact binary backup, restart infinix once, and
repeat the checks against the original build.
