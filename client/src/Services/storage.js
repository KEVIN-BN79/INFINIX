const fs = require('fs');
const path = require('path');
const pathHelper = require('./pathHelper');

function getStoreFile() {
  return path.join(pathHelper.getDataDir(), 'store.json');
}

const DEFAULT_APPS = {
  win32: ['Telegram.exe', 'chrome.exe', 'msedge.exe', 'Discord.exe', 'firefox.exe', 'Spotify.exe', 'Steam.exe'],
  darwin: ['Telegram', 'Google Chrome', 'Firefox', 'Discord', 'Spotify', 'Safari']
};

const DEFAULT_STATE = {
  theme: 'dark', // 'dark' | 'light'
  language: 'en', // 'en' | 'fa' | 'ru' | 'ar' | 'zh' | 'tr'
  mode: 'system', // 'system' | 'perApp' | 'tun'
  coreType: 'singbox', // 'singbox' | 'xray'
  mixedPort: 20808,
  clashApiPort: 20809,
  bypassIran: true,
  killSwitch: false,
  autoReconnect: true,
  notifications: true, // desktop notifications for connect / disconnect / drop
  shortcutEnabled: true, // global toggle shortcut (Ctrl/Cmd+Alt+Shift+V)
  vpnType: 'v2ray', // 'v2ray' | 'openvpn' | 'ssh' | 'wireguard'
  openvpnProfiles: [], // managed by main only (config text + encrypted password never reach the renderer)
  selectedOpenvpnId: null,
  openvpnKillSwitch: false, // off by default for OpenVPN (user can enable)
  sshProfiles: [], // SSH Direct accounts (main only; password sealed with the OS key)
  selectedSshId: null,
  wireguardProfiles: [], // WireGuard configs (main only; private key sealed with the OS key)
  selectedWireguardId: null,
  proxiedApps: DEFAULT_APPS[process.platform] || DEFAULT_APPS.win32,
  selectedServerId: null,
  servers: [],
  subscriptions: []
};

const ENUMS = {
  theme: ['dark', 'light'],
  language: ['en', 'fa', 'ru', 'ar', 'zh', 'tr'],
  mode: ['system', 'perApp', 'tun'],
  coreType: ['singbox', 'xray'],
  vpnType: ['v2ray', 'openvpn', 'ssh', 'wireguard']
};

const MAX_SERVERS = 5000;

/**
 * Validates a partial state coming from the renderer (untrusted boundary).
 * Only whitelisted keys with the right type pass; ports and anything else are rejected.
 */
