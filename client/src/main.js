const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, session, dialog, Notification, globalShortcut } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');
const https = require('https');
const http = require('http');
const net = require('net');
const { execFile } = require('child_process');
const storage = require('./Services/storage');
const { tr, err: msgErr, setLanguage } = require('./Services/messages');
const pathHelper = require('./Services/pathHelper');
const v2rayParser = require('./Services/v2rayParser');
const pingService = require('./Services/pingService');
const processHelper = require('./Services/processHelper');
const CoreManager = require('./Services/coreManager');
const CoreUpdater = require('./Services/coreUpdater');
const TrafficMonitor = require('./Services/trafficMonitor');
const systemProxy = require('./Services/systemProxy');
const crypto = require('crypto');
const fs = require('fs');
const ovpn = require('./Services/openvpnManager');
const tunnels = require('./Services/tunnelProfiles');
const { WireGuardManager } = require('./Services/wireguardManager');
const usageStore = require('./Services/usageStore');
const ProcessTraffic = require('./Services/processTraffic');
const processTraffic = new ProcessTraffic();

const RENDERER_DIR = path.join(__dirname, 'renderer');
const INDEX_HTML = path.join(RENDERER_DIR, 'index.html');
const ICON_PNG = path.join(RENDERER_DIR, 'assets', 'app-icon.png');
// Windows: the multi-size .ico (16…256 px) stays sharp in the tray / taskbar at every DPI
const ICON_WIN = path.join(RENDERER_DIR, 'assets', 'icon.ico');
const TRAY_TEMPLATE = path.join(RENDERER_DIR, 'assets', 'trayTemplate.png'); // macOS menu-bar template (+@2x)
// Windows taskbar identity. Dev runs (electron.exe) use a separate id: Electron creates a Start-menu shortcut to
// electron.exe for notifications, and if it carried the release id the taskbar would show the Electron logo.
const APP_USER_MODEL_ID = app.isPackaged ? 'com.infinix.client' : 'com.infinix.client.dev';

/**
 * Windows: the taskbar takes its icon from the Start-menu shortcut that carries our AppUserModelID.
 * Remove stale ones that point to electron.exe (left by dev runs of older builds) and make sure our own
 * per-user shortcut points to this exe with an explicit icon.
 */
function fixWindowsTaskbarIdentity() {
  if (!app.isPackaged) return;
  const { shell } = require('electron');
  const programs = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  try {
    for (const name of fs.readdirSync(programs)) {
      if (!/\.lnk$/i.test(name)) continue;
      const lnk = path.join(programs, name);
      let info;
      try {
        info = shell.readShortcutLink(lnk);
      } catch (e) {
        continue;
      }
      if (info.appUserModelId !== APP_USER_MODEL_ID) continue;
      if (/(^|[\\/])electron\.exe$/i.test(info.target || '')) {
        fs.unlinkSync(lnk);
      } else if (path.resolve(info.target || '') === path.resolve(process.execPath) && !info.icon) {
        shell.writeShortcutLink(lnk, 'update', { icon: process.execPath, iconIndex: 0 });
      }
    }
  } catch (e) {
    console.error('[main] taskbar identity:', e.message);
  }
}
const MAX_SUBSCRIPTION_BYTES = 10 * 1024 * 1024;
// Global connect/disconnect shortcut: Ctrl+Alt+Shift+V (Windows) / Cmd+Option+Shift+V (macOS) — rarely used by other apps
const TOGGLE_SHORTCUT = 'CommandOrControl+Alt+Shift+V';

// Notification texts (main process has no renderer i18n); {s} = server name
const NOTIFY_TEXT = {
  en: { connected: 'Connected', connectedBody: 'Protected via {s}', disconnected: 'Disconnected', disconnectedBody: 'Your connection is not protected', reconnecting: 'Reconnecting…', reconnectingBody: 'The connection dropped. Trying to reconnect.', lost: 'Connection lost', failed: 'Connection failed' },
  fa: { connected: 'متصل شد', connectedBody: 'محافظت از طریق {s}', disconnected: 'قطع شد', disconnectedBody: 'اتصال شما محافظت نمی‌شود', reconnecting: 'در حال اتصال مجدد…', reconnectingBody: 'اتصال قطع شد؛ در حال تلاش برای اتصال دوباره.', lost: 'اتصال قطع شد', failed: 'اتصال ناموفق بود' },
  ru: { connected: 'Подключено', connectedBody: 'Защищено через {s}', disconnected: 'Отключено', disconnectedBody: 'Ваше соединение не защищено', reconnecting: 'Переподключение…', reconnectingBody: 'Соединение прервалось. Переподключаемся.', lost: 'Соединение потеряно', failed: 'Не удалось подключиться' },
  ar: { connected: 'متصل', connectedBody: 'محمي عبر {s}', disconnected: 'غير متصل', disconnectedBody: 'اتصالك غير محمي', reconnecting: 'جارٍ إعادة الاتصال…', reconnectingBody: 'انقطع الاتصال. جارٍ المحاولة مجددًا.', lost: 'انقطع الاتصال', failed: 'فشل الاتصال' },
  zh: { connected: '已连接', connectedBody: '已通过 {s} 保护', disconnected: '已断开', disconnectedBody: '您的连接未受保护', reconnecting: '正在重新连接…', reconnectingBody: '连接已中断，正在尝试重新连接。', lost: '连接已丢失', failed: '连接失败' },
  tr: { connected: 'Bağlandı', connectedBody: '{s} üzerinden korunuyor', disconnected: 'Bağlantı kesildi', disconnectedBody: 'Bağlantınız korunmuyor', reconnecting: 'Yeniden bağlanıyor…', reconnectingBody: 'Bağlantı koptu. Yeniden bağlanılıyor.', lost: 'Bağlantı koptu', failed: 'Bağlantı başarısız' }
};
// Tray menu labels (6 UI languages)
const TRAY_TEXT = {
  en: { open: 'Open INFINIX Client', connect: 'Connect', disconnect: 'Disconnect', quit: 'Quit INFINIX Client', on: 'Connected', off: 'Not connected' },
  fa: { open: 'باز کردن INFINIX Client', connect: 'اتصال', disconnect: 'قطع اتصال', quit: 'خروج از INFINIX Client', on: 'متصل', off: 'متصل نیست' },
  ru: { open: 'Открыть INFINIX Client', connect: 'Подключить', disconnect: 'Отключить', quit: 'Выйти из INFINIX Client', on: 'Подключено', off: 'Не подключено' },
  ar: { open: 'فتح INFINIX Client', connect: 'اتصال', disconnect: 'قطع الاتصال', quit: 'إنهاء INFINIX Client', on: 'متصل', off: 'غير متصل' },
  zh: { open: '打开 INFINIX Client', connect: '连接', disconnect: '断开连接', quit: '退出 INFINIX Client', on: '已连接', off: '未连接' },
  tr: { open: 'INFINIX Client\'i aç', connect: 'Bağlan', disconnect: 'Bağlantıyı kes', quit: 'INFINIX Client\'den çık', on: 'Bağlı', off: 'Bağlı değil' }
};
let lastNotified = 'disconnected';

let mainWindow = null;
let coreManager = null;
let ovpnManager = null;
let wgManager = null; // official WireGuard for Windows engine
let coreUpdater = null;
let trafficMonitor = null;
let appState = null;
let tray = null;
let isQuitting = false;
let cleanedUp = false;
let activeConnectedAt = null;

// Security: every renderer is sandboxed (no Node in preload beyond contextBridge/ipcRenderer)
app.enableSandbox();

// Stability: an unexpected error must not kill the app while it owns the system proxy / a tunnel.
// Log it (and show it in the in-app log) instead of Electron's crash dialog.
process.on('uncaughtException', (err) => {
  console.error('[main] uncaught exception:', err);
  try {
    send('log-received', `[INFINIX Client] internal error: ${String((err && err.message) || err).slice(0, 300)}`);
  } catch (e) {}
});
process.on('unhandledRejection', (reason) => console.error('[main] unhandled rejection:', reason));

// One instance only: two cores would fight over the same ports and the system proxy
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
  app.whenReady().then(onReady);
}

function showWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

// Per-second UI feeds: pointless while the window sits hidden in the tray (the next tick refreshes it on show)
const LIVE_ONLY_CHANNELS = new Set(['traffic-updated', 'apps-traffic', 'usage-updated']);

function send(channel, payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (LIVE_ONLY_CHANNELS.has(channel) && (!mainWindow.isVisible() || mainWindow.isMinimized())) return;
  mainWindow.webContents.send(channel, payload);
}

/**
 * Windows: a crash / forced kill while connected leaves sing-box / Xray running (child processes outlive the app).
 * They keep the ports and the Wintun adapter, so the next connect fails. Stop copies running from OUR core folder
 * only (other istemci apps are never touched). OpenVPN is re-adopted instead, WireGuard has its own cleanupStale().
 */
function stopOrphanCores() {
  if (process.platform !== 'win32') return Promise.resolve();
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script =
    '$d = $env:INFINIX_CORE_DIR; Get-Process sing-box,xray -ErrorAction SilentlyContinue | ' +
    'Where-Object { $_.Path -and $_.Path.StartsWith($d, [StringComparison]::OrdinalIgnoreCase) } | ' +
    'ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue; $_.ProcessName }';
  return new Promise((resolve) => {
    execFile(ps, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 15000, env: { ...process.env, INFINIX_CORE_DIR: pathHelper.getCoreDir() } }, (e, out) => {
      const killed = String(out || '').trim();
      if (killed) console.log('[main] stopped orphaned cores from a previous session:', killed.replace(/\s+/g, ', '));
      resolve();
    });
  });
}
let orphanCleanup = Promise.resolve();

/**
 * macOS lists an app under System Settings → Notifications only after it posts its first notification
 * (that is also when the "Allow notifications?" prompt appears). Do it once on first launch.
 */
function primeNotifications() {
  if (process.platform !== 'darwin' || appState.notificationsPrimed || appState.notifications === false) return;
  notify('INFINIX Client', tr('notifPrimed'));
  appState.notificationsPrimed = true;
  storage.saveState(appState);
}

const liveNotifications = new Set(); // keep references so notifications aren't garbage-collected before they show

function notify(title, body, { force = false } = {}) {
  if (!appState || (!force && appState.notifications === false) || !Notification.isSupported()) return false;
  const n = new Notification({ title, body, silent: false, icon: process.platform === 'darwin' ? undefined : ICON_PNG });
  liveNotifications.add(n);
  const drop = () => liveNotifications.delete(n);
  n.on('click', () => {
    drop();
    showWindow();
  });
  n.on('close', drop);
  n.on('failed', (e, err) => {
    drop();
    send('log-received', `[INFINIX Client] notification failed: ${err}`);
  });
  setTimeout(drop, 5 * 60 * 1000);
  n.show();
  return true;
}

/** Desktop notifications for connection changes. */
function notifyConnectionState(connected, statusText, extra, server) {
  const t = NOTIFY_TEXT[appState.language] || NOTIFY_TEXT.en;
  let kind;
  if (connected) kind = 'connected';
  else if (extra.reconnecting) kind = 'reconnecting';
  else if (extra.error) kind = 'lost';
  else kind = 'disconnected';
  if (kind === lastNotified) return;
  const prev = lastNotified;
  lastNotified = kind;

  const serverName = (server && (server.tag || server.name)) || (coreManager && coreManager.currentServer && coreManager.currentServer.tag) || 'istemci';
  if (kind === 'connected') {
    notify(t.connected, t.connectedBody.replace('{s}', serverName));
  } else if (kind === 'reconnecting') {
    notify(t.reconnecting, t.reconnectingBody);
  } else if (kind === 'lost') {
    notify(t.lost, String(statusText || extra.error || t.disconnectedBody));
  } else if (kind === 'disconnected' && (prev === 'connected' || prev === 'reconnecting' || prev === 'lost')) {
    notify(t.disconnected, t.disconnectedBody);
  }
}

/** Tray menu + global shortcut: connect if idle, disconnect if connected. */
async function toggleConnection() {
  // tray / shortcut while a connect is still running = cancel it (same as pressing the power button again)
  if (anyConnected() || connectsPending > 0) {
    await disconnectAll({ userInitiated: true });
  } else {
    try {
      await connectActive(null);
    } catch (e) {
      if (e.canceled) return;
      const t = NOTIFY_TEXT[appState.language] || NOTIFY_TEXT.en;
      notify(t.failed, e.message);
      send('state-changed', { connected: false, statusText: e.message, error: e.message });
      showWindow();
    }
  }
  updateTrayMenu();
}