function sanitizePatch(patch) {
  const out = {};
  if (!patch || typeof patch !== 'object') return out;

  for (const key of Object.keys(ENUMS)) {
    if (key in patch && ENUMS[key].includes(patch[key])) out[key] = patch[key];
  }
  for (const key of ['bypassIran', 'killSwitch', 'autoReconnect', 'openvpnKillSwitch', 'notifications', 'shortcutEnabled']) {
    if (typeof patch[key] === 'boolean') out[key] = patch[key];
  }
  for (const key of ['selectedOpenvpnId', 'selectedSshId', 'selectedWireguardId']) {
    if (key in patch && (patch[key] === null || (typeof patch[key] === 'string' && patch[key].length < 100))) out[key] = patch[key];
  }
  if ('selectedServerId' in patch && (patch.selectedServerId === null || typeof patch.selectedServerId === 'string')) {
    out.selectedServerId = patch.selectedServerId;
  }
  if (Array.isArray(patch.proxiedApps)) {
    // process names only: no paths, no control chars
    out.proxiedApps = patch.proxiedApps
      .filter((a) => typeof a === 'string')
      .map((a) => path.win32.basename(a.trim()))
      .filter((a) => a.length > 0 && a.length < 256 && !/[\x00-\x1f]/.test(a))
      .slice(0, 500);
  }
  if (Array.isArray(patch.servers)) {
    out.servers = patch.servers.filter(isValidServer).slice(0, MAX_SERVERS);
  }
  if (Array.isArray(patch.subscriptions)) {
    out.subscriptions = patch.subscriptions
      .filter((s) => s && typeof s === 'object' && typeof s.url === 'string' && /^https?:\/\//i.test(s.url))
      .slice(0, 200);
  }
  return out;
}

const PROTOCOLS = ['vless', 'vmess', 'trojan', 'shadowsocks', 'hysteria2', 'tuic'];

function isValidServer(s) {
  if (!s || typeof s !== 'object') return false;
  if (typeof s.id !== 'string' || typeof s.server !== 'string') return false;
  if (!PROTOCOLS.includes(String(s.protocol).toLowerCase())) return false;
  const port = Number(s.serverPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  // hostnames / IPs only
  return /^[A-Za-z0-9.\-:_\[\]]{1,255}$/.test(s.server);
}

// Windows: store.json is encrypted with the OS user's key (DPAPI via Electron safeStorage) because it holds
// server credentials. macOS keeps plaintext 0600 (safeStorage there would trigger Keychain prompts for an
// unsigned app). Old plaintext files are read transparently and re-saved encrypted.
const ENC_PREFIX = 'INFXENC1:';

function getSafeStorage() {
  if (process.platform !== 'win32') return null;
  try {
    const { safeStorage } = require('electron');
    return safeStorage && safeStorage.isEncryptionAvailable() ? safeStorage : null;
  } catch (e) {
    return null;
  }
}

function decodeStore(raw) {
  const text = raw.toString('utf-8');
  if (text.startsWith(ENC_PREFIX)) {
    const ss = getSafeStorage();
    if (!ss) throw new Error('encrypted store but OS encryption is unavailable');
    return JSON.parse(ss.decryptString(Buffer.from(text.slice(ENC_PREFIX.length), 'base64')));
  }
  return JSON.parse(text.replace(/^﻿/, ''));
}

function encodeStore(state) {
  const json = JSON.stringify(state, null, 2);
  const ss = getSafeStorage();
  return ss ? ENC_PREFIX + ss.encryptString(json).toString('base64') : json;
}

function normalize(loaded) {
  const state = { ...DEFAULT_STATE, ...loaded, ...sanitizePatch(loaded) };
  for (const key of Object.keys(ENUMS)) {
    if (!ENUMS[key].includes(state[key])) state[key] = DEFAULT_STATE[key];
  }
  if (!Array.isArray(state.openvpnProfiles)) state.openvpnProfiles = [];
  if (!Array.isArray(state.sshProfiles)) state.sshProfiles = [];
  if (!Array.isArray(state.wireguardProfiles)) state.wireguardProfiles = [];
  if (!Array.isArray(state.servers)) state.servers = [];
  if (!Array.isArray(state.subscriptions)) state.subscriptions = [];
  for (const key of ['mixedPort', 'clashApiPort']) {
    const p = Number(state[key]);
    if (!Number.isInteger(p) || p < 1024 || p > 65534) state[key] = DEFAULT_STATE[key];
  }
  return state;
}

function loadState() {
  const storeFile = getStoreFile();
  // Main file first, then the last good backup. A file we cannot read is renamed aside (never overwritten),
  // so user configs are not lost to a bad write, a crash or an update.
  for (const file of [storeFile, storeFile + '.bak']) {
    if (!fs.existsSync(file)) continue;
    try {
      const state = normalize(decodeStore(fs.readFileSync(file)));
      if (file !== storeFile) {
        console.error('store.json unreadable, restored from backup');
        saveState(state);
      }
      return state;
    } catch (err) {
      console.error(`Error reading ${path.basename(file)}:`, err.message);
      if (file === storeFile) {
        try {
          fs.renameSync(file, `${file}.unreadable-${Date.now()}`);
        } catch (e) {}
      }
    }
  }
  // First start of this version on a PC that ran an older build: adopt the configs that build left behind.
  const migrated = migrateLegacyStore();
  if (migrated) {
    saveState(migrated);
    return migrated;
  }
  return { ...DEFAULT_STATE };
}

/**
 * Older builds kept store.json under other folder names (package name, no space) or next to a portable exe.
 * Only plaintext stores are adopted: an encrypted one belongs to another app identity's key and stays untouched.
 * The legacy file is copied, never moved or deleted.
 */
function legacyStoreCandidates() {
  const list = [];
  if (process.env.INFINIX_DATA_DIR) return list; // tests / demo data never pick up real configs
  const roots = [process.env.APPDATA, process.env.LOCALAPPDATA].filter(Boolean);
  for (const r of roots) {
    for (const name of ['infinix-vpn', 'InfinixVPN', 'INFINIX VPN', 'infinixvpn']) list.push(path.join(r, name, 'data', 'store.json'));
  }
  try {
    const exeDir = path.dirname(process.execPath);
    list.push(path.join(exeDir, 'data', 'store.json'));
    list.push(path.join(exeDir, 'resources', 'app', 'data', 'store.json'));
  } catch (e) {}
  const own = path.resolve(getStoreFile()).toLowerCase();
  return [...new Set(list.map((f) => path.resolve(f)))].filter((f) => f.toLowerCase() !== own);
}

function migrateLegacyStore() {
  for (const file of legacyStoreCandidates()) {
    try {
      if (!fs.existsSync(file)) continue;
      const buf = fs.readFileSync(file);
      if (buf.slice(0, ENC_PREFIX.length).toString('utf-8') === ENC_PREFIX) continue;
      const state = normalize(JSON.parse(buf.toString('utf-8')));
      if (!Array.isArray(state.servers) || (state.servers.length === 0 && state.subscriptions.length === 0 && state.openvpnProfiles.length === 0)) continue;
      console.log('Imported configs from an older installation: ' + file);
      return state;
    } catch (e) {}
  }
  return null;
}

function saveState(state) {
  const storeFile = getStoreFile();
  const tmp = storeFile + '.tmp';
  try {
    // 0600: store contains server credentials (UUIDs/passwords). Write-then-rename = never a half-written store.
    fs.writeFileSync(tmp, encodeStore(state), { encoding: 'utf-8', mode: 0o600 });
    if (fs.existsSync(storeFile)) {
      try {
        fs.copyFileSync(storeFile, storeFile + '.bak');
      } catch (e) {}
    }
    fs.renameSync(tmp, storeFile);
    return true;
  } catch (err) {
    console.error('Error saving store.json:', err);
    try {
      fs.rmSync(tmp, { force: true });
    } catch (e) {}
    return false;
  }
}

module.exports = {
  loadState,
  saveState,
  sanitizePatch,
  isValidServer
};