function applyGlobalShortcut() {
  globalShortcut.unregister(TOGGLE_SHORTCUT);
  if (appState.shortcutEnabled === false) return true;
  // returns false if another app already owns the combination
  return globalShortcut.register(TOGGLE_SHORTCUT, () => {
    toggleConnection().catch(() => {});
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1080,
    height: 780,
    minWidth: 880,
    minHeight: 620,
    backgroundColor: '#070709',
    title: 'INFINIX Client',
    autoHideMenuBar: true,
    icon: process.platform === 'win32' && fs.existsSync(ICON_WIN) ? ICON_WIN : ICON_PNG,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      // Hidden in the tray most of the time: let Chromium throttle timers/animations there. Connection state,
      // duration and usage live in the main process, and the UI timer is computed from connectedAt, so nothing drifts.
      backgroundThrottling: true
    }
  });

  mainWindow.loadFile(INDEX_HTML);

  // Security: the app is a single local page — no popups, navigation or webviews
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());

  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Windows logoff / shutdown: the async quit path may not finish, so release the system proxy right away
  // (otherwise the user has no internet after the restart until the app is opened again)
  mainWindow.on('session-end', () => {
    isQuitting = true;
    systemProxy.disableSyncForShutdown();
  });

  // A crashed renderer leaves a blank window: reload it (at most 3 times per minute to avoid a crash loop)
  let rendererCrashes = [];
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (!details || details.reason === 'clean-exit' || !mainWindow || mainWindow.isDestroyed()) return;
    const now = Date.now();
    rendererCrashes = rendererCrashes.filter((ts) => now - ts < 60000).concat(now);
    console.error('[main] renderer gone:', details.reason);
    if (rendererCrashes.length <= 3) mainWindow.webContents.reload();
  });
}

function createTray() {
  let icon;
  if (process.platform === 'darwin') {
    icon = nativeImage.createFromPath(TRAY_TEMPLATE);
    icon.setTemplateImage(true);
  } else {
    icon = process.platform === 'win32' && fs.existsSync(ICON_WIN)
      ? nativeImage.createFromPath(ICON_WIN)
      : nativeImage.createFromPath(ICON_PNG).resize({ width: 16, height: 16 });
  }
  tray = new Tray(icon);
  tray.setToolTip('INFINIX Client');
  tray.on('click', showWindow);
  updateTrayMenu();
}

function selectedServer() {
  return appState.servers.find((s) => s.id === appState.selectedServerId) || appState.servers[0];
}

function anyConnected() {
  return !!((coreManager && coreManager.isRunning) || (wgManager && wgManager.isRunning) || (ovpnManager && (ovpnManager.isRunning || ovpnManager.orphanActive)));
}

/** Renderer-safe copy of a running server (SSH password / WireGuard keys never leave main). */
function publicServer(s) {
  if (!s) return s;
  const { sshPassword, sshHostKey, wgPrivateKey, wgPreSharedKey, ...rest } = s;
  return rest;
}

// UI button, tray menu and global shortcut can all ask to connect at the same moment: run them one after
// another, never in parallel (two starts would fight over the same core, ports and system proxy).
let connectQueue = Promise.resolve();
// Cancel support: every request gets a generation; a user Disconnect (pressing the power button again while
// connecting, switching protocol, tray) or a newer connect makes older attempts "stale". A stale attempt gives
// up at its next step, and if it still finished (e.g. it had already set the system proxy) it is undone at once.
let connectGen = 0;

function canceledError() {
  const e = new Error('canceled');
  e.canceled = true;
  return e;
}

let connectsPending = 0;

function connectActive(id) {
  const gen = ++connectGen;
  connectsPending++;
  const run = connectQueue.then(async () => {
    if (gen !== connectGen) throw canceledError();
    let server;
    try {
      server = await connectActiveNow(id);
    } catch (e) {
      if (gen !== connectGen && !e.canceled) throw canceledError(); // failed only because we stopped it
      throw e;
    }
    if (gen !== connectGen) {
      await disconnectAll().catch(() => {});
      throw canceledError();
    }
    return server;
  });
  connectQueue = run.catch(() => {});
  run.then(
    () => connectsPending--,
    () => connectsPending--
  );
  return run;
}

/** Connects with the active engine (V2Ray core, OpenVPN, SSH Direct or WireGuard). Only one engine runs at a time. */
async function connectActiveNow(id) {
  await orphanCleanup;
  if (appState.vpnType === 'ssh' || appState.vpnType === 'wireguard') {
    const isSsh = appState.vpnType === 'ssh';
    const list = isSsh ? appState.sshProfiles : appState.wireguardProfiles;
    const selKey = isSsh ? 'selectedSshId' : 'selectedWireguardId';
    const profile = list.find((p) => p.id === id) || list.find((p) => p.id === appState[selKey]) || list[0];
    if (!profile) throw msgErr(isSsh ? 'noSshProfile' : 'noWgProfile');
    if (isSsh && !profile.passwordEnc) throw msgErr('sshNoPassword');
    // full-system tunnel (TUN) → Administrator on Windows
    if (process.platform === 'win32' && !coreManager.isElevated()) {
      const err = msgErr('needsAdmin', { name: isSsh ? 'SSH' : 'WireGuard' });
      err.requireAdmin = true;
      throw err;
    }
    if (ovpnManager) await ovpnManager.stop();
    appState[selKey] = profile.id;
    storage.saveState(appState);
    const server = isSsh ? tunnels.sshServer(profile) : tunnels.wgServer(profile);
    if (isSsh) {
      if (wgManager) await wgManager.stop();
      await coreManager.start(server, appState);
    } else {
      // WireGuard uses the official WireGuard for Windows engine (not sing-box / Xray)
      await coreManager.stop();
      await wgManager.start(server, appState);
    }
    return publicServer(server);
  }
  if (appState.vpnType === 'openvpn') {
    const profile = appState.openvpnProfiles.find((p) => p.id === id) || appState.openvpnProfiles.find((p) => p.id === appState.selectedOpenvpnId) || appState.openvpnProfiles[0];
    if (!profile) throw msgErr('noOvpnProfile');
    if (process.platform === 'win32' && !coreManager.isElevated()) {
      const err = msgErr('needsAdmin', { name: 'OpenVPN' });
      err.requireAdmin = true;
      throw err;
    }
    await coreManager.stop();
    if (wgManager) await wgManager.stop();
    appState.selectedOpenvpnId = profile.id;
    storage.saveState(appState);
    await ovpnManager.start(profile, { killSwitch: !!appState.openvpnKillSwitch });
    return ovpnManager.currentServer;
  }
  const server = appState.servers.find((s) => s.id === id) || selectedServer();
  if (!server) throw msgErr('noServerFound');
  if (ovpnManager) await ovpnManager.stop();
  if (wgManager) await wgManager.stop();
  appState.selectedServerId = server.id;
  storage.saveState(appState);
  await coreManager.start(server, appState);
  return server;
}

async function disconnectAll({ userInitiated = false } = {}) {
  if (userInitiated) connectGen++; // cancels a connect attempt that is still in progress
  if (trafficMonitor) trafficMonitor.stop();
  processTraffic.stop();
  if (ovpnManager) {
    await ovpnManager.stop();
    // OpenVPN left running by a previous app instance (macOS, root): stopping it needs one admin prompt, so only on user request
    if (ovpnManager.orphanActive && userInitiated) {
      if (await ovpnManager.stopMacOrphans()) {
        ovpnManager.orphanActive = false;
        send('state-changed', { connected: false, statusText: tr('statusDisconnected'), vpnType: 'openvpn' });
        notifyConnectionState(false, '', {}, null);
      }
    }
  }
  if (coreManager) await coreManager.stop();
  if (wgManager) await wgManager.stop();
}

function updateTrayMenu() {
  if (!tray) return;
  const isConnected = anyConnected();
  const tt = TRAY_TEXT[appState && appState.language] || TRAY_TEXT.en;
  tray.setToolTip(`INFINIX Client — ${isConnected ? tt.on : tt.off}`);

  const contextMenu = Menu.buildFromTemplate([
    { label: tt.open, click: showWindow },
    { type: 'separator' },
    {
      label: isConnected ? tt.disconnect : tt.connect,
      accelerator: appState.shortcutEnabled === false ? undefined : TOGGLE_SHORTCUT,
      click: () => toggleConnection().catch(() => {})
    },
    { type: 'separator' },
    {
      label: tt.quit,
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);

  tray.setContextMenu(contextMenu);
}

async function cleanup() {
  await disconnectAll();
  usageStore.flush();
}

// Always restore the OS proxy before exiting (the old async will-quit handler was not awaited)
app.on('before-quit', (event) => {
  isQuitting = true;
  if (cleanedUp) return;
  event.preventDefault();
  cleanup()
    .catch(() => {})
    .finally(() => {
      cleanedUp = true;
      app.quit();
    });
});

app.on('will-quit', () => globalShortcut.unregisterAll());

app.on('window-all-closed', () => {
  // Keep running in the tray / menu bar; quitting goes through before-quit.
});

app.on('activate', () => {
  if (!mainWindow) createWindow();
  else showWindow();
});

async function onReady() {
  if (process.platform === 'win32') {
    app.setAppUserModelId(APP_USER_MODEL_ID);
    fixWindowsTaskbarIdentity();
  }
  // Security: only the camera (QR scan) may be requested, and only by our own page
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    callback(permission === 'media' && isTrustedUrl(webContents.getURL()));
  });
  session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
    return permission === 'media' && !!webContents && isTrustedUrl(webContents.getURL());
  });

  appState = storage.loadState();
  setLanguage(appState.language);

  // Undo a system proxy left behind by a crash (never touches a proxy the user set themselves)
  await systemProxy.recoverIfStale().catch(() => {});
  // ...and cores orphaned by that crash (runs in the background; connect waits for it)
  orphanCleanup = stopOrphanCores();

  coreManager = new CoreManager(path.join(__dirname, '..'));
  coreUpdater = new CoreUpdater(coreManager.coreDir, coreManager);
  trafficMonitor = new TrafficMonitor(appState.clashApiPort || 20809, coreManager.apiSecret);

  // Server whose TLS certificate can't be verified (self-signed / non-compliant): ask the user once per server per run
  const tlsPrompted = new Set();
  coreManager.setCallbacks(
    (log) => {
      send('log-received', log);
      const srv = coreManager.currentServer;
      if (srv && !srv.allowInsecure && !tlsPrompted.has(srv.id) && /failed to verify certificate|x509:/i.test(log)) {
        tlsPrompted.add(srv.id);
        const m = /x509: (.*)$/.exec(log);
        send('tls-verify-failed', { serverId: srv.id, serverName: srv.tag, reason: m ? m[1].slice(0, 200) : '' });
      }
    },
    (connected, statusText, extra = {}) => {
      if (connected) {
        if (!activeConnectedAt) activeConnectedAt = Date.now();
      } else if (!extra.reconnecting) {
        activeConnectedAt = null;
      }
      updateTrayMenu();
      notifyConnectionState(connected, statusText, extra, coreManager.currentServer);
      if (connected) {
        trafficMonitor.start((data) => onTrafficSample(data).catch(() => {}), coreManager.activeCore);
      } else {
        trafficMonitor.stop();
        send('traffic-updated', { downSpeedStr: '0 B/s', upSpeedStr: '0 B/s', downTotalStr: '0 B', upTotalStr: '0 B', downSpeed: 0, upSpeed: 0 });
      }
      send('state-changed', {
        connected,
        connectedAt: activeConnectedAt,
        statusText,
        server: publicServer(coreManager.currentServer),
        mode: coreManager.currentMode,
        vpnType: appState.vpnType,
        ...extra
      });
    }
  );

  ovpnManager = new ovpn.OpenVPNManager();
  ovpnManager.setCallbacks(
    (log) => send('log-received', log),
    (connected, statusText, extra = {}) => {
      if (connected) {
        if (!activeConnectedAt) activeConnectedAt = Date.now();
      } else if (!extra.reconnecting) {
        activeConnectedAt = null;
      }
      updateTrayMenu();
      notifyConnectionState(connected, statusText, extra, ovpnManager.currentServer);
      // OpenVPN tunnels the whole system and can't attribute traffic to apps → ask the OS (macOS nettop)
      if (connected) processTraffic.start((apps) => sendApps(apps).catch(() => {}));
      else if (!extra.reconnecting) processTraffic.stop();
      if (!connected) send('traffic-updated', { downSpeedStr: '0 B/s', upSpeedStr: '0 B/s', downTotalStr: '0 B', upTotalStr: '0 B', downSpeed: 0, upSpeed: 0 });
      send('state-changed', { connected, connectedAt: activeConnectedAt, statusText, server: ovpnManager.currentServer, mode: 'openvpn', vpnType: 'openvpn', ...extra });
    },
    (traffic) => onTrafficSample(traffic).catch(() => {})
  );

  // SSH: remember each server's host key after the first successful connection (TOFU pinning)
  coreManager.onSshHostKey = (id, fp) => {
    const p = appState.sshProfiles.find((x) => x.id === id);
    if (p && !p.hostKey) {
      p.hostKey = fp;
      storage.saveState(appState);
    }
  };

  wgManager = new WireGuardManager(coreManager.coreDir);
  wgManager.setCallbacks(
    (log) => send('log-received', log),
    (connected, statusText, extra = {}) => {
      if (connected) {
        if (!activeConnectedAt) activeConnectedAt = Date.now();
      } else if (!extra.reconnecting) {
        activeConnectedAt = null;
      }
      updateTrayMenu();
      notifyConnectionState(connected, statusText, extra, wgManager.currentServer);
      if (!connected) send('traffic-updated', { downSpeedStr: '0 B/s', upSpeedStr: '0 B/s', downTotalStr: '0 B', upTotalStr: '0 B', downSpeed: 0, upSpeed: 0 });
      send('state-changed', { connected, connectedAt: activeConnectedAt, statusText, server: publicServer(wgManager.currentServer), mode: 'tun', vpnType: 'wireguard', ...extra });
    },
    (traffic) => onTrafficSample(traffic).catch(() => {})
  );
  // a WireGuard tunnel left by a crash keeps routing traffic: remove it
  wgManager.cleanupStale().catch(() => {});

  // Reliable duration tracker: runs in main process, immune to renderer throttling
  let lastDurationTick = Date.now();
  setInterval(() => {
    const now = Date.now();
    const elapsedSec = Math.round((now - lastDurationTick) / 1000);
    lastDurationTick = now;
    if (anyConnected() && elapsedSec > 0 && elapsedSec < 60) {
      usageStore.addDuration(elapsedSec);
      send('usage-updated', usageStore.getDays(7));
    }
  }, 3000);

  // Re-attach to an OpenVPN that survived a crash / forced quit, so it shows as connected and can be stopped
  ovpnManager.adoptExisting().then(async (adopted) => {
    if (adopted || !(await ovpnManager.macOrphans())) return;
    ovpnManager.orphanActive = true;
    updateTrayMenu();
    send('state-changed', { connected: true, statusText: 'OpenVPN (previous session)', vpnType: 'openvpn', mode: 'openvpn', server: { id: '', tag: 'OpenVPN (previous session)', protocol: 'openvpn', server: '', serverPort: 0 } });
  });

  setupIpc();
  createWindow();
  createTray();
  applyGlobalShortcut();
  primeNotifications();
}

const INDEX_URL = pathToFileURL(INDEX_HTML).href;

function isTrustedUrl(url) {
  if (typeof url !== 'string') return false;
  const bare = url.split('#')[0].split('?')[0];
  return process.platform === 'win32' ? bare.toLowerCase() === INDEX_URL.toLowerCase() : bare === INDEX_URL;
}

/** ipcMain.handle with sender validation: only our own top-level page may call the main process. */
function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    const frame = event.senderFrame;
    if (!frame || frame.parent || !isTrustedUrl(frame.url)) {
      throw new Error('Blocked IPC from untrusted sender');
    }
    return fn(event, ...args);
  });
}

/**
 * macOS: app.getFileIcon() returns a generic placeholder for .app bundles, so read the bundle's own .icns
 * (CFBundleIconFile in Info.plist). Apps that only ship an asset catalog return null → renderer fallback icon.
 */
const iconCache = new Map();
/** Real OS icon (exe resources on Windows, .app bundle icon on macOS) as a data URL; cached per path. */
function iconFor(iconPath) {
  if (!iconPath) return Promise.resolve('');
  if (!iconCache.has(iconPath)) {
    iconCache.set(
      iconPath,
      (process.platform === 'darwin' ? macBundleIcon(iconPath) : app.getFileIcon(iconPath, { size: 'normal' }))
        .then((img) => (img && !img.isEmpty() ? img.resize({ width: 64, height: 64, quality: 'best' }).toDataURL() : ''))
        .catch(() => '')
    );
  }
  return iconCache.get(iconPath);
}

/**
 * One traffic sample from either engine: count it toward today's usage, forward speeds to the UI,
 * and (sing-box) the per-app list with icons. Raw process paths never reach the renderer.
 */
async function onTrafficSample(data) {
  usageStore.add(data.deltaDown || 0, data.deltaUp || 0);
  const { apps, deltaDown, deltaUp, ...rest } = data;
  send('traffic-updated', rest);
  send('usage-updated', usageStore.getDays(7));
  if (Array.isArray(apps)) await sendApps(apps);
}

async function sendApps(apps) {
  const list = await Promise.all(apps.map(async ({ iconPath, ...a }) => ({ ...a, icon: await iconFor(iconPath) })));
  send('apps-traffic', list);
}

function macBundleIcon(bundlePath) {
  return new Promise((resolve) => {
    execFile('/usr/bin/plutil', ['-extract', 'CFBundleIconFile', 'raw', path.join(bundlePath, 'Contents', 'Info.plist')], { timeout: 3000 }, (err, stdout) => {
      const name = String(stdout || '').trim();
      if (err || !name || name.includes('/')) return resolve(null);
      const icns = path.join(bundlePath, 'Contents', 'Resources', name.endsWith('.icns') ? name : name + '.icns');
      if (!fs.existsSync(icns)) return resolve(null);
      // nativeImage cannot decode .icns; convert with the built-in sips tool
      const out = path.join(app.getPath('temp'), `infinix-icon-${crypto.randomBytes(6).toString('hex')}.png`);
      execFile('/usr/bin/sips', ['-s', 'format', 'png', '-Z', '64', icns, '--out', out], { timeout: 5000 }, (e2) => {
        const img = e2 ? null : nativeImage.createFromPath(out);
        fs.rm(out, { force: true }, () => {});
        resolve(img);
      });
    });
  });
}

// Raw-IP HTTPS panels commonly use self-signed certificates. Only these "unknown issuer / name mismatch" errors
// may fall back to an unverified connection for a raw-IP host; expired or revoked certificates never do.
const IP_SELF_SIGNED_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE'
]);

function fetchText(url, redirects = 0, allowIpSelfSigned = false) {
  return new Promise((resolve, reject) => {
    if (redirects > 3) return reject(msgErr('subTooManyRedirects'));
    let parsed;
    try {
      parsed = new URL(url);
    } catch (e) {
      return reject(msgErr('subBadUrl'));
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return reject(msgErr('subOnlyHttp'));
    }
    const isIpHost = net.isIP(parsed.hostname.replace(/^\[|\]$/g, '')) !== 0;
    const client = parsed.protocol === 'https:' ? https : http;
    const reqOpts = {
      headers: { 'User-Agent': 'v2rayN/6.23 InfinixClient', 'Accept-Language': 'en-US,en;q=0.9' },
      timeout: 15000
    };
    // TLS certificates are verified for domain subscriptions; raw-IP HTTPS panels often use self-signed certs
    if (parsed.protocol === 'https:' && isIpHost && allowIpSelfSigned) {
      reqOpts.rejectUnauthorized = false;
    }
    const req = client.get(parsed, reqOpts, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        let next;
        try {
          next = new URL(res.headers.location, parsed);
        } catch (e) {
          return reject(msgErr('subBadRedirect'));
        }
        // Never let an HTTPS subscription be redirected to plain HTTP (would expose server credentials)
        if (parsed.protocol === 'https:' && next.protocol !== 'https:') {
          return reject(msgErr('subHttpsDowngrade'));
        }
        return resolve(fetchText(next.toString(), redirects + 1, false));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(msgErr('subBadStatus', { code: res.statusCode }));
      }
      let size = 0;
      const chunks = [];
      res.on('data', (c) => {
        size += c.length;
        if (size > MAX_SUBSCRIPTION_BYTES) {
          req.destroy(msgErr('subTooLarge'));
          return;
        }
        chunks.push(c);
      });
      res.on('end', () => resolve({ body: Buffer.concat(chunks).toString('utf-8'), headers: res.headers, tlsUnverified: reqOpts.rejectUnauthorized === false }));
      res.on('error', reject);
    });
    req.on('error', (err) => {
      if (parsed.protocol === 'https:' && isIpHost && !allowIpSelfSigned && IP_SELF_SIGNED_CODES.has(err.code)) {
        return resolve(fetchText(url, redirects, true));
      }
      reject(err);
    });
    req.on('timeout', () => req.destroy(msgErr('subTimeout')));
  });
}

function importOpenvpnText(text, fileName, { name, username, password } = {}) {
  const { config, warnings, summary } = ovpn.sanitizeConfig(text);
  const profile = {
    id: crypto.randomUUID(),
    name: ovpn.cleanName(name, fileName || summary.remote),
    config,
    remote: summary.remote,
    port: summary.port,
    proto: summary.proto,
    needsAuth: summary.needsAuth,
    username: typeof username === 'string' ? username.trim().slice(0, 256) : '',
    passwordEnc: typeof password === 'string' && password ? ovpn.encryptSecret(password) : '',
    createdAt: Date.now()
  };
  appState.openvpnProfiles.push(profile);
  if (!appState.selectedOpenvpnId) appState.selectedOpenvpnId = profile.id;
  storage.saveState(appState);
  return { success: true, profile: ovpn.publicProfile(profile), warnings };
}

function importWireguardText(text, name) {
  const t = String(text || '').trim();
  const parsed = /^(wireguard|wg):\/\//i.test(t) ? tunnels.parseWgUri(t) : tunnels.parseWgConf(t);
  if (!parsed) throw msgErr('wgInvalidFile');
  const profile = tunnels.makeWgProfile(tunnels.validateWg(parsed), name);
  appState.wireguardProfiles.push(profile);
  if (!appState.selectedWireguardId) appState.selectedWireguardId = profile.id;
  storage.saveState(appState);
  return { success: true, profile: tunnels.publicWg(profile) };
}

function setupIpc() {
  handle('get-initial-state', () => ({
    ...appState,
    notifications: appState.notifications !== false,
    shortcutEnabled: appState.shortcutEnabled !== false,
    openvpnProfiles: appState.openvpnProfiles.map(ovpn.publicProfile),
    openvpnAvailable: ovpnManager.available(),
    platform: process.platform,
    appVersion: app.getVersion(),
    isConnected: anyConnected(),
    connectedAt: activeConnectedAt,
    sshProfiles: (appState.sshProfiles || []).map(tunnels.publicSsh),
    wireguardProfiles: (appState.wireguardProfiles || []).map(tunnels.publicWg),
    activeServerId: wgManager && wgManager.isRunning && wgManager.currentServer
      ? wgManager.currentServer.id
      : coreManager && coreManager.currentServer
      ? coreManager.currentServer.id
      : ({ openvpn: appState.selectedOpenvpnId, ssh: appState.selectedSshId, wireguard: appState.selectedWireguardId }[appState.vpnType] || appState.selectedServerId)
  }));

  handle('save-state', async (event, patch) => {
    // Untrusted input: only whitelisted, type-checked keys are accepted (ports etc. cannot be changed)
    const clean = storage.sanitizePatch(patch);
    const typeChanging = clean.vpnType && clean.vpnType !== appState.vpnType;
    if (typeChanging && anyConnected()) {
      await disconnectAll({ userInitiated: true });
    }
    appState = { ...appState, ...clean };
    if ('language' in clean) {
      setLanguage(appState.language); // errors / statuses from now on in the new UI language
      updateTrayMenu();
    }
    if ('shortcutEnabled' in clean) {
      applyGlobalShortcut();
      updateTrayMenu();
    }
    return storage.saveState(appState);
  });

  handle('get-usage', () => usageStore.getDays(7));

  handle('test-notification', () => {
    const t = NOTIFY_TEXT[appState.language] || NOTIFY_TEXT.en;
    const supported = Notification.isSupported();
    const shown = notify('INFINIX Client', `${t.connected} ✓ (test)`, { force: true });
    return { supported, shown };
  });

  handle('get-shortcut-info', () => ({
    accelerator: TOGGLE_SHORTCUT,
    label: process.platform === 'darwin' ? '⌘⌥⇧V' : 'Ctrl+Alt+Shift+V',
    registered: appState.shortcutEnabled !== false && globalShortcut.isRegistered(TOGGLE_SHORTCUT)
  }));

  handle('connect', async (event, id) => {
    try {
      const server = await connectActive(typeof id === 'string' ? id : null);
      updateTrayMenu();
      return { success: true, server };
    } catch (err) {
      updateTrayMenu();
      if (err.canceled) return { success: false, canceled: true }; // user cancelled: not an error
      return { success: false, error: err.message, requireAdmin: !!err.requireAdmin };
    }
  });

  handle('disconnect', async () => {
    await disconnectAll({ userInitiated: true });
    updateTrayMenu();
    return { success: true };
  });

  // ---------- OpenVPN profiles (config + password stay in the main process) ----------
  handle('openvpn-import', async (event, params) => {
    const { name, configText, username, password } = params || {};
    try {
      let text = configText;
      let fileName = '';
      if (typeof text !== 'string' || !text.trim()) {
        const res = await dialog.showOpenDialog(mainWindow, {
          title: 'Import OpenVPN config',
          properties: ['openFile'],
          filters: [{ name: 'OpenVPN config', extensions: ['ovpn', 'conf'] }]
        });
        if (res.canceled || !res.filePaths[0]) return { success: false, canceled: true };
        const st = fs.statSync(res.filePaths[0]);
        if (st.size > 1024 * 1024) return { success: false, error: tr('ovpnFileTooLarge') };
        text = fs.readFileSync(res.filePaths[0], 'utf-8');
        fileName = path.basename(res.filePaths[0]).replace(/\.(ovpn|conf)$/i, '');
      }
      return importOpenvpnText(text, fileName, { name, username, password });
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // ---------- SSH Direct ----------
  handle('ssh-save', (event, params) => {
    try {
      const p = params || {};
      const existing = typeof p.id === 'string' ? appState.sshProfiles.find((x) => x.id === p.id) : null;
      if (p.id && !existing) return { success: false, error: tr('accountNotFound') };
      if (!existing && (typeof p.password !== 'string' || !p.password)) return { success: false, error: tr('sshPasswordRequired') };
      const profile = tunnels.makeSshProfile(p, existing ? { ...existing } : null);
      if (existing) Object.assign(existing, profile);
      else appState.sshProfiles.push(profile);
      if (!appState.selectedSshId) appState.selectedSshId = profile.id;
      storage.saveState(appState);
      return { success: true, profile: tunnels.publicSsh(profile) };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // ---------- WireGuard ----------
  handle('wg-import', async (event, params) => {
    try {
      let text = params && typeof params.text === 'string' ? params.text : '';
      let fileName = '';
      if (!text.trim()) {
        const res = await dialog.showOpenDialog(mainWindow, {
          title: 'Import WireGuard config',
          properties: ['openFile'],
          filters: [{ name: 'WireGuard config', extensions: ['conf'] }]
        });
        if (res.canceled || !res.filePaths[0]) return { success: false, canceled: true };
        if (fs.statSync(res.filePaths[0]).size > 64 * 1024) return { success: false, error: tr('wgFileTooLarge') };
        text = fs.readFileSync(res.filePaths[0], 'utf-8');
        fileName = path.basename(res.filePaths[0]).replace(/\.conf$/i, '');
      }
      return importWireguardText(text, (params && params.name) || fileName);
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  handle('tunnel-rename', (event, params) => {
    const { kind, id, name } = params || {};
    const list = kind === 'ssh' ? appState.sshProfiles : kind === 'wireguard' ? appState.wireguardProfiles : null;
    const p = list && list.find((x) => x.id === id);
    if (!p) return { success: false, error: tr('profileNotFound') };
    p.name = tunnels.cleanName(name, p.name);
    storage.saveState(appState);
    return { success: true, profile: kind === 'ssh' ? tunnels.publicSsh(p) : tunnels.publicWg(p) };
  });

  handle('tunnel-delete', async (event, params) => {
    const { kind, id } = params || {};
    if (kind !== 'ssh' && kind !== 'wireguard') return { success: false };
    const key = kind === 'ssh' ? 'sshProfiles' : 'wireguardProfiles';
    const selKey = kind === 'ssh' ? 'selectedSshId' : 'selectedWireguardId';
    if (coreManager.isRunning && coreManager.currentServer && coreManager.currentServer.id === id) await coreManager.stop();
    if (wgManager && wgManager.isRunning && wgManager.currentServer && wgManager.currentServer.id === id) await wgManager.stop();
    appState[key] = appState[key].filter((p) => p.id !== id);
    if (appState[selKey] === id) appState[selKey] = appState[key][0] ? appState[key][0].id : null;
    storage.saveState(appState);
    return { success: true, selectedId: appState[selKey] };
  });

  // ---------- one entry point for drag & drop, paste and QR: detects the config type ----------
  handle('import-config-text', async (event, params) => {
    const { text, fileName, name, username, password } = params || {};
    if (typeof text !== 'string' || !text.trim()) return { success: false, error: tr('fileEmpty') };
    if (text.length > tunnels.MAX_TEXT) return { success: false, error: tr('fileTooLarge') };
    const base = typeof fileName === 'string' ? path.basename(fileName).replace(/\.(ovpn|conf|txt)$/i, '') : '';
    const kind = tunnels.detectKind(text, fileName);
    try {
      if (kind === 'wireguard') return { kind, ...importWireguardText(text, name || base) };
      if (kind === 'openvpn') return { kind, ...importOpenvpnText(text, base, { name, username, password }) };
      if (kind === 'ssh') {
        const parsed = tunnels.parseSshText(text.trim());
        if (!parsed) return { success: false, error: tr('sshInvalidFormat') };
        // a link without password still opens the form so the user can complete it
        return { success: true, kind, draft: { name: parsed.name || name || '', host: parsed.host, port: parsed.port, udpgwPort: parsed.udpgwPort || '', username: parsed.username, password: parsed.password || '' } };
      }
      if (kind === 'links') return { success: true, kind, servers: v2rayParser.parseBatch(text, tr('groupCustom')) };
      return { success: false, error: tr('unknownConfigType') };
    } catch (err) {
      return { success: false, kind, error: err.message };
    }
  });

  handle('openvpn-update', (event, params) => {
    const { id, name, username, password } = params || {};
    const profile = appState.openvpnProfiles.find((p) => p.id === id);
    if (!profile) return { success: false, error: tr('profileNotFound') };
    try {
      if (name !== undefined) profile.name = ovpn.cleanName(name, profile.name);
      if (typeof username === 'string') profile.username = username.trim().slice(0, 256);
      if (password === null) profile.passwordEnc = '';
      else if (typeof password === 'string' && password) profile.passwordEnc = ovpn.encryptSecret(password);
      storage.saveState(appState);
      return { success: true, profile: ovpn.publicProfile(profile) };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  handle('openvpn-delete', async (event, id) => {
    if (ovpnManager.isRunning && ovpnManager.currentServer && ovpnManager.currentServer.id === id) await ovpnManager.stop();
    appState.openvpnProfiles = appState.openvpnProfiles.filter((p) => p.id !== id);
    if (appState.selectedOpenvpnId === id) appState.selectedOpenvpnId = appState.openvpnProfiles[0] ? appState.openvpnProfiles[0].id : null;
    storage.saveState(appState);
    return { success: true };
  });

  handle('test-ping', async (event, serverId) => {
    const server = appState.servers.find((s) => s.id === serverId);
    if (!server) return { latency: -1 };
    const res = await pingService.testPing(server);
    server.latency = res.latency;
    server.latencyText = res.text;
    server.latencyColor = res.color;
    storage.saveState(appState);
    return res;
  });

  handle('test-all-pings', async () => {
    const list = appState.servers || [];
    if (!list || list.length === 0) return true;
    pingService.testAll(list, (updatedServer) => send('ping-updated', updatedServer));
    return true;
  });

  handle('get-running-apps', async () => {
    const apps = await processHelper.getRunningApps();
    // Real OS icons (exe resources on Windows, .app bundle icons on macOS) as data URLs; cached per path.
    return Promise.all(
      apps.map(async ({ iconPath, ...a }) => {
        if (!iconPath) return a;
        return { ...a, icon: await iconFor(iconPath) };
      })
    );
  });

  handle('parse-links', (event, text) => v2rayParser.parseBatch(String(text || '').slice(0, MAX_SUBSCRIPTION_BYTES), tr('groupCustom')));

  handle('fetch-subscription', async (event, arg1, arg2) => {
    const url = typeof arg1 === 'object' && arg1 !== null ? arg1.url : arg1;
    const name = typeof arg1 === 'object' && arg1 !== null ? arg1.name : arg2;
    if (!url || typeof url !== 'string') return { success: false, error: tr('subNoUrl') };
    try {
      const { body, headers, tlsUnverified } = await fetchText(url.trim());
      const servers = v2rayParser.parseBatch(body, typeof name === 'string' && name ? name : 'Subscription');
      const userinfo = headers['subscription-userinfo'];
      if (tlsUnverified) send('log-received', '[INFINIX Client] ⚠️ The subscription server (IP address) uses a TLS certificate that could not be verified (self-signed).');
      return { success: true, servers, traffic: userinfo ? parseTrafficHeader(userinfo) : '', count: servers.length, insecureTransport: url.trim().startsWith('http:') || !!tlsUnverified };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  handle('get-logs', () => (appState.vpnType === 'openvpn' ? ovpnManager.logs : appState.vpnType === 'wireguard' && wgManager ? wgManager.logs : coreManager ? coreManager.logs : []));

  handle('is-admin', () => (coreManager ? coreManager.isElevated() : false));

  handle('relaunch-as-admin', async () => {
    if (process.platform !== 'win32') return false;
    if (coreManager && coreManager.isRunning) {
      try {
        await coreManager.stop();
      } catch (e) {}
    }
    // Packaged app: the exe *is* the app. Dev: electron.exe needs the project path argument.
    // Paths reach PowerShell through env vars, never through the script text (rule 6).
    const psCmd = app.isPackaged
      ? 'Start-Process -FilePath $env:INFINIX_EXE -Verb RunAs'
      : 'Start-Process -FilePath $env:INFINIX_EXE -Verb RunAs -ArgumentList (\'"\' + $env:INFINIX_APPDIR + \'"\')';
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const env = { ...process.env, INFINIX_EXE: process.execPath, INFINIX_APPDIR: path.join(__dirname, '..') };
    // release the single-instance lock first so the elevated instance is allowed to start
    app.releaseSingleInstanceLock();
    execFile(ps, ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psCmd], { windowsHide: true, env }, (err) => {
      if (err) {
        app.requestSingleInstanceLock(); // UAC declined: keep running as the single instance
        return;
      }
      isQuitting = true;
      setTimeout(() => app.quit(), 300);
    });
    return true;
  });

  handle('get-core-versions', () => (coreManager ? coreManager.getCoreVersions() : { singbox: tr('unknown'), xray: tr('unknown') }));

  handle('check-core-updates', async () => {
    if (process.platform !== 'win32') return { success: false, error: tr('updWinOnly') };
    if (!coreUpdater) return { success: false, error: tr('updUnavailable') };
    return await coreUpdater.checkUpdates();
  });

  handle('update-core', async (event, params) => {
    const { coreType, downloadUrl } = params || {};
    if (process.platform !== 'win32') return { success: false, error: tr('updWinOnly') };
    if (!coreUpdater) return { success: false, error: tr('updUnavailable') };
    if (coreManager && !coreManager.isElevated()) {
      return { success: false, error: tr('updNeedsAdmin'), requireAdmin: true };
    }
    try {
      const onProgress = (prog) => send('core-update-progress', { coreType, ...prog });
      // downloadUrl is validated against the official GitHub release prefixes inside CoreUpdater
      if (coreType === 'singbox') return { success: true, version: (await coreUpdater.updateSingbox(downloadUrl, onProgress)).version };
      if (coreType === 'xray') return { success: true, version: (await coreUpdater.updateXray(downloadUrl, onProgress)).version };
      return { success: false, error: tr('invalidCoreType') };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  handle('set-core-type', async (event, coreType) => {
    if (coreType !== 'singbox' && coreType !== 'xray') return { success: false, error: tr('invalidCoreType') };
    appState.coreType = coreType;
    storage.saveState(appState);
    if (coreManager && coreManager.isRunning && coreManager.currentServer) {
      const currentServer = coreManager.currentServer;
      await coreManager.stop();
      await coreManager.start(currentServer, appState);
    }
    return { success: true, coreType: appState.coreType };
  });
}

function parseTrafficHeader(header) {
  try {
    let upload = 0;
    let download = 0;
    let total = 0;
    String(header)
      .split(';')
      .forEach((part) => {
        const [k, v] = part.trim().split('=');
        if (!k || !v) return;
        const key = k.toLowerCase();
        if (key === 'upload') upload = parseInt(v, 10) || 0;
        if (key === 'download') download = parseInt(v, 10) || 0;
        if (key === 'total') total = parseInt(v, 10) || 0;
      });

    const formatBytes = (b) => {
      if (b < 1024) return b + ' B';
      if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
      if (b < 1024 * 1024 * 1024) return (b / (1024 * 1024)).toFixed(1) + ' MB';
      return (b / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
    };

    return tr('subUsage', { used: formatBytes(upload + download), total: total > 0 ? formatBytes(total) : tr('unlimited') });
  } catch (e) {
    return '';
  }
}
