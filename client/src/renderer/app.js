// State Container
let state = {
  theme: 'dark', // dark | light
  language: 'en', // en | fa | ru | ar | zh | tr
  isConnected: false,
  selectedServerId: null,
  mode: 'system', // system | perApp | tun
  coreType: 'singbox', // singbox | xray
  bypassIran: true,
  killSwitch: false,
  autoReconnect: true,
  notifications: true,
  shortcutEnabled: true,
  servers: [],
  proxiedApps: [],
  subscriptions: [],
  vpnType: 'v2ray', // v2ray | openvpn | ssh | wireguard
  selectedOpenvpnId: null,
  openvpnKillSwitch: false,
  openvpnProfiles: [] // read-only from main (no config text / passwords)
};

const PLATFORM = (window.api && window.api.platform) || 'win32';
const IS_WIN = PLATFORM === 'win32';
const IS_ANDROID = PLATFORM === 'android';
const OS_NAME = PLATFORM === 'android' ? 'Android' : PLATFORM === 'darwin' ? 'macOS' : PLATFORM === 'linux' ? 'Linux' : 'Windows';
document.documentElement.setAttribute('data-platform', PLATFORM);

let runningApps = [];
let timerInterval = null;
let timerSeconds = 0;
let connectedStartTime = null;
let latestSbDownloadUrl = null;
let latestXrayDownloadUrl = null;

// DOM Elements
const dashboardRoot = document.getElementById('tab-dashboard');
const btnPower = document.getElementById('btn-power');
const connStatusBadge = document.getElementById('conn-status-badge');
const connStatusText = document.getElementById('conn-status-text');
const connectTitle = document.getElementById('connect-title');
const connectSubtitle = document.getElementById('connect-subtitle');
const connTimer = document.getElementById('conn-timer');

const selectLanguage = document.getElementById('select-language');
const selectLanguageHeader = document.getElementById('select-language-header');
const btnThemeToggle = document.getElementById('btn-theme-toggle');
const themeIconSun = document.getElementById('theme-icon-sun');
const themeIconMoon = document.getElementById('theme-icon-moon');

// Core Switcher & Updates Elements
const btnOpenCoreUpdates = document.getElementById('btn-open-core-updates');
const btnCoreSingbox = document.getElementById('btn-core-singbox');
const btnCoreXray = document.getElementById('btn-core-xray');
const badgeSbVersion = document.getElementById('badge-sb-version');
const badgeXrayVersion = document.getElementById('badge-xray-version');

// Core Update Modal Elements
const coreUpdateModal = document.getElementById('core-update-modal');
const btnCloseCoreUpdate = document.getElementById('btn-close-core-update');
const btnDismissCoreUpdate = document.getElementById('btn-dismiss-core-update');
const btnRecheckUpdates = document.getElementById('btn-recheck-updates');
const btnUpdateSingbox = document.getElementById('btn-update-singbox');
const btnUpdateXray = document.getElementById('btn-update-xray');
const btnUpdateAllCores = document.getElementById('btn-update-all-cores');

const cucAdminBanner = document.getElementById('cuc-admin-banner');
const cucAdminTitle = document.getElementById('cuc-admin-title');
const cucAdminDesc = document.getElementById('cuc-admin-desc');
const btnRelaunchAdminUpdate = document.getElementById('btn-relaunch-admin-update');

// Admin Prompt Modal Elements
const adminPromptModal = document.getElementById('admin-prompt-modal');
const btnCloseAdminPrompt = document.getElementById('btn-close-admin-prompt');
const btnCancelAdminPrompt = document.getElementById('btn-cancel-admin-prompt');
const btnConfirmAdminPrompt = document.getElementById('btn-confirm-admin-prompt');

let pendingTargetCore = 'all';

const sbInstalledVer = document.getElementById('sb-installed-ver');
const sbLatestVer = document.getElementById('sb-latest-ver');
const xrayInstalledVer = document.getElementById('xray-installed-ver');
const xrayLatestVer = document.getElementById('xray-latest-ver');

const cucStatusSb = document.getElementById('cuc-status-sb');
const cucStatusXray = document.getElementById('cuc-status-xray');
const sbProgressBox = document.getElementById('sb-progress-box');
const sbProgressFill = document.getElementById('sb-progress-fill');
const sbProgressText = document.getElementById('sb-progress-text');
const xrayProgressBox = document.getElementById('xray-progress-box');
const xrayProgressFill = document.getElementById('xray-progress-fill');
const xrayProgressText = document.getElementById('xray-progress-text');
const cucGeneralMsg = document.getElementById('cuc-general-msg');

const asProtocol = document.getElementById('as-protocol');
const asName = document.getElementById('as-name');
const asAddress = document.getElementById('as-address');
const asPing = document.getElementById('as-ping');
const btnLocationCard = document.getElementById('btn-location-card');
const btnQuickTest = document.getElementById('btn-quick-test');
const btnCopyProxy = document.getElementById('btn-copy-proxy');
const localProxyAddr = document.getElementById('local-proxy-addr');

const liveDownSpeed = document.getElementById('live-down-speed');
const liveUpSpeed = document.getElementById('live-up-speed');
const liveDownTotal = document.getElementById('live-down-total');
const liveUpTotal = document.getElementById('live-up-total');

const navServerCount = document.getElementById('nav-server-count');
const navAppCount = document.getElementById('nav-app-count');

const serversContainer = document.getElementById('servers-container');
const inputSearchServer = document.getElementById('input-search-server');
const btnTestAllPing = document.getElementById('btn-test-all-ping');
const btnSortPing = document.getElementById('btn-sort-ping');
const btnImportModal = document.getElementById('btn-import-modal');
const btnClearAll = document.getElementById('btn-clear-all');

const appsContainer = document.getElementById('apps-container');
const inputSearchApp = document.getElementById('input-search-app');
const btnRefreshApps = document.getElementById('btn-refresh-apps');
const btnAddCustomApp = document.getElementById('btn-add-custom-app');

const subsContainer = document.getElementById('subs-container');
const inputSubName = document.getElementById('input-sub-name');
const inputSubUrl = document.getElementById('input-sub-url');
const btnAddSub = document.getElementById('btn-add-sub');

const logsContainer = document.getElementById('logs-container');
const btnClearLogs = document.getElementById('btn-clear-logs');

const importModal = document.getElementById('import-modal');
const btnCloseImport = document.getElementById('btn-close-import');
const btnPasteClipboard = document.getElementById('btn-paste-clipboard');
const btnConfirmImport = document.getElementById('btn-confirm-import');
const importTextarea = document.getElementById('import-textarea');

const chkBypassIran = document.getElementById('chk-bypass-iran');
const chkKillSwitch = document.getElementById('chk-kill-switch');
const chkAutoReconnect = document.getElementById('chk-auto-reconnect');
const chkNotifications = document.getElementById('chk-notifications');
const chkShortcut = document.getElementById('chk-shortcut');
const shortcutDescEl = document.getElementById('shortcut-desc');
let shortcutInfo = null;
const modeDesc = document.getElementById('mode-desc');
const chkOvpnKillSwitch = document.getElementById('chk-ovpn-kill-switch');
const sessionState = document.getElementById('session-state');

// Dashboard cards
const asFlag = document.getElementById('as-flag');
const btnSmartLocation = document.getElementById('btn-smart-location');
const smartFlag = document.getElementById('smart-flag');
const smartName = document.getElementById('smart-name');
const smartMeta = document.getElementById('smart-meta');
const btnRecentLocation = document.getElementById('btn-recent-location');
const recentFlag = document.getElementById('recent-flag');
const recentName = document.getElementById('recent-name');
const recentMeta = document.getElementById('recent-meta');
const timeWeek = document.getElementById('time-week');
const timeBars = document.getElementById('time-bars');
const btnProtocolCard = document.getElementById('btn-protocol-card');
const protocolName = document.getElementById('protocol-name');
const protocolMode = document.getElementById('protocol-mode');
const btnOpenApps = document.getElementById('btn-open-apps');

// OpenVPN
const ovpnContainer = document.getElementById('ovpn-container');
const btnOvpnImport = document.getElementById('btn-ovpn-import');
const btnOvpnPaste = document.getElementById('btn-ovpn-paste');
const ovpnPasteModal = document.getElementById('ovpn-paste-modal');
const ovpnPasteName = document.getElementById('ovpn-paste-name');
const ovpnPasteText = document.getElementById('ovpn-paste-text');
const ovpnPasteUser = document.getElementById('ovpn-paste-user');
const ovpnPastePass = document.getElementById('ovpn-paste-pass');
const btnOvpnPasteConfirm = document.getElementById('btn-ovpn-paste-confirm');
const btnOvpnPasteCancel = document.getElementById('btn-ovpn-paste-cancel');
const btnCloseOvpnPaste = document.getElementById('btn-close-ovpn-paste');
const ovpnEditModal = document.getElementById('ovpn-edit-modal');
const ovpnEditName = document.getElementById('ovpn-edit-name');
const ovpnEditUser = document.getElementById('ovpn-edit-user');
const ovpnEditPass = document.getElementById('ovpn-edit-pass');
const btnOvpnPassEye = document.getElementById('btn-ovpn-pass-eye');
const chkOvpnClearPass = document.getElementById('chk-ovpn-clear-pass');
const rowOvpnClearPass = document.getElementById('row-ovpn-clear-pass');
const btnOvpnEditSave = document.getElementById('btn-ovpn-edit-save');
const btnOvpnEditCancel = document.getElementById('btn-ovpn-edit-cancel');
const btnCloseOvpnEdit = document.getElementById('btn-close-ovpn-edit');
let ovpnEditingId = null;

// Confirm dialog + toasts
const confirmModal = document.getElementById('confirm-modal');
const confirmTitle = document.getElementById('confirm-title');
const confirmMessage = document.getElementById('confirm-message');
const confirmInput = document.getElementById('confirm-input');
const btnConfirmOk = document.getElementById('btn-confirm-ok');
const btnConfirmCancel = document.getElementById('btn-confirm-cancel');
const toastRegion = document.getElementById('toast-region');

// QR Code Scanner Elements
const qrModal = document.getElementById('qr-modal');
const qrModalTitle = document.getElementById('qr-modal-title');
const qrModalDesc = document.getElementById('qr-modal-desc');
const btnCloseQr = document.getElementById('btn-close-qr');
const btnCancelQr = document.getElementById('btn-cancel-qr');
const qrVideo = document.getElementById('qr-video');
const qrCanvas = document.getElementById('qr-canvas');
const qrCameraError = document.getElementById('qr-camera-error');
const qrErrorMsg = document.getElementById('qr-error-msg');
const qrCameraSelect = document.getElementById('qr-camera-select');
const qrFileInput = document.getElementById('qr-file-input');
const btnQrBrowseFile = document.getElementById('btn-qr-browse-file');
const btnScanQrServer = document.getElementById('btn-scan-qr-server');
const btnScanQrSub = document.getElementById('btn-scan-qr-sub');
const btnScanQrImport = document.getElementById('btn-scan-qr-import');

let qrScannerActive = false;
let qrStream = null;
let qrAnimFrameId = null;
let qrTargetMode = 'config'; // 'config' or 'sub'

// --- TRANSLATION HELPER ---
function getDict(lang) {
  const all = window.I18N || {};
  return all[lang] || all.en || {};
}

// Placeholders: {os} is the platform name; extra vars ({n}, {name}) come from `vars`.
function t(key, vars) {
  const dict = getDict(state.language);
  let str = dict[key] || (window.I18N && window.I18N.en && window.I18N.en[key]) || key;
  str = str.replace(/\{os\}/g, OS_NAME);
  if (vars) {
    Object.keys(vars).forEach((k) => {
      str = str.split(`{${k}}`).join(String(vars[k]));
    });
  }
  return str;
}

// Global shortcut description: "Press {key} …" plus a warning when another app owns the combination
async function refreshShortcutInfo() {
  try {
    if (window.api.getShortcutInfo) shortcutInfo = await window.api.getShortcutInfo();
  } catch (e) {}
  renderShortcutDesc();
}

function renderShortcutDesc() {
  if (!shortcutDescEl) return;
  const label = (shortcutInfo && shortcutInfo.label) || ((window.api && window.api.platform) === 'darwin' ? '⌘⌥⇧V' : 'Ctrl+Alt+Shift+V');
  let text = t('shortcutDesc').replace('{key}', label);
  if (shortcutInfo && state.shortcutEnabled !== false && !shortcutInfo.registered) text += ' — ' + t('shortcutTaken');
  shortcutDescEl.textContent = text;
}

function applyLanguage(lang) {
  state.language = lang;
  const dict = getDict(lang);

  document.documentElement.lang = lang;
  document.documentElement.dir = dict.dir || 'ltr';
  selectLanguage.value = lang;
  if (selectLanguageHeader) selectLanguageHeader.value = lang;

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (dict[key]) el.textContent = t(key);
  });

  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (dict[key]) el.setAttribute('placeholder', t(key));
  });

  document.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    const key = el.getAttribute('data-i18n-aria');
    if (dict[key]) el.setAttribute('aria-label', t(key));
  });

  document.querySelectorAll('[data-tooltip-key]').forEach((el) => {
    const key = el.getAttribute('data-tooltip-key');
    if (dict[key]) {
      el.setAttribute('title', t(key));
      if (!el.querySelector('.nav-label')) el.setAttribute('aria-label', t(key));
    }
  });

  // Re-render UI components with new language
  setConnectionPhase(connectionPhase);
  updateModeDesc();
  updateCoreUI(state.coreType || 'singbox');
  renderActiveServer();
  renderServers();
  renderSubs();
  renderApps();
  renderOvpnProfiles();
  if (window.tunnels) window.tunnels.render();
  renderTimeProtected();
  renderShortcutDesc();
  renderPerAppBanner();
  renderAppsLive();
}

function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  themeIconSun.classList.toggle('is-hidden', theme !== 'light');
  themeIconMoon.classList.toggle('is-hidden', theme === 'light');
  document.querySelectorAll('input[name="themeChoice"]').forEach((r) => {
    r.checked = r.value === theme;
  });
}

// Log console: keep only the last MAX_LOG_LINES and paint at most once per frame. The old `textContent +=`
// rebuilt the whole (unbounded) text on every core log line → memory and CPU grew all session long.
const MAX_LOG_LINES = 1500;
let logLines = [];
let logPaintQueued = false;

function setLogLines(lines) {
  logLines = lines.slice(-MAX_LOG_LINES);
  queueLogPaint();
}

// Repainting the whole log box (up to 1500 lines) is the expensive part, so it only happens while the box is on
// screen and at most ~3 times per second; lines that arrive on other tabs are painted once when Logs is opened.
const LOG_PAINT_MIN_MS = 300;
let logsDirty = false;
let lastLogPaint = 0;

function logsVisible() {
  return !!(logsContainer && logsContainer.offsetParent !== null && !document.hidden);
}

function queueLogPaint() {
  if (!logsContainer) return;
  logsDirty = true;
  if (logPaintQueued || !logsVisible()) return;
  logPaintQueued = true;
  const wait = Math.max(0, LOG_PAINT_MIN_MS - (Date.now() - lastLogPaint));
  setTimeout(() => requestAnimationFrame(() => {
    logPaintQueued = false;
    if (!logsVisible()) return; // stays dirty until shown
    logsDirty = false;
    lastLogPaint = Date.now();
    const stick = logsContainer.scrollHeight - logsContainer.scrollTop - logsContainer.clientHeight < 40;
    logsContainer.textContent = logLines.length ? logLines.join('\n') + '\n' : '';
    if (stick) logsContainer.scrollTop = logsContainer.scrollHeight; // don't yank the view while the user reads older lines
  }), wait);
}

// accepts one line or a batch (Android sends batches)
function appendLog(line) {
  if (!logsContainer) return;
  if (Array.isArray(line)) line.forEach((l) => logLines.push(String(l)));
  else logLines.push(String(line));
  if (logLines.length > MAX_LOG_LINES) logLines.splice(0, logLines.length - MAX_LOG_LINES);
  queueLogPaint();
}

// ========================================================
// TOASTS & CONFIRM DIALOG (replace alert / confirm / prompt)
// ========================================================
const CLOSE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" focusable="false"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';

function showToast(message, type = 'info', timeout = 4500) {
  if (!toastRegion) return;
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');

  const msg = document.createElement('div');
  msg.className = 'toast-msg';
  msg.textContent = String(message || '');
  toast.appendChild(msg);

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'btn-icon';
  close.setAttribute('aria-label', t('btnClose'));
  close.innerHTML = CLOSE_ICON;
  toast.appendChild(close);

  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    toast.classList.add('is-leaving');
    setTimeout(() => toast.remove(), 180);
  };
  close.addEventListener('click', remove);
  if (timeout > 0) setTimeout(remove, timeout);

  toastRegion.appendChild(toast);
  while (toastRegion.children.length > 4) toastRegion.firstElementChild.remove();
}

let confirmResolver = null;
let confirmReturnFocus = null;

// Resolves true/false, or the entered string (null on cancel) when `input` is given.
function showConfirm({ title, message, okText, danger = false, input = null } = {}) {
  if (confirmResolver) closeConfirm(input ? null : false);
  confirmReturnFocus = document.activeElement;
  confirmTitle.textContent = title || t('confirmTitle');
  confirmMessage.textContent = message || '';
  btnConfirmOk.textContent = okText || t('btnConfirm');
  btnConfirmOk.className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
  confirmInput.hidden = !input;
  confirmInput.value = (input && input.value) || '';
  confirmInput.placeholder = (input && input.placeholder) || '';
  confirmModal.dataset.mode = input ? 'prompt' : 'confirm';
  confirmModal.classList.add('active');
  setTimeout(() => (input ? confirmInput : btnConfirmOk).focus(), 30);
  return new Promise((resolve) => {
    confirmResolver = resolve;
  });
}

function closeConfirm(result) {
  confirmModal.classList.remove('active');
  const resolve = confirmResolver;
  confirmResolver = null;
  if (confirmReturnFocus && confirmReturnFocus.focus) confirmReturnFocus.focus();
  if (resolve) resolve(result);
}

function setupConfirmDialog() {
  btnConfirmOk.addEventListener('click', () => {
    closeConfirm(confirmModal.dataset.mode === 'prompt' ? confirmInput.value : true);
  });
  btnConfirmCancel.addEventListener('click', () => {
    closeConfirm(confirmModal.dataset.mode === 'prompt' ? null : false);
  });
  confirmInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') btnConfirmOk.click();
  });
}

// Escape closes the top-most open modal through its own close/cancel button.
function setupModalKeyboard() {
  const closers = {
    'confirm-modal': btnConfirmCancel,
    'qr-modal': btnCancelQr,
    'import-modal': btnCloseImport,
    'core-update-modal': btnCloseCoreUpdate,
    'admin-prompt-modal': btnCancelAdminPrompt,
    'ovpn-paste-modal': btnOvpnPasteCancel,
    'ovpn-edit-modal': btnOvpnEditCancel
  };
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = ['confirm-modal', 'qr-modal', 'admin-prompt-modal', 'ovpn-edit-modal', 'ovpn-paste-modal', 'import-modal', 'core-update-modal']
      .map((id) => document.getElementById(id))
      .find((m) => m && m.classList.contains('active'));
    if (open && closers[open.id]) {
      e.preventDefault();
      closers[open.id].click();
    }
  });
  // Clicking the dimmed backdrop closes too
  Object.keys(closers).forEach((id) => {
    const overlay = document.getElementById(id);
    if (!overlay) return;
    overlay.addEventListener('mousedown', (e) => {
      if (e.target === overlay) closers[id].click();
    });
  });
}

// ========================================================
// CONNECTION PHASE STATE MACHINE
// phases: disconnected | connecting | connected | disconnecting | error | reconnecting
// Drives data-phase on #tab-dashboard and #conn-status-badge; CSS does the animation.
// ========================================================
const PHASES = ['disconnected', 'connecting', 'connected', 'disconnecting', 'error', 'reconnecting'];
const PHASE_COPY = {
  disconnected: { title: 'statusNotConnected', sub: 'subUnprotected', badge: 'connDisconnected', aria: 'powerConnect' },
  connecting: { title: 'statusConnecting', sub: 'subConnectingCancel', badge: 'statusConnecting', aria: 'powerCancel' },
  connected: { title: 'statusConnected', sub: 'subProtected', badge: 'statusConnected', aria: 'powerDisconnect' },
  disconnecting: { title: 'statusDisconnecting', sub: 'subDisconnecting', badge: 'statusDisconnecting', aria: 'powerBusy' },
  error: { title: 'statusError', sub: 'subUnprotected', badge: 'statusError', aria: 'powerConnect' },
  reconnecting: { title: 'statusReconnecting', sub: 'subConnecting', badge: 'statusReconnecting', aria: 'powerDisconnect' }
};
const ERROR_HOLD_MS = 1100;

let connectionPhase = 'disconnected';
let railConnectRequested = false;
let connectInFlight = false;
let disconnectInFlight = false;
let connectSeq = 0; // bumped by every connect() and by cancelConnect(): a stale connect() result is ignored
let errorPhaseTimer = null;

function swapText(el, text) {
  if (!el || el.textContent === text) return;
  el.textContent = text;
  el.classList.remove('text-swap');
  void el.offsetWidth; // restart the fade-in animation
  el.classList.add('text-swap');
}

// The home screen's decorative loops (glow, wave rings, status dot) redrew every frame for as long as the app was
// open: ~90 % of a CPU core on the WebView render threads while just sitting connected (battery, heat, lag).
// They now play for a few seconds after every state change and then pause on their current frame; the busy
// phases (connecting / reconnecting / disconnecting) keep animating. Touching the power area wakes them again.
const MOTION_SETTLE_MS = 6000;
let motionSettleTimer = null;
document.addEventListener('pointerdown', (e) => {
  if (e.target && e.target.closest && e.target.closest('.power-stage')) settleMotionLater(connectionPhase);
}, { passive: true });

function settleMotionLater(phase) {
  clearTimeout(motionSettleTimer);
  document.documentElement.classList.remove('motion-settled');
  if (phase === 'connected' || phase === 'disconnected' || phase === 'error') {
    motionSettleTimer = setTimeout(() => document.documentElement.classList.add('motion-settled'), MOTION_SETTLE_MS);
  }
}
settleMotionLater(connectionPhase); // first screen (before any phase change)

function setConnectionPhase(phase, statusText) {
  if (!PHASES.includes(phase)) return;
  clearTimeout(errorPhaseTimer);
  const prev = connectionPhase;
  connectionPhase = phase;
  if (phase !== 'connected' && phase !== 'reconnecting') liveApps = [];
  renderAppsLive();

  const copy = PHASE_COPY[phase];
  dashboardRoot.setAttribute('data-phase', phase);
  connStatusBadge.setAttribute('data-phase', phase);
  settleMotionLater(phase);

  const busy = phase === 'disconnecting'; // connecting stays clickable: a second press cancels
  btnPower.setAttribute('aria-disabled', busy ? 'true' : 'false');
  btnPower.setAttribute('aria-busy', busy || phase === 'reconnecting' ? 'true' : 'false');
  btnPower.setAttribute('aria-label', `${t(copy.aria)} — ${t(copy.title)}`);

  swapText(connectTitle, t(copy.title));
  swapText(connectSubtitle, t(copy.sub));
  connStatusText.textContent = statusText || t(copy.badge);
  connStatusBadge.title = statusText || t(copy.badge);

  if (sessionState) {
    sessionState.textContent = t(phase === 'reconnecting' ? 'statusReconnecting' : 'statusConnected');
  }

  if (phase === 'connected') {
    if (prev !== 'connected' && prev !== 'reconnecting') startTimer(state.connectedAt);
    else if (!timerInterval) startTimer(state.connectedAt);
  } else if (phase !== 'reconnecting') {
    stopTimer();
  }

  if (phase !== 'connected' && phase !== 'reconnecting') {
    if (liveDownSpeed) liveDownSpeed.textContent = '0 B/s';
    if (liveUpSpeed) liveUpSpeed.textContent = '0 B/s';
  }

  if (phase === 'error') {
    errorPhaseTimer = setTimeout(() => setConnectionPhase('disconnected'), ERROR_HOLD_MS);
  }
}

// Kept for callers that only know connected/disconnected.
function updateConnectionUI(connected, customStatus) {
  setConnectionPhase(connected ? 'connected' : 'disconnected', customStatus);
}

window.__setPhaseForDemo = (p) => setConnectionPhase(p);

// --- INITIALIZATION ---
window.addEventListener('DOMContentLoaded', async () => {
  setupTabs();
  setupEvents();
  setupConfirmDialog();
  setupModalKeyboard();

  // Load initial state from backend
  const initialState = await window.api.getInitialState();
  if (initialState) {
    state = { ...state, ...initialState };
    if (state.connectedAt) {
      connectedStartTime = state.connectedAt;
    }
  }
  if (typeof state.killSwitch !== 'boolean') state.killSwitch = false;
  if (typeof state.autoReconnect !== 'boolean') state.autoReconnect = true;

  // One-time cleanup of duplicates saved by older versions (same link imported more than once)
  if (Array.isArray(state.servers)) {
    const seen = new Set();
    const unique = state.servers.filter((sv) => {
      const key = serverKey(sv);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (unique.length !== state.servers.length) {
      state.servers = unique;
      if (!unique.some((sv) => sv.id === state.selectedServerId)) state.selectedServerId = unique[0] ? unique[0].id : null;
      window.api.saveState({ servers: state.servers, selectedServerId: state.selectedServerId });
    }
  }
  if (typeof state.openvpnKillSwitch !== 'boolean') state.openvpnKillSwitch = false;
  // SSH / WireGuard engines exist on desktop only for now
  const vpnTypes = VPN_TYPES; // Android has SSH Direct + WireGuard too (native SshTunnel / Xray WireGuard)
  if (!vpnTypes.includes(state.vpnType)) state.vpnType = 'v2ray';
  if (!Array.isArray(state.openvpnProfiles)) state.openvpnProfiles = [];
  if (!Array.isArray(state.sshProfiles)) state.sshProfiles = [];
  if (!Array.isArray(state.wireguardProfiles)) state.wireguardProfiles = [];
  if (IS_ANDROID && (!state.mode || state.mode === 'system')) state.mode = 'tun';
  applyVpnType(state.vpnType);

  // Apply saved theme and language
  applyTheme(state.theme || 'dark');
  applyLanguage(state.language || 'en');

  // Set mode UI
  const modeRadios = document.querySelectorAll('input[name="proxyMode"]');
  modeRadios.forEach((radio) => {
    if (radio.value === state.mode) radio.checked = true;
    radio.addEventListener('change', async (e) => {
      const targetMode = e.target.value;
      const previousMode = state.mode;
      // picked from the home-screen rail: connect right away in that mode
      const connectAfter = railConnectRequested;
      railConnectRequested = false;
      if (targetMode === 'tun') {
        const ok = await ensureTunPrivileges(true);
        if (!ok) {
          selectModeRadio(previousMode === 'tun' ? 'system' : previousMode);
          return;
        }
      }

      state.mode = targetMode;
      updateModeDesc();
      renderPerAppBanner();
      await window.api.saveState({ mode: state.mode });
      if (connectionPhase === 'connected' || (connectAfter && (connectionPhase === 'disconnected' || connectionPhase === 'error'))) {
        await connect();
      }
    });
  });
  updateModeDesc();
  initModeRail();

  if (chkBypassIran) {
    chkBypassIran.checked = state.bypassIran;
    chkBypassIran.addEventListener('change', async (e) => {
      state.bypassIran = e.target.checked;
      await window.api.saveState({ bypassIran: state.bypassIran });
      if (state.bypassIran) {
        appendLog('[INFINIX Client] Bypass Iran enabled: domestic sites/IPs route directly.');
      } else {
        appendLog('[INFINIX Client] Bypass Iran disabled: all traffic routes through the tunnel.');
      }
      if (connectionPhase === 'connected') await connect();
    });
  }

  if (chkKillSwitch) {
    chkKillSwitch.checked = state.killSwitch;
    chkKillSwitch.addEventListener('change', async (e) => {
      state.killSwitch = e.target.checked;
      await window.api.saveState({ killSwitch: state.killSwitch });
    });
  }

  if (chkOvpnKillSwitch) {
    chkOvpnKillSwitch.checked = state.openvpnKillSwitch;
    chkOvpnKillSwitch.addEventListener('change', async (e) => {
      state.openvpnKillSwitch = e.target.checked;
      await window.api.saveState({ openvpnKillSwitch: state.openvpnKillSwitch });
    });
  }

  document.querySelectorAll('input[name="vpnType"], input[name="vpnTypeSettings"]').forEach((radio) => {
    radio.addEventListener('change', (e) => {
      if (e.target.checked) switchVpnType(e.target.value);
    });
  });

  if (chkNotifications) {
    chkNotifications.checked = state.notifications !== false;
    chkNotifications.addEventListener('change', async (e) => {
      state.notifications = e.target.checked;
      await window.api.saveState({ notifications: state.notifications });
    });
  }
  const btnTestNotification = document.getElementById('btn-test-notification');
  if (btnTestNotification) {
    btnTestNotification.addEventListener('click', async () => {
      const res = window.api.testNotification ? await window.api.testNotification() : null;
      if (!res || !res.supported || !res.shown) showToast(t('testNotificationFailed'), 'error');
      else showToast(t('testNotificationSent'), 'success');
    });
  }

  if (chkShortcut) {
    chkShortcut.checked = state.shortcutEnabled !== false;
    chkShortcut.addEventListener('change', async (e) => {
      state.shortcutEnabled = e.target.checked;
      await window.api.saveState({ shortcutEnabled: state.shortcutEnabled });
      await refreshShortcutInfo();
    });
    refreshShortcutInfo();
  }

  if (chkAutoReconnect) {
    chkAutoReconnect.checked = state.autoReconnect;
    chkAutoReconnect.addEventListener('change', async (e) => {
      state.autoReconnect = e.target.checked;
      await window.api.saveState({ autoReconnect: state.autoReconnect });
    });
  }

  // Update UI components
  setConnectionPhase(state.isConnected ? 'connected' : 'disconnected');
  updateCoreUI(state.coreType || 'singbox');
  loadCoreVersions();
  renderActiveServer();
  renderServers();
  renderSubs();
  renderOvpnProfiles();
  if (window.tunnels) window.tunnels.render();
  loadApps();

  // Core Switcher Button Handlers
  if (btnCoreSingbox) btnCoreSingbox.addEventListener('click', () => switchCore('singbox'));
  if (btnCoreXray) btnCoreXray.addEventListener('click', () => switchCore('xray'));

  // Core Updates Modal (Windows only — binaries are replaced in place)
  if (btnOpenCoreUpdates) btnOpenCoreUpdates.addEventListener('click', openCoreUpdatesModal);
  if (btnCloseCoreUpdate) btnCloseCoreUpdate.addEventListener('click', closeCoreUpdatesModal);
  if (btnDismissCoreUpdate) btnDismissCoreUpdate.addEventListener('click', closeCoreUpdatesModal);
  if (btnRecheckUpdates) btnRecheckUpdates.addEventListener('click', checkCoreUpdates);
  if (btnUpdateSingbox) btnUpdateSingbox.addEventListener('click', () => doUpdateCore('singbox'));
  if (btnUpdateXray) btnUpdateXray.addEventListener('click', () => doUpdateCore('xray'));
  if (btnUpdateAllCores) btnUpdateAllCores.addEventListener('click', doUpdateAllCores);
  if (btnRelaunchAdminUpdate) btnRelaunchAdminUpdate.addEventListener('click', () => showAdminRequiredModal('all'));
  if (btnCloseAdminPrompt) btnCloseAdminPrompt.addEventListener('click', closeAdminPromptModal);
  if (btnCancelAdminPrompt) btnCancelAdminPrompt.addEventListener('click', closeAdminPromptModal);
  if (btnConfirmAdminPrompt) {
    btnConfirmAdminPrompt.addEventListener('click', async () => {
      localStorage.setItem('pendingCoreUpdate', pendingTargetCore || 'all');
      closeAdminPromptModal();
      if (IS_WIN) await window.api.relaunchAsAdmin();
    });
  }

  // Check if app was relaunched as admin to fulfill a pending core update
  if (IS_WIN) checkPendingCoreUpdate();

  // Listen to Core Update Progress
  window.api.onCoreUpdateProgress((prog) => {
    const pBox = prog.coreType === 'singbox' ? sbProgressBox : xrayProgressBox;
    const pFill = prog.coreType === 'singbox' ? sbProgressFill : xrayProgressFill;
    const pText = prog.coreType === 'singbox' ? sbProgressText : xrayProgressText;
    if (pBox) pBox.style.display = 'flex';
    if (pFill && typeof prog.percent === 'number') {
      pFill.style.width = `${Math.max(0, Math.min(100, prog.percent))}%`;
    }
    if (pText && prog.status) {
      pText.textContent = prog.status;
    }
  });

  // Load existing logs
  const logs = await window.api.getLogs();
  if (logs && logs.length > 0) setLogLines(logs);

  // Main process connection events
  window.api.onStateChange((data) => {
    if (!data) return;
    if (data.server && data.server.id) {
      if (data.vpnType === 'openvpn') state.selectedOpenvpnId = data.server.id;
      else if (data.vpnType === 'ssh') state.selectedSshId = data.server.id;
      else if (data.vpnType === 'wireguard') state.selectedWireguardId = data.server.id;
      else state.selectedServerId = data.server.id;
    }
    const wasUp = connectionPhase === 'connected' || connectionPhase === 'reconnecting';
    state.isConnected = !!data.connected;
    if (data.connectedAt) {
      state.connectedAt = data.connectedAt;
      connectedStartTime = data.connectedAt;
    } else if (!data.connected && !data.reconnecting) {
      state.connectedAt = null;
      connectedStartTime = null;
    }

    if (data.reconnecting) {
      setConnectionPhase('reconnecting', data.statusText);
    } else if (connectInFlight || disconnectInFlight) {
      // The pending connect()/disconnect() call settles the phase itself.
    } else if (data.connected) {
      if (!wasUp) {
        showToast(t('statusConnected'), 'success');
      }
      setConnectionPhase('connected', data.statusText);
    } else {
      if (wasUp) {
        // Not user-initiated (no disconnect in flight): treat as a drop.
        showToast(data.statusText || data.error || t('connectionDropped'), 'warning');
      }
      if (data.error && wasUp) {
        setConnectionPhase('error', data.statusText);
      } else {
        setConnectionPhase('disconnected', data.statusText);
      }
    }
    renderActiveServer();
  });

  window.api.onLogReceived((log) => {
    appendLog(log);
  });

  // Server certificate could not be verified (self-signed / non-compliant). Trust it only for this server, on request.
  if (window.api.onTlsVerifyFailed) {
    window.api.onTlsVerifyFailed(async ({ serverId, serverName, reason }) => {
      const server = state.servers.find((x) => x.id === serverId);
      if (!server || server.allowInsecure) return;
      const ok = await showConfirm({
        title: t('tlsUntrustedTitle'),
        message: t('tlsUntrustedMsg', { name: serverName || server.tag, reason: reason || '-' }),
        okText: t('tlsTrustBtn'),
        danger: true
      });
      if (!ok) return;
      server.allowInsecure = true;
      await window.api.saveState({ servers: state.servers });
      state.selectedServerId = server.id;
      if (connectionPhase === 'connected' || connectionPhase === 'reconnecting') await disconnect();
      await connect();
    });
  }

  window.api.onPingUpdated((updatedServer) => {
    const s = state.servers.find((x) => x.id === updatedServer.id);
    if (s) {
      s.latency = updatedServer.latency;
      s.latencyText = updatedServer.latencyText;
      s.latencyColor = updatedServer.latencyColor;
      renderServers();
      if (state.selectedServerId === s.id) {
        renderActiveServer();
      }
    }
  });

  // Live traffic and speeds
  window.api.onTrafficUpdated((traffic) => {
    if (liveDownSpeed && traffic.downSpeedStr) liveDownSpeed.textContent = traffic.downSpeedStr;
    if (liveUpSpeed && traffic.upSpeedStr) liveUpSpeed.textContent = traffic.upSpeedStr;
    if (liveDownTotal && traffic.downTotalStr) liveDownTotal.textContent = traffic.downTotalStr;
    if (liveUpTotal && traffic.upTotalStr) liveUpTotal.textContent = traffic.upTotalStr;
  });

  // Daily data usage (all engines) and per-app live traffic (sing-box only)
  if (window.api.getUsage) {
    window.api.getUsage().then((days) => {
      usageDays = days || [];
      renderTimeProtected();
    });
    window.api.onUsageUpdated((days) => {
      usageDays = days || [];
      renderTimeProtected();
    });
    window.api.onAppsTraffic((apps) => {
      liveApps = apps || [];
      renderAppsLive();
    });
  }
  document.querySelectorAll('input[name="usageView"]').forEach((r) => {
    r.checked = r.value === usageView;
    r.addEventListener('change', (e) => {
      usageView = e.target.value;
      try {
        localStorage.setItem('infinix.usageView', usageView);
      } catch (err) {}
      renderTimeProtected();
    });
  });
  const btnPerAppToggle = document.getElementById('btn-perapp-toggle');
  if (btnPerAppToggle) {
    btnPerAppToggle.addEventListener('click', () => {
      // same path as Settings → Connection (saves, reconnects if needed)
      const fallbackMode = IS_ANDROID ? 'tun' : 'system';
      const radio = document.querySelector(`input[name="proxyMode"][value="${state.mode === 'perApp' ? fallbackMode : 'perApp'}"]`);
      if (radio) {
        radio.checked = true;
        radio.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
  }
  renderPerAppBanner();
});

// ========================================================
// DATA USAGE / LIVE APPS / PER-APP BANNER
// ========================================================
let usageDays = [];
let liveApps = [];
let usageView = (() => {
  try {
    return localStorage.getItem('infinix.usageView') === 'data' ? 'data' : 'time';
  } catch (e) {
    return 'time';
  }
})();

/** Ping label in the current UI language (stored latencyText may be in the language of an earlier session). */
function latencyLabel(server) {
  if (!server) return '-';
  if (server.latency > 0) return `${server.latency}ms`;
  if (server.latency < 0) return t('pingTimeout'); // -1 = tested and no answer; 0/undefined = not tested yet
  return '-';
}

function formatBytesShort(b) {
  b = Number(b) || 0;
  if (b < 1024) return `${Math.round(b)} B`;
  if (b < 1048576) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1073741824) return `${(b / 1048576).toFixed(1)} MB`;
  return `${(b / 1073741824).toFixed(2)} GB`;
}

function renderAppsLive() {
  const section = document.getElementById('apps-live');
  const grid = document.getElementById('apps-live-grid');
  const note = document.getElementById('apps-live-note');
  if (!section || !grid) return;
  const connected = connectionPhase === 'connected' || connectionPhase === 'reconnecting';
  // sing-box reports apps itself; with OpenVPN the macOS build reads per-app traffic from the OS
  const isMac = ((window.api && window.api.platform) || '') === 'darwin';
  const perAppUnavailable = state.vpnType === 'openvpn' ? !isMac : (state.vpnType === 'v2ray' && !IS_ANDROID && state.coreType === 'xray');
  section.hidden = !connected;
  if (!connected) return;
  if (IS_ANDROID) {
    // Android gives a client app no per-app byte counters: show WHICH apps use the tunnel, never fake numbers
    const pkgs = state.mode === 'perApp' ? state.proxiedApps || [] : [];
    if (!pkgs.length) {
      grid.textContent = '';
      note.textContent = t('appsLiveAllApps');
      return;
    }
    if (!runningApps.length && !renderAppsLive.loading) {
      renderAppsLive.loading = true;
      loadApps().finally(() => renderAppsLive());
    }
    note.textContent = '';
    grid.innerHTML = pkgs
      .map((pkg) => {
        const app = runningApps.find((a) => a.exeName === pkg) || { exeName: pkg, title: pkg };
        const name = app.title || pkg;
        return `<div class="app-live-card is-active">
        ${appIconHtml(app)}
        <span class="alc-body">
          <strong class="alc-name" title="${escapeHtml(name)}">${escapeHtml(name)}</strong>
          <span class="alc-total">${escapeHtml(t('appsLiveViaVpn'))}</span>
        </span>
      </div>`;
      })
      .join('');
    return;
  }
  if (perAppUnavailable) {
    grid.textContent = '';
    note.textContent = t('appsLiveUnavailable');
    return;
  }
  note.textContent = liveApps.length ? '' : t('appsLiveEmpty');
  grid.innerHTML = liveApps
    .map((a) => {
      const active = a.connections > 0;
      return `<div class="app-live-card${active ? ' is-active' : ''}">
        ${appIconHtml({ exeName: a.name, icon: a.icon })}
        <span class="alc-body">
          <strong class="alc-name" title="${escapeHtml(a.name)}">${escapeHtml(a.name)}</strong>
          <span class="alc-speed"><span class="alc-down">↓ ${escapeHtml(formatBytesShort(a.downSpeed))}/s</span><span class="alc-up">↑ ${escapeHtml(formatBytesShort(a.upSpeed))}/s</span></span>
          <span class="alc-total">${escapeHtml(formatBytesShort(a.down))} · ${escapeHtml(formatBytesShort(a.up))}</span>
        </span>
      </div>`;
    })
    .join('');
}

function renderPerAppBanner() {
  const banner = document.getElementById('perapp-banner');
  if (!banner) return;
  const on = state.mode === 'perApp';
  banner.classList.toggle('is-on', on);
  document.getElementById('perapp-banner-title').textContent = t(on ? 'perAppOnTitle' : 'perAppOffTitle');
  document.getElementById('perapp-banner-desc').textContent = t(on ? 'perAppOnDesc' : 'perAppOffDesc');
  const btn = document.getElementById('btn-perapp-toggle');
  btn.textContent = t(on ? 'perAppTurnOff' : 'perAppTurnOn');
  btn.className = `btn btn-sm ${on ? 'btn-secondary' : 'btn-primary'}`;
}

// ========================================================
// Client TYPE (V2Ray / OpenVPN)
// ========================================================
const VPN_TYPES = ['v2ray', 'openvpn', 'ssh', 'wireguard'];

function isTunnelType(type = state.vpnType) {
  return type === 'ssh' || type === 'wireguard';
}

function applyVpnType(type) {
  state.vpnType = VPN_TYPES.includes(type) ? type : 'v2ray';
  const isOvpn = state.vpnType === 'openvpn';
  document.documentElement.setAttribute('data-vpn', state.vpnType);
  document.querySelectorAll('input[name="vpnType"], input[name="vpnTypeSettings"]').forEach((r) => {
    r.checked = r.value === state.vpnType;
  });
  // V2Ray-only features: visible but greyed and non-interactive (with an explanation note).
  document.querySelectorAll('.v2ray-feature').forEach((el) => {
    el.inert = state.vpnType !== 'v2ray';
  });
  // Kill switch / Iran bypass: V2Ray, SSH and WireGuard (sing-box) — not OpenVPN
  document.querySelectorAll('.route-feature').forEach((el) => {
    el.inert = isOvpn;
  });
  if (navServerCount) {
    const counts = {
      openvpn: (state.openvpnProfiles || []).length,
      ssh: (state.sshProfiles || []).length,
      wireguard: (state.wireguardProfiles || []).length
    };
    navServerCount.textContent = state.vpnType in counts ? counts[state.vpnType] : state.servers.length;
  }
}

async function switchVpnType(type) {
  if (type === state.vpnType) return;
  if (disconnectInFlight) {
    applyVpnType(state.vpnType);
    return;
  }
  // switching protocol while connecting: cancel the attempt first
  if (connectInFlight) await cancelConnect();
  if (connectionPhase === 'connected' || connectionPhase === 'reconnecting') await disconnect();
  applyVpnType(type);
  await window.api.saveState({ vpnType: state.vpnType });
  renderActiveServer();
  if (type === 'openvpn') renderOvpnProfiles();
  else if (isTunnelType(type)) window.tunnels.render();
  else renderServers();
}

function getSelectedOvpn() {
  const list = state.openvpnProfiles || [];
  if (!list.length) return null;
  return list.find((p) => p.id === state.selectedOpenvpnId) || null;
}

function selectModeRadio(mode) {
  const radio = document.querySelector(`input[name="proxyMode"][value="${mode}"]`);
  if (radio) radio.checked = true;
  renderModeRail();
}

// Home-screen mode rail (V2Ray): mirrors the Settings radios; descriptions follow the UI language.
function modeDescText(mode) {
  if (mode === 'tun') return IS_ANDROID ? t('modeTunDesc') : `${t('modeTunDesc')} ${t(IS_WIN ? 'tunReqAdmin' : 'tunReqRoot')}`;
  if (mode === 'perApp') return t('modePerAppDesc');
  return t('modeSystemDesc');
}

function renderModeRail() {
  const rail = document.getElementById('mode-rail');
  if (!rail) return;
  const current = state.mode || (IS_ANDROID ? 'tun' : 'system');
  rail.querySelectorAll('.mode-rail-btn').forEach((btn) => {
    const on = btn.dataset.mode === current;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
    btn.tabIndex = on ? 0 : -1;
  });
  rail.querySelectorAll('[data-mode-desc]').forEach((el) => {
    el.textContent = modeDescText(el.getAttribute('data-mode-desc'));
  });
}

function initModeRail() {
  const rail = document.getElementById('mode-rail');
  if (!rail) return;
  const pick = (mode) => {
    if (mode === state.mode) {
      // already this mode: start the connection if not connected yet
      if (connectionPhase === 'disconnected' || connectionPhase === 'error') connect();
      return;
    }
    const radio = document.querySelector(`input[name="proxyMode"][value="${mode}"]`);
    if (!radio) return;
    radio.checked = true;
    railConnectRequested = true;
    // same path as Settings: TUN admin check, save, then connect / reconnect in the new mode
    radio.dispatchEvent(new Event('change', { bubbles: true }));
  };
  rail.addEventListener('click', (e) => {
    const btn = e.target.closest('.mode-rail-btn');
    if (btn) pick(btn.dataset.mode);
  });
  // arrow keys move between the three modes (radiogroup pattern)
  rail.addEventListener('keydown', (e) => {
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const btns = [...rail.querySelectorAll('.mode-rail-btn')].filter((b) => b.offsetParent !== null);
    const i = btns.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    const next = btns[(i + (e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1) + btns.length) % btns.length];
    next.focus();
  });
  renderModeRail();
}

function updateModeDesc() {
  renderModeRail();
  if (state.vpnType === 'v2ray' && protocolMode) protocolMode.textContent = modeLabel();
  if (!modeDesc) return;
  const mode = state.mode || (IS_ANDROID ? 'tun' : 'system');
  if (mode === 'tun') {
    modeDesc.textContent = IS_ANDROID
      ? t('modeTunDesc')
      : `${t('modeTunDesc')} ${t(IS_WIN ? 'tunReqAdmin' : 'tunReqRoot')}`;
  } else if (mode === 'perApp') {
    modeDesc.textContent = t('modePerAppDesc');
  } else {
    modeDesc.textContent = t('modeSystemDesc');
  }
}

// TUN needs elevated rights. Windows: offer relaunch as Administrator.
// macOS/Linux: explain the app must run as root — never relaunch.
// Android: handled natively by VpnService.prepare() consent dialog.
// `saveTunOnRelaunch` persists the TUN choice before relaunching (mode switch flow).
async function ensureTunPrivileges(saveTunOnRelaunch) {
  if (IS_ANDROID) return true;
  let isAdmin = false;
  try {
    isAdmin = await window.api.isAdmin();
  } catch (e) {}
  if (isAdmin) return true;

  if (!IS_WIN) {
    showToast(t('tunRootRequired'), 'warning', 7000);
    return false;
  }

  const ok = await showConfirm({
    title: t('adminModalTitle'),
    message: t('confirmTunAdmin'),
    okText: t('btnConfirmAdminRelaunch')
  });
  if (ok) {
    if (saveTunOnRelaunch) {
      state.mode = 'tun';
      await window.api.saveState({ mode: 'tun' });
    }
    await window.api.relaunchAsAdmin();
  }
  return false;
}

// OpenVPN: Windows needs Administrator (offer relaunch); macOS prompts for the
// admin password itself (info toast only); Linux: main handles it.
async function ensureOpenvpnPrivileges() {
  if (PLATFORM === 'darwin') {
    showToast(t('ovpnAdminMac'), 'info');
    return true;
  }
  if (!IS_WIN) return true;
  let isAdmin = false;
  try {
    isAdmin = await window.api.isAdmin();
  } catch (e) {}
  if (isAdmin) return true;
  const ok = await showConfirm({
    title: t('adminModalTitle'),
    message: t('confirmOvpnAdmin'),
    okText: t('btnConfirmAdminRelaunch')
  });
  if (ok) await window.api.relaunchAsAdmin();
  return false;
}

// --- NAVIGATION TABS (roving tabindex, arrow keys) ---
function activateTab(tab, focus) {
  const tabs = document.querySelectorAll('.nav-btn');
  tabs.forEach((x) => {
    const on = x === tab;
    x.classList.toggle('active', on);
    x.setAttribute('aria-selected', on ? 'true' : 'false');
    x.setAttribute('tabindex', on ? '0' : '-1');
  });
  const targetId = tab.getAttribute('data-tab');
  document.querySelectorAll('.tab-pane').forEach((pane) => {
    pane.classList.toggle('active', pane.id === targetId);
  });
  // A shown pane restarts its CSS animations; a still-settled (paused) root would freeze them on frame 0.
  settleMotionLater(connectionPhase);
  const mainEl = document.querySelector('.main-content');
  if (mainEl) mainEl.scrollTop = 0;
  if (focus) tab.focus();
  if (logsDirty) queueLogPaint(); // logs that arrived while another tab was open
}

function setupTabs() {
  const tabs = Array.from(document.querySelectorAll('.nav-btn'));
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => activateTab(tab, false));
    tab.addEventListener('keydown', (e) => {
      let next = null;
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
      else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
      else if (e.key === 'Home') next = tabs[0];
      else if (e.key === 'End') next = tabs[tabs.length - 1];
      if (next) {
        e.preventDefault();
        activateTab(next, true);
      }
    });
  });
}

function setupSettingsTabs() {
  const tabs = Array.from(document.querySelectorAll('.set-tab'));
  const activate = (tab, focus) => {
    tabs.forEach((x) => {
      const on = x === tab;
      x.classList.toggle('active', on);
      x.setAttribute('aria-selected', on ? 'true' : 'false');
      x.setAttribute('tabindex', on ? '0' : '-1');
    });
    document.querySelectorAll('.set-pane').forEach((p) => {
      p.classList.toggle('active', p.id === tab.getAttribute('data-setpane'));
    });
    const mainEl = document.querySelector('.main-content');
    if (mainEl) mainEl.scrollTop = 0;
    if (focus) tab.focus();
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => activate(tab, false));
    tab.addEventListener('keydown', (e) => {
      const rtl = document.documentElement.dir === 'rtl';
      let step = 0;
      if (e.key === 'ArrowRight') step = rtl ? -1 : 1;
      else if (e.key === 'ArrowLeft') step = rtl ? 1 : -1;
      if (!step) return;
      e.preventDefault();
      activate(tabs[(i + step + tabs.length) % tabs.length], true);
    });
  });
  return activate;
}

function openSettingsPane(paneTabId) {
  switchTab('tab-settings');
  const tab = document.getElementById(paneTabId);
  if (tab) tab.click();
}

function switchTab(tabId) {
  const tabBtn = document.querySelector(`.nav-btn[data-tab="${tabId}"]`);
  if (tabBtn) activateTab(tabBtn, false);
}

// --- EVENTS SETUP ---
function setupEvents() {
  btnThemeToggle.addEventListener('click', async () => {
    const nextTheme = state.theme === 'dark' ? 'light' : 'dark';
    applyTheme(nextTheme);
    await window.api.saveState({ theme: nextTheme });
  });

  const onLanguageChange = async (e) => {
    const nextLang = e.target.value;
    applyLanguage(nextLang);
    await window.api.saveState({ language: nextLang });
  };
  selectLanguage.addEventListener('change', onLanguageChange);
  if (selectLanguageHeader) selectLanguageHeader.addEventListener('change', onLanguageChange);

  // Power button: pressing it again while connecting cancels the attempt (so another config / protocol can be
  // picked); only clicks during a disconnect are ignored.
  btnPower.addEventListener('click', async () => {
    if (disconnectInFlight || connectionPhase === 'disconnecting') return;
    if (connectInFlight || connectionPhase === 'connecting') {
      await cancelConnect();
      return;
    }
    if (connectionPhase === 'connected' || connectionPhase === 'reconnecting') {
      await disconnect();
    } else {
      await connect();
    }
  });

  setupSettingsTabs();

  document.querySelectorAll('input[name="themeChoice"]').forEach((r) => {
    r.addEventListener('change', async (e) => {
      if (!e.target.checked) return;
      applyTheme(e.target.value);
      await window.api.saveState({ theme: e.target.value });
    });
  });

  document.querySelectorAll('input[name="locFilter"]').forEach((r) => {
    r.addEventListener('change', () => renderServers());
  });

  btnLocationCard.addEventListener('click', () => switchTab('tab-servers'));
  btnProtocolCard.addEventListener('click', () => openSettingsPane('settab-connection'));
  if (btnOpenApps) btnOpenApps.addEventListener('click', () => switchTab('tab-perapp'));

  // Smart / recent: select and connect in one click
  btnSmartLocation.addEventListener('click', () => {
    const s = getSmartServer();
    if (s) selectAndConnect(s.id);
  });
  btnRecentLocation.addEventListener('click', () => {
    const s = getRecentServers()[0];
    if (s) selectAndConnect(s.id);
  });

  setupOpenvpnEvents();

  btnQuickTest.addEventListener('click', async () => {
    const server = getSelectedServer();
    if (!server) return;
    asPing.textContent = '...';
    const res = await window.api.testPing(server.id);
    server.latency = res.latency;
    server.latencyText = res.text;
    server.latencyColor = res.color;
    renderActiveServer();
    renderServers();
  });

  btnCopyProxy.addEventListener('click', () => {
    const addr = localProxyAddr ? localProxyAddr.textContent : '127.0.0.1:20808';
    if (IS_ANDROID && window.api.clipboardWrite) {
      window.api.clipboardWrite(addr).catch(() => {});
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(addr).catch(() => {});
    }
    btnCopyProxy.textContent = t('copied');
    setTimeout(() => {
      btnCopyProxy.textContent = t('copyProxy');
    }, 1800);
  });

  btnTestAllPing.addEventListener('click', async () => {
    btnTestAllPing.querySelector('span').textContent = t('testingPing');
    btnTestAllPing.disabled = true;
    await window.api.testAllPings();
    setTimeout(() => {
      btnTestAllPing.querySelector('span').textContent = t('testAllPing');
      btnTestAllPing.disabled = false;
    }, 2500);
  });

  btnSortPing.addEventListener('click', () => {
    state.servers.sort((a, b) => {
      const pA = a.latency && a.latency > 0 ? a.latency : 999999;
      const pB = b.latency && b.latency > 0 ? b.latency : 999999;
      return pA - pB;
    });
    window.api.saveState({ servers: state.servers });
    renderServers();
  });

  inputSearchServer.addEventListener('input', () => {
    renderServers();
  });

  btnClearAll.addEventListener('click', async () => {
    if (!state.servers.length) return;
    const ok = await showConfirm({ title: t('clearAll'), message: t('confirmClearAll'), okText: t('clearAll'), danger: true });
    if (!ok) return;
    if (connectionPhase === 'connected' || connectionPhase === 'reconnecting') await disconnect();
    state.servers = [];
    state.selectedServerId = null;
    await window.api.saveState({ servers: [], selectedServerId: null });
    renderServers();
    renderActiveServer();
  });

  // Import modal
  btnImportModal.addEventListener('click', () => {
    importModal.classList.add('active');
    importTextarea.value = '';
    setTimeout(() => importTextarea.focus(), 30);
  });

  btnCloseImport.addEventListener('click', () => {
    importModal.classList.remove('active');
  });

  // QR Scanner Triggers & Actions
  if (btnScanQrServer) btnScanQrServer.addEventListener('click', () => openQrScanner('config'));
  if (btnScanQrSub) btnScanQrSub.addEventListener('click', () => openQrScanner('sub'));
  if (btnScanQrImport) {
    btnScanQrImport.addEventListener('click', () => {
      importModal.classList.remove('active');
      openQrScanner('config');
    });
  }
  if (btnCloseQr) btnCloseQr.addEventListener('click', closeQrScanner);
  if (btnCancelQr) btnCancelQr.addEventListener('click', closeQrScanner);
  if (btnQrBrowseFile && qrFileInput) {
    btnQrBrowseFile.addEventListener('click', () => qrFileInput.click());
    qrFileInput.addEventListener('change', handleQrFileSelected);
  }
  if (qrCameraSelect) {
    qrCameraSelect.addEventListener('change', (e) => {
      startCameraStream(e.target.value);
    });
  }

  btnPasteClipboard.addEventListener('click', async () => {
    try {
      const text = (IS_ANDROID && window.api.clipboardRead)
        ? await window.api.clipboardRead()
        : await navigator.clipboard.readText();
      if (text) importTextarea.value = text;
    } catch (e) {}
  });

  btnConfirmImport.addEventListener('click', async () => {
    const text = importTextarea.value.trim();
    if (!text) return;

    const parsed = await window.api.parseLinks(text);
    if (parsed && parsed.length > 0) {
      await addParsedServers(parsed);
      importModal.classList.remove('active');
      showToast(t('importedCount', { n: parsed.length }), 'success');
    } else {
      showToast(t('importNone'), 'error');
    }
  });

  // Subscriptions
  btnAddSub.addEventListener('click', async () => {
    const name = inputSubName.value.trim() || 'Sub';
    const url = inputSubUrl.value.trim();
    if (!url) {
      showToast(t('subUrlRequired'), 'warning');
      inputSubUrl.focus();
      return;
    }

    btnAddSub.textContent = t('subFetching');
    btnAddSub.disabled = true;

    const res = await window.api.fetchSubscription(url, name);
    btnAddSub.textContent = t('subFetchBtn');
    btnAddSub.disabled = false;

    if (res && res.success) {
      const existing = state.subscriptions.find((x) => x.url.trim() === url);
      const subItem = existing || { id: Math.random().toString(36).substring(2, 10) };
      Object.assign(subItem, {
        name,
        url,
        serverCount: res.servers ? res.servers.length : 0,
        lastUpdated: new Date().toLocaleTimeString(),
        traffic: res.traffic || ''
      });
      if (!existing) state.subscriptions = [subItem, ...state.subscriptions];
      mergeServers(res.servers || [], existing || subItem);

      await window.api.saveState({
        subscriptions: state.subscriptions,
        servers: state.servers,
        selectedServerId: state.selectedServerId
      });

      inputSubName.value = '';
      inputSubUrl.value = '';
      renderSubs();
      renderServers();
      renderActiveServer();
      showToast(t('subFetchedCount', { n: res.count != null ? res.count : subItem.serverCount }), 'success');
    } else {
      showToast(res && res.error ? `${t('subFetchError')}: ${res.error}` : t('subFetchError'), 'error', 7000);
    }
  });

  // Per-App
  btnRefreshApps.addEventListener('click', () => {
    loadApps();
  });

  btnAddCustomApp.addEventListener('click', async () => {
    const exe = await showConfirm({
      title: t('customAppTitle'),
      message: t('customAppPrompt'),
      input: { placeholder: IS_WIN ? 'game.exe' : IS_ANDROID ? 'com.whatsapp' : 'Safari' }
    });
    if (exe && exe.trim()) {
      let clean = exe.trim();
      if (IS_WIN && !clean.toLowerCase().endsWith('.exe')) clean += '.exe';
      if (!state.proxiedApps.includes(clean)) {
        state.proxiedApps.push(clean);
        await window.api.saveState({ proxiedApps: state.proxiedApps });
        loadApps();
        if (connectionPhase === 'connected' && state.mode === 'perApp') {
          await connect();
        }
      }
    }
  });

  inputSearchApp.addEventListener('input', () => {
    renderApps();
  });

  btnClearLogs.addEventListener('click', () => setLogLines([]));

  // Privacy policy (Persian text for fa, English otherwise)
  const privacyModal = document.getElementById('privacy-modal');
  if (privacyModal) {
    const closePrivacy = () => privacyModal.classList.remove('active');
    document.getElementById('btn-open-privacy').addEventListener('click', () => {
      const fa = state.language === 'fa';
      document.getElementById('privacy-fa').hidden = !fa;
      document.getElementById('privacy-en').hidden = fa;
      privacyModal.classList.add('active');
      document.getElementById('btn-privacy-ok').focus();
    });
    document.getElementById('btn-close-privacy').addEventListener('click', closePrivacy);
    document.getElementById('btn-privacy-ok').addEventListener('click', closePrivacy);
    privacyModal.addEventListener('mousedown', (e) => {
      if (e.target === privacyModal) closePrivacy();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && privacyModal.classList.contains('active')) closePrivacy();
    });
  }
}

// Identity of a server regardless of its random id: same link imported twice = same server
function serverKey(sv) {
  if (sv.originalLink) return String(sv.originalLink).trim();
  return [sv.protocol, sv.server, sv.serverPort, sv.uuid || sv.password || '', sv.transportType || '', sv.wsPath || '', sv.sni || ''].join('|');
}

/**
 * Merge freshly parsed servers into the list without duplicates.
 * replaceSub: subscription whose previous servers are replaced (matched by subId, or by group name for older data).
 * Keeps favourites / latency of servers that still exist and keeps the current selection if it still exists.
 */
function mergeServers(incoming, replaceSub) {
  const selectedKey = (() => {
    const cur = state.servers.find((x) => x.id === state.selectedServerId);
    return cur ? serverKey(cur) : null;
  })();
  const belongsToSub = (x) => replaceSub && (x.subId ? x.subId === replaceSub.id : x.group === replaceSub.name);
  const previous = new Map(state.servers.filter(belongsToSub).map((x) => [serverKey(x), x]));
  let kept = state.servers.filter((x) => !belongsToSub(x));
  const keptKeys = new Set(kept.map(serverKey));

  const fresh = [];
  const seen = new Set();
  for (const sv of incoming || []) {
    const key = serverKey(sv);
    if (seen.has(key) || keptKeys.has(key)) continue; // duplicate inside the batch or already in the list
    seen.add(key);
    const old = previous.get(key);
    fresh.push(old ? { ...sv, id: old.id, favorite: old.favorite, latency: old.latency, latencyText: old.latencyText, latencyColor: old.latencyColor, subId: replaceSub ? replaceSub.id : sv.subId } : { ...sv, ...(replaceSub ? { subId: replaceSub.id } : {}) });
  }
  state.servers = [...fresh, ...kept];

  if (selectedKey) {
    const again = state.servers.find((x) => serverKey(x) === selectedKey);
    state.selectedServerId = again ? again.id : state.servers[0] ? state.servers[0].id : null;
  } else if (!state.selectedServerId && state.servers[0]) {
    state.selectedServerId = state.servers[0].id;
  }
  return fresh.length;
}

async function addParsedServers(parsed) {
  mergeServers(parsed, null);
  await window.api.saveState({
    servers: state.servers,
    selectedServerId: state.selectedServerId
  });
  renderServers();
  renderActiveServer();
}

// --- CONNECTION LOGIC ---
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect() {
  if (connectInFlight || disconnectInFlight) return;
  const isOvpn = state.vpnType === 'openvpn';
  let targetId;
  if (isOvpn) {
    const profile = getSelectedOvpn();
    if (!profile) {
      showToast(t('ovpnNoProfile'), 'warning');
      switchTab('tab-servers');
      return;
    }
    if ((profile.needsAuth || profile.authRequired) && (!profile.username || !profile.hasPassword)) {
      openOvpnEdit(profile);
      return;
    }
    if (!(await ensureOpenvpnPrivileges())) return;
    targetId = profile.id;
  } else if (isTunnelType()) {
    targetId = await window.tunnels.prepareConnect();
    if (!targetId) return;
  } else {
    const server = getSelectedServer();
    if (!server) {
      showToast(t('noServerSelected'), 'warning');
      switchTab('tab-servers');
      return;
    }
    if (IS_ANDROID && state.mode === 'perApp' && (!state.proxiedApps || state.proxiedApps.length === 0)) {
      showToast(t('splitDesc'), 'warning');
      switchTab('tab-perapp');
      return;
    }
    if (state.mode === 'tun' && !(await ensureTunPrivileges(false))) return;
    targetId = server.id;
  }

  const mySeq = ++connectSeq;
  connectInFlight = true;
  setConnectionPhase('connecting');

  let res;
  try {
    res = await window.api.connect(targetId);
  } catch (err) {
    res = { success: false, error: err && err.message };
  } finally {
    if (mySeq === connectSeq) connectInFlight = false;
  }

  // Superseded by a newer connect or cancelled by the user: the newer action owns the UI state
  if (mySeq !== connectSeq || (res && res.canceled)) {
    renderActiveServer();
    return;
  }
  if (res && res.success) {
    state.isConnected = true;
    state.connectedAt = (res && res.connectedAt) || state.connectedAt || Date.now();
    connectedStartTime = state.connectedAt;
    // the chosen config didn't answer and the app fell back to another one: say so (never silently)
    const usedId = res && res.server && res.server.id;
    if (state.vpnType === 'v2ray' && usedId && usedId !== targetId) {
      const picked = (state.servers || []).find((s) => s.id === targetId);
      const used = (state.servers || []).find((s) => s.id === usedId);
      state.selectedServerId = usedId;
      renderServers();
      showToast(t('autoSwitched', { picked: displayName(picked ? picked.tag : '?'), used: displayName(used ? used.tag : res.server.tag || '?') }), 'warning', 8000);
    }
    if (state.vpnType === 'v2ray') pushRecent(usedId || targetId);
    setConnectionPhase('connected');
    showToast(t('statusConnected'), 'success');
  } else {
    state.isConnected = false;
    state.connectedAt = null;
    connectedStartTime = null;
    setConnectionPhase('error');
    showToast(res && res.error ? `${t('connectFailed')}: ${res.error}` : t('connectFailed'), 'error', 7000);
  }
  renderActiveServer();
}

/**
 * Stops a connect attempt that is still running. The pending connect() call then resolves with {canceled}
 * and leaves the UI alone; this function owns the final state.
 */
async function cancelConnect() {
  if (!connectInFlight || disconnectInFlight) return;
  // release the UI at once: the cancelled connect() sees a newer connectSeq and returns without touching it
  connectSeq++;
  connectInFlight = false;
  disconnectInFlight = true;
  setConnectionPhase('disconnecting');
  try {
    await Promise.all([window.api.disconnect(), delay(300)]);
  } catch (e) {
  } finally {
    disconnectInFlight = false;
  }
  state.isConnected = false;
  state.connectedAt = null;
  connectedStartTime = null;
  setConnectionPhase('disconnected');
  showToast(t('connectCanceled'), 'info');
  renderActiveServer();
}

async function disconnect() {
  if (disconnectInFlight) return;
  disconnectInFlight = true;
  setConnectionPhase('disconnecting');
  try {
    // Keep the disconnecting animation visible for at least one beat.
    await Promise.all([window.api.disconnect(), delay(450)]);
  } catch (e) {
  } finally {
    disconnectInFlight = false;
  }
  state.isConnected = false;
  state.connectedAt = null;
  connectedStartTime = null;
  setConnectionPhase('disconnected');
  showToast(t('statusNotConnected'), 'info');
  renderActiveServer();
}

function updateTimerDisplay() {
  if (!connectedStartTime) {
    connTimer.textContent = '00:00:00';
    return;
  }
  const now = Date.now();
  const elapsedSec = Math.max(0, Math.floor((now - connectedStartTime) / 1000));
  timerSeconds = elapsedSec;
  const h = String(Math.floor(elapsedSec / 3600)).padStart(2, '0');
  const m = String(Math.floor((elapsedSec % 3600) / 60)).padStart(2, '0');
  const s = String(elapsedSec % 60).padStart(2, '0');
  connTimer.textContent = `${h}:${m}:${s}`;
}

function startTimer(startTimeMs) {
  stopTimer();
  connectedStartTime = startTimeMs || state.connectedAt || Date.now();
  state.connectedAt = connectedStartTime;
  updateTimerDisplay();
  timerInterval = setInterval(() => {
    updateTimerDisplay();
  }, 1000);
}

function stopTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
    flushProtectedTime();
  }
  connectedStartTime = null;
  state.connectedAt = null;
  timerSeconds = 0;
  connTimer.textContent = '00:00:00';
}

document.addEventListener('visibilitychange', () => {
  // Android skips log events while the app is in the background: re-read them once instead of replaying a backlog
  if (!document.hidden && IS_ANDROID && window.api.getLogs) {
    window.api.getLogs().then((lines) => { if (Array.isArray(lines)) setLogLines(lines); }).catch(() => {});
  } else if (!document.hidden && logsDirty) {
    queueLogPaint();
  }
  if (!document.hidden && connectionPhase === 'connected') {
    updateTimerDisplay();
    renderTimeProtected();
  }
});
window.addEventListener('focus', () => {
  if (connectionPhase === 'connected') {
    updateTimerDisplay();
    renderTimeProtected();
  }
});

function getSelectedServer() {
  if (!state.servers || state.servers.length === 0) return null;
  let server = state.servers.find((s) => s.id === state.selectedServerId);
  if (!server) {
    server = state.servers[0];
    state.selectedServerId = server.id;
  }
  return server;
}

// Latency -> CSS class (never interpolate server-provided colors into styles).
function latencyClass(server) {
  const l = server && server.latency;
  if (typeof l !== 'number' || l === 0) return 'latency-none';
  if (l < 0) return 'latency-dead';
  if (l < 300) return 'latency-good';
  if (l < 800) return 'latency-ok';
  return 'latency-bad';
}

const KNOWN_PROTOCOLS = ['vless', 'vmess', 'trojan', 'ss', 'shadowsocks', 'hy2', 'hysteria2'];
function protoClass(protocol) {
  const p = String(protocol || '').toLowerCase();
  return KNOWN_PROTOCOLS.includes(p) ? `proto-${p}` : '';
}

// --- FLAGS (local SVGs in assets/flags, from flag-icons / MIT) ---
// Codes that have a file in assets/flags (1x1). Never build a path from unvalidated text.
const FLAG_CODES = new Set('ad ae af ag ai al am ao aq ar arab as at au aw ax az ba bb bd be bf bg bh bi bj bl bm bn bo bq br bs bt bv bw by bz ca cc cd cefta cf cg ch ci ck cl cm cn co cp cr cu cv cw cx cy cz de dg dj dk dm do dz eac ec ee eg eh er es es-ct es-ga es-pv et eu fi fj fk fm fo fr ga gb gb-eng gb-nir gb-sct gb-wls gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu ic id ie il im in io iq ir is it je jm jo jp ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc md me mf mg mh mk ml mm mn mo mp mq mr ms mt mu mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om pa pc pe pf pg ph pk pl pm pn pr ps pt pw py qa re ro rs ru rw sa sb sc sd se sg sh sh-ac sh-hl sh-ta si sj sk sl sm sn so sr ss st sv sx sy sz tc td tf tg th tj tk tl tm tn to tr tt tv tw tz ua ug um un us uy uz va vc ve vg vi vn vu wf ws xk xx ye yt za zm zw'.split(' '));

// Country / city names (English + Persian + a few common spellings) -> ISO code.
const COUNTRY_NAMES = {
  germany: 'de', deutschland: 'de', frankfurt: 'de', berlin: 'de', 'آلمان': 'de', 'فرانکفورت': 'de',
  netherlands: 'nl', holland: 'nl', amsterdam: 'nl', 'هلند': 'nl', 'آمستردام': 'nl',
  'united states': 'us', usa: 'us', america: 'us', 'new york': 'us', 'los angeles': 'us', 'آمریکا': 'us', 'امریکا': 'us',
  'united kingdom': 'gb', england: 'gb', britain: 'gb', london: 'gb', 'انگلیس': 'gb', 'انگلستان': 'gb', 'لندن': 'gb',
  france: 'fr', paris: 'fr', 'فرانسه': 'fr', 'پاریس': 'fr',
  turkey: 'tr', 'türkiye': 'tr', istanbul: 'tr', 'ترکیه': 'tr', 'استانبول': 'tr',
  finland: 'fi', helsinki: 'fi', 'فنلاند': 'fi',
  sweden: 'se', stockholm: 'se', 'سوئد': 'se',
  norway: 'no', 'نروژ': 'no',
  denmark: 'dk', 'دانمارک': 'dk',
  switzerland: 'ch', zurich: 'ch', 'سوئیس': 'ch',
  austria: 'at', vienna: 'at', 'اتریش': 'at',
  italy: 'it', milan: 'it', 'ایتالیا': 'it',
  spain: 'es', madrid: 'es', 'اسپانیا': 'es',
  portugal: 'pt', 'پرتغال': 'pt',
  poland: 'pl', warsaw: 'pl', 'لهستان': 'pl',
  'czech': 'cz', prague: 'cz', 'چک': 'cz',
  romania: 'ro', 'رومانی': 'ro',
  bulgaria: 'bg', sofia: 'bg', 'بلغارستان': 'bg',
  hungary: 'hu', 'مجارستان': 'hu',
  ireland: 'ie', dublin: 'ie', 'ایرلند': 'ie',
  belgium: 'be', 'بلژیک': 'be',
  luxembourg: 'lu', 'لوکزامبورگ': 'lu',
  estonia: 'ee', 'استونی': 'ee',
  latvia: 'lv', lithuania: 'lt',
  ukraine: 'ua', 'اوکراین': 'ua',
  russia: 'ru', moscow: 'ru', 'روسیه': 'ru', 'مسکو': 'ru',
  armenia: 'am', yerevan: 'am', 'ارمنستان': 'am',
  georgia: 'ge', tbilisi: 'ge', 'گرجستان': 'ge',
  azerbaijan: 'az', 'آذربایجان': 'az',
  kazakhstan: 'kz', 'قزاقستان': 'kz',
  iran: 'ir', tehran: 'ir', 'ایران': 'ir', 'تهران': 'ir',
  iraq: 'iq', 'عراق': 'iq',
  'united arab emirates': 'ae', uae: 'ae', dubai: 'ae', emirates: 'ae', 'امارات': 'ae', 'دبی': 'ae',
  'saudi arabia': 'sa', 'عربستان': 'sa',
  qatar: 'qa', 'قطر': 'qa',
  bahrain: 'bh', 'بحرین': 'bh',
  oman: 'om', 'عمان': 'om',
  israel: 'il',
  india: 'in', mumbai: 'in', 'هند': 'in',
  pakistan: 'pk', 'پاکستان': 'pk',
  china: 'cn', 'چین': 'cn',
  'hong kong': 'hk', hongkong: 'hk', 'هنگ کنگ': 'hk',
  taiwan: 'tw', 'تایوان': 'tw',
  japan: 'jp', tokyo: 'jp', 'ژاپن': 'jp', 'توکیو': 'jp',
  korea: 'kr', seoul: 'kr', 'کره': 'kr',
  singapore: 'sg', 'سنگاپور': 'sg',
  malaysia: 'my', 'مالزی': 'my',
  indonesia: 'id', 'اندونزی': 'id',
  vietnam: 'vn', 'ویتنام': 'vn',
  thailand: 'th', 'تایلند': 'th',
  philippines: 'ph',
  australia: 'au', sydney: 'au', melbourne: 'au', 'استرالیا': 'au',
  'new zealand': 'nz',
  canada: 'ca', toronto: 'ca', 'کانادا': 'ca',
  mexico: 'mx', 'مکزیک': 'mx',
  brazil: 'br', 'برزیل': 'br',
  argentina: 'ar', 'آرژانتین': 'ar',
  chile: 'cl',
  'south africa': 'za', egypt: 'eg', 'مصر': 'eg',
  cyprus: 'cy', 'قبرس': 'cy',
  greece: 'gr', 'یونان': 'gr',
  serbia: 'rs', moldova: 'md', iceland: 'is', 'ایسلند': 'is'
};
const COUNTRY_NAME_KEYS = Object.keys(COUNTRY_NAMES).sort((a, b) => b.length - a.length);
const REGIONAL_PAIR = /([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])/u;
const REGIONAL_ALL = /[\u{1F1E6}-\u{1F1FF}]/gu;

function detectCountry(text) {
  const str = String(text || '');
  const pair = str.match(REGIONAL_PAIR);
  if (pair) {
    const code = String.fromCharCode(pair[1].codePointAt(0) - 0x1f1e6 + 97, pair[2].codePointAt(0) - 0x1f1e6 + 97);
    if (FLAG_CODES.has(code)) return code;
  }
  // Upper-case ISO tokens like "DE", "[US]", "US-2"
  const isoRe = /(?:^|[^A-Za-z])([A-Z]{2})(?=$|[^A-Za-z])/g;
  let m;
  while ((m = isoRe.exec(str))) {
    const code = m[1].toLowerCase();
    // "67.5 GB", "100GB", "500 MB/s": data sizes in subscription status rows, not Great Britain etc.
    if (/[\d.,]\s*$/.test(str.slice(0, m.index + m[0].length - 2)) && /^(gb|mb|kb|tb)$/.test(code)) continue;
    if (code === 'uk') return 'gb';
    if (FLAG_CODES.has(code)) return code;
  }
  const lower = str.toLowerCase();
  for (const name of COUNTRY_NAME_KEYS) {
    if (lower.includes(name)) return COUNTRY_NAMES[name];
  }
  return null;
}

// Emoji flags don't render on Windows — strip them from display names.
function displayName(tag) {
  return String(tag || '').replace(REGIONAL_ALL, '').trim() || String(tag || '');
}

const ICON_GLOBE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>';
const ICON_SHIELD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" focusable="false"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>';

function flagHtml(code) {
  if (code && FLAG_CODES.has(code)) return `<img src="assets/flags/${code}.svg" alt="" draggable="false">`;
  return ICON_GLOBE;
}

function setFlag(el, text) {
  if (el) el.innerHTML = flagHtml(detectCountry(text));
}

// --- RECENT / SMART / TIME PROTECTED (local, per device) ---
const LS_RECENT = 'infinix.recent';
const LS_PROTECTED = 'infinix.protectedSeconds';

function readJson(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v === null || v === undefined ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {}
}

function pushRecent(id) {
  const ids = readJson(LS_RECENT, []);
  const next = [id, ...(Array.isArray(ids) ? ids : []).filter((x) => x !== id)].slice(0, 6);
  writeJson(LS_RECENT, next);
}

function getRecentServers() {
  const ids = readJson(LS_RECENT, []);
  if (!Array.isArray(ids)) return [];
  return ids.map((id) => state.servers.find((s) => s.id === id)).filter(Boolean);
}

function getSmartServer() {
  const alive = state.servers.filter((s) => typeof s.latency === 'number' && s.latency > 0);
  if (!alive.length) return state.servers[0] || null;
  return alive.reduce((best, s) => (s.latency < best.latency ? s : best));
}

function dayKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

let pendingProtectedSeconds = 0;

function addProtectedSecond() {
  pendingProtectedSeconds++;
  if (pendingProtectedSeconds >= 15) flushProtectedTime();
}

function flushProtectedTime() {
  if (!pendingProtectedSeconds) return;
  const data = readJson(LS_PROTECTED, {});
  const store = data && typeof data === 'object' ? data : {};
  const key = dayKey(new Date());
  store[key] = (Number(store[key]) || 0) + pendingProtectedSeconds;
  pendingProtectedSeconds = 0;
  // keep two weeks
  Object.keys(store).sort().slice(0, -14).forEach((k) => delete store[k]);
  writeJson(LS_PROTECTED, store);
  renderTimeProtected();
}

function formatDuration(sec) {
  if (sec <= 0) return '0m';
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return s > 0 ? `${m}m ${s}s` : `${m}m`;
  }
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return m ? `${h}h ${m}m` : `${h}h`;
}

function renderTimeProtected() {
  if (!timeBars) return;
  const caption = document.getElementById('time-caption');
  const meta = document.getElementById('time-meta');
  if (usageView === 'data') {
    if (caption) caption.textContent = t('dataUsage');
    const days = usageDays.length ? usageDays : [];
    const today = days[days.length - 1] || { down: 0, up: 0 };
    const maxB = Math.max(1, ...days.map((d) => d.down + d.up));
    let fmtD;
    try {
      fmtD = new Intl.DateTimeFormat(state.language || 'en', { weekday: 'narrow' });
    } catch (e) {
      fmtD = new Intl.DateTimeFormat('en', { weekday: 'narrow' });
    }
    timeWeek.textContent = formatBytesShort(today.down + today.up);
    if (meta) meta.textContent = `${t('usageToday')} · ↓ ${formatBytesShort(today.down)} ↑ ${formatBytesShort(today.up)}`;
    timeBars.setAttribute('aria-label', `${t('dataUsage')}: ${formatBytesShort(today.down + today.up)}`);
    timeBars.innerHTML = days
      .map((d, i) => {
        const [y, m, dd] = d.date.split('-').map(Number);
        const tip = `${d.date}: ${formatBytesShort(d.down + d.up)}`;
        return `<span class="tb-col${i === days.length - 1 ? ' is-today' : ''}" title="${escapeHtml(tip)}"><span class="tb-track"><span class="tb-fill" style="--fill:${((d.down + d.up) / maxB).toFixed(3)}"></span></span><span class="tb-day">${escapeHtml(fmtD.format(new Date(y, m - 1, dd)))}</span></span>`;
      })
      .join('');
    return;
  }
  if (caption) caption.textContent = t('timeProtected');
  if (meta) meta.textContent = t('thisWeek');
  let days = [];
  if (usageDays && usageDays.length > 0) {
    days = usageDays.map((d, i) => {
      const [y, m, dd] = d.date.split('-').map(Number);
      return {
        d: new Date(y, m - 1, dd),
        sec: (Number(d.duration) || 0) + (i === usageDays.length - 1 ? pendingProtectedSeconds : 0)
      };
    });
  } else {
    const store = readJson(LS_PROTECTED, {}) || {};
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      days.push({ d, sec: (Number(store[dayKey(d)]) || 0) + (i === 0 ? pendingProtectedSeconds : 0) });
    }
  }
  const total = days.reduce((a, x) => a + x.sec, 0);
  const max = Math.max(3600, ...days.map((x) => x.sec));
  let fmt;
  try {
    fmt = new Intl.DateTimeFormat(state.language || 'en', { weekday: 'narrow' });
  } catch (e) {
    fmt = new Intl.DateTimeFormat('en', { weekday: 'narrow' });
  }
  timeWeek.textContent = formatDuration(total);
  timeBars.setAttribute('aria-label', `${t('timeBarsLabel')}: ${formatDuration(total)}`);
  timeBars.innerHTML = days
    .map((x, i) => {
      const tip = `${formatDuration(x.sec)}`;
      return `<span class="tb-col${i === days.length - 1 ? ' is-today' : ''}" title="${escapeHtml(tip)}"><span class="tb-track"><span class="tb-fill" style="--fill:${(x.sec / max).toFixed(3)}"></span></span><span class="tb-day">${escapeHtml(fmt.format(x.d))}</span></span>`;
    })
    .join('');
}

async function selectAndConnect(id) {
  state.selectedServerId = id;
  await window.api.saveState({ selectedServerId: id });
  renderServers();
  renderActiveServer();
  if (disconnectInFlight) return;
  // another config chosen while connecting: drop the running attempt and connect to the new one
  if (connectInFlight) await cancelConnect();
  await connect();
}

function protocolLabel(server) {
  const proto = String(server.protocol || '').toUpperCase();
  const sec = server.security && server.security !== 'none' ? String(server.security).toUpperCase() : '';
  return sec ? `${proto} · ${sec.charAt(0).toUpperCase()}${sec.slice(1)}` : proto;
}

function modeLabel() {
  if (state.mode === 'tun') return t('modeTunShort');
  if (state.mode === 'perApp') return t('modePerAppShort');
  return t('modeSystemShort');
}

// --- RENDER FUNCTIONS ---
function renderActiveServer() {
  if (isTunnelType()) {
    window.tunnels.renderActive();
    renderDashCards();
    return;
  }
  if (state.vpnType === 'openvpn') {
    const p = getSelectedOvpn();
    asProtocol.textContent = 'OPENVPN';
    asProtocol.className = 'proto-tag';
    asPing.textContent = p ? String(p.proto || '').toUpperCase() : '-';
    asPing.className = 'ping-pill latency-none';
    asName.textContent = p ? p.name : t('ovpnNoProfile');
    asAddress.textContent = p ? `${p.remote}:${p.port}` : '-';
    setFlag(asFlag, p ? p.name : '');
    btnLocationCard.setAttribute('aria-label', `${t('selectedLocation')}: ${p ? p.name : t('ovpnNoProfile')}`);
    protocolName.textContent = p ? `OpenVPN · ${String(p.proto || '').toUpperCase()}` : 'OpenVPN';
    protocolMode.textContent = 'OpenVPN';
    renderDashCards();
    return;
  }

  const server = getSelectedServer();
  protocolMode.textContent = modeLabel();
  if (!server) {
    asProtocol.textContent = '-';
    asProtocol.className = 'proto-tag';
    asName.textContent = t('noServerSelected');
    asAddress.textContent = '-';
    asPing.textContent = '-';
    asPing.className = 'ping-pill latency-none';
    setFlag(asFlag, '');
    protocolName.textContent = '-';
    btnLocationCard.setAttribute('aria-label', `${t('selectedLocation')}: ${t('noServerSelected')}`);
    renderDashCards();
    return;
  }

  asProtocol.textContent = String(server.protocol || '').toUpperCase();
  asProtocol.className = `proto-tag ${protoClass(server.protocol)}`;
  asName.textContent = displayName(server.tag);
  asAddress.textContent = `${server.server}:${server.serverPort}`;
  asPing.textContent = latencyLabel(server);
  asPing.className = `ping-pill ${latencyClass(server)}`;
  setFlag(asFlag, server.tag);
  protocolName.textContent = protocolLabel(server);
  btnLocationCard.setAttribute('aria-label', `${t('selectedLocation')}: ${displayName(server.tag)} — ${t('tabLocations')}`);
  renderDashCards();
}

function renderDashCards() {
  if (state.vpnType !== 'v2ray') {
    [smartMeta, recentMeta].forEach((el) => (el.textContent = t('onlyV2ray')));
    smartName.textContent = '-';
    recentName.textContent = '-';
    setFlag(smartFlag, '');
    setFlag(recentFlag, '');
    return;
  }
  const smart = getSmartServer();
  smartName.textContent = smart ? displayName(smart.tag) : '-';
  smartMeta.textContent = smart && smart.latency > 0 ? `${t('autoLabel')} · ${smart.latency}ms` : t('autoLabel');
  setFlag(smartFlag, smart ? smart.tag : '');
  btnSmartLocation.disabled = !smart;

  const recent = getRecentServers()[0];
  recentName.textContent = recent ? displayName(recent.tag) : '-';
  recentMeta.textContent = recent ? protocolLabel(recent) : t('noRecent');
  setFlag(recentFlag, recent ? recent.tag : '');
  btnRecentLocation.disabled = !recent;
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ICON_REFRESH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" focusable="false"><path d="M23 4v6h-6M1 20v-6h6M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>';
const ICON_PING = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" focusable="false"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';
const ICON_TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" focusable="false"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';
const ICON_FOLDER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" focusable="false"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
const ICON_LINK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" focusable="false"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';
const ICON_STAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true" focusable="false"><polygon points="12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.8 5.8 21 7 14.1 2 9.3 8.9 8.3 12 2"/></svg>';
const ICON_BOLT = ICON_PING;
const ICON_CLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>';
const ICON_CARET = '<svg class="loc-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><polyline points="6 9 12 15 18 9"/></svg>';
const ICON_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><polyline points="20 6 9 17 4 12"/></svg>';
const ICON_EDIT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';

function emptyState(text) {
  const div = document.createElement('div');
  div.className = 'empty-state';
  div.textContent = text;
  return div;
}

const collapsedGroups = new Set();

function getLocFilter() {
  const r = document.querySelector('input[name="locFilter"]:checked');
  return r ? r.value : 'recommended';
}

// One section: header (optionally collapsible) + rows.
function buildSection(key, title, iconHtml, rows, collapsible, extraHeadEl) {
  const section = document.createElement('section');
  section.className = `loc-section${collapsible && collapsedGroups.has(key) ? ' is-collapsed' : ''}`;
  const head = document.createElement('div');
  head.className = 'loc-section-head';
  const titleHtml = `<span class="loc-section-icon">${iconHtml}</span><span class="loc-section-title">${escapeHtml(title)}</span><span class="loc-count">${rows.length}</span>`;
  if (collapsible) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'loc-section-toggle';
    btn.setAttribute('aria-expanded', collapsedGroups.has(key) ? 'false' : 'true');
    btn.setAttribute('title', t('groupToggle'));
    btn.innerHTML = `${ICON_CARET}${titleHtml}`;
    btn.addEventListener('click', () => {
      const collapsed = section.classList.toggle('is-collapsed');
      if (collapsed) collapsedGroups.add(key);
      else collapsedGroups.delete(key);
      btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    });
    head.appendChild(btn);
  } else {
    const span = document.createElement('div');
    span.className = 'loc-section-toggle';
    span.innerHTML = titleHtml;
    head.appendChild(span);
  }
  if (extraHeadEl) head.appendChild(extraHeadEl);
  section.appendChild(head);
  const list = document.createElement('div');
  list.className = 'loc-rows';
  rows.forEach((r) => list.appendChild(r));
  section.appendChild(list);
  return section;
}

function buildServerRow(server) {
  const isSelected = server.id === state.selectedServerId;
  const lat = latencyClass(server);
  const row = document.createElement('div');
  row.className = `loc-row${isSelected ? ' selected' : ''}`;
  row.setAttribute('role', 'button');
  row.setAttribute('tabindex', '0');
  row.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
  const name = displayName(server.tag);
  const latText = latencyLabel(server);
  row.innerHTML = `
    <span class="flag-wrap">${flagHtml(detectCountry(server.tag))}</span>
    <span class="loc-info">
      <span class="loc-meta"><span class="proto-tag ${protoClass(server.protocol)}">${escapeHtml(String(server.protocol || '').toUpperCase())}</span><span class="lat ${lat}">${escapeHtml(latText)}</span></span>
      <span class="loc-name" title="${escapeHtml(name)}">${escapeHtml(name)}</span>
      <span class="loc-addr">${escapeHtml(server.server)}:${escapeHtml(server.serverPort)}</span>
    </span>
    <span class="signal ${lat}" aria-hidden="true"><i></i><i></i><i></i></span>
    <span class="loc-actions">
      <button type="button" class="btn-icon btn-fav" aria-pressed="${server.favorite ? 'true' : 'false'}" title="${escapeHtml(t('favoriteToggle'))}" aria-label="${escapeHtml(t('favoriteToggle'))}">${ICON_STAR}</button>
      <button type="button" class="btn-icon btn-test-single" title="${escapeHtml(t('btnTestPing'))}" aria-label="${escapeHtml(t('btnTestPing'))}">${ICON_REFRESH}</button>
      <button type="button" class="btn-icon btn-icon-danger btn-del-single" title="${escapeHtml(t('btnDelete'))}" aria-label="${escapeHtml(t('btnDelete'))}">${ICON_TRASH}</button>
    </span>
    <span class="loc-radio" aria-hidden="true">${ICON_CHECK}</span>
  `;

  const selectServer = async () => {
    state.selectedServerId = server.id;
    await window.api.saveState({ selectedServerId: server.id });
    renderServers();
    renderActiveServer();
    if (connectionPhase === 'connected') await connect();
  };

  row.addEventListener('click', (e) => {
    if (e.target.closest('.loc-actions')) return;
    selectServer();
  });
  row.addEventListener('keydown', (e) => {
    if (e.target !== row) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      selectServer();
    }
  });

  row.querySelector('.btn-fav').addEventListener('click', async (e) => {
    e.stopPropagation();
    server.favorite = !server.favorite;
    await window.api.saveState({ servers: state.servers });
    renderServers();
  });

  row.querySelector('.btn-test-single').addEventListener('click', async (e) => {
    e.stopPropagation();
    const btn = e.currentTarget;
    btn.classList.add('updating');
    const res = await window.api.testPing(server.id);
    server.latency = res.latency;
    server.latencyText = res.text;
    server.latencyColor = res.color;
    renderServers();
    if (state.selectedServerId === server.id) renderActiveServer();
    else renderDashCards();
  });

  row.querySelector('.btn-del-single').addEventListener('click', async (e) => {
    e.stopPropagation();
    state.servers = state.servers.filter((x) => x.id !== server.id);
    if (state.selectedServerId === server.id) {
      state.selectedServerId = state.servers.length > 0 ? state.servers[0].id : null;
    }
    await window.api.saveState({
      servers: state.servers,
      selectedServerId: state.selectedServerId
    });
    renderServers();
    renderActiveServer();
  });

  return row;
}

function renderServers() {
  if (state.vpnType === 'v2ray') navServerCount.textContent = state.servers.length;
  serversContainer.innerHTML = '';

  const q = (inputSearchServer.value || '').trim().toLowerCase();
  const matches = (s) =>
    !q ||
    (s.tag && s.tag.toLowerCase().includes(q)) ||
    (s.server && s.server.toLowerCase().includes(q)) ||
    (s.protocol && s.protocol.toLowerCase().includes(q)) ||
    (s.group && s.group.toLowerCase().includes(q));
  const filtered = state.servers.filter(matches);
  const filter = getLocFilter();

  if (filter === 'recent') {
    const recent = getRecentServers().filter(matches);
    if (!recent.length) return serversContainer.appendChild(emptyState(t('noRecent')));
    serversContainer.appendChild(buildSection('recent', t('sectionRecent'), ICON_CLOCK, recent.map(buildServerRow), false));
    return;
  }
  if (filter === 'favorites') {
    const favs = filtered.filter((s) => s.favorite);
    if (!favs.length) return serversContainer.appendChild(emptyState(t('noFavorites')));
    serversContainer.appendChild(buildSection('favorites', t('sectionFavorites'), ICON_STAR, favs.map(buildServerRow), false));
    return;
  }

  if (filtered.length === 0) {
    serversContainer.appendChild(emptyState(t('noServersFound')));
    return;
  }

  if (filter === 'recommended' && !q) {
    const smart = getSmartServer();
    if (smart) serversContainer.appendChild(buildSection('smart', t('sectionSmart'), ICON_BOLT, [buildServerRow(smart)], false));
    const recent = getRecentServers().slice(0, 3);
    if (recent.length) serversContainer.appendChild(buildSection('recent', t('sectionRecent'), ICON_CLOCK, recent.map(buildServerRow), false));
  }

  // Group by subscription / custom
  const defaultGroup = t('customGroupTitle');
  const groupsMap = new Map();
  filtered.forEach((server) => {
    const groupName = server.group || defaultGroup;
    if (!groupsMap.has(groupName)) groupsMap.set(groupName, []);
    groupsMap.get(groupName).push(server);
  });

  groupsMap.forEach((groupServers, groupName) => {
    const matchingSub = (state.subscriptions || []).find((s) => s.name === groupName);
    let updateBtn = null;
    if (matchingSub) {
      updateBtn = document.createElement('button');
      updateBtn.type = 'button';
      updateBtn.className = 'btn btn-secondary btn-sm btn-update-group';
      updateBtn.title = t('subGroupUpdate');
      updateBtn.innerHTML = `${ICON_REFRESH}<span>${escapeHtml(t('btnUpdate'))}</span>`;
      updateBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await refreshSubscription(matchingSub, updateBtn);
      });
    }
    serversContainer.appendChild(
      buildSection(`g:${groupName}`, groupName, matchingSub ? ICON_LINK : ICON_FOLDER, groupServers.map(buildServerRow), true, updateBtn)
    );
  });
}

// --- OPENVPN PROFILES ---
function renderOvpnProfiles() {
  if (!ovpnContainer) return;
  ovpnContainer.innerHTML = '';
  const list = state.openvpnProfiles || [];
  if (!list.length) {
    ovpnContainer.appendChild(emptyState(t('noOvpnFound')));
    return;
  }
  const rows = list.map((p) => {
    const isSelected = p.id === state.selectedOpenvpnId;
    const row = document.createElement('div');
    row.className = `loc-row${isSelected ? ' selected' : ''}`;
    row.setAttribute('role', 'radio');
    row.setAttribute('tabindex', '0');
    row.setAttribute('aria-checked', isSelected ? 'true' : 'false');
    row.innerHTML = `
      <span class="flag-wrap">${flagHtml(detectCountry(p.name))}</span>
      <span class="loc-info">
        <span class="loc-meta"><span class="proto-tag ovpn-proto">${escapeHtml(p.proto || '')}</span>${p.username ? `<span>${escapeHtml(p.username)}${p.hasPassword ? ' · ••••' : ''}</span>` : ''}</span>
        <span class="loc-name" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</span>
        <span class="loc-addr">${escapeHtml(p.remote)}:${escapeHtml(p.port)}</span>
      </span>
      <span class="loc-actions">
        <button type="button" class="btn-icon btn-ovpn-edit" title="${escapeHtml(t('editOvpn'))}" aria-label="${escapeHtml(t('editOvpn'))}">${ICON_EDIT}</button>
        <button type="button" class="btn-icon btn-icon-danger btn-ovpn-del" title="${escapeHtml(t('btnDelete'))}" aria-label="${escapeHtml(t('btnDelete'))}">${ICON_TRASH}</button>
      </span>
      <span class="loc-radio" aria-hidden="true">${ICON_CHECK}</span>
    `;
    const select = async () => {
      state.selectedOpenvpnId = p.id;
      await window.api.saveState({ selectedOpenvpnId: p.id });
      renderOvpnProfiles();
      renderActiveServer();
      if (connectionPhase === 'connected') await connect();
    };
    row.addEventListener('click', (e) => {
      if (!e.target.closest('.loc-actions')) select();
    });
    row.addEventListener('keydown', (e) => {
      if (e.target === row && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        select();
      }
    });
    row.querySelector('.btn-ovpn-edit').addEventListener('click', (e) => {
      e.stopPropagation();
      openOvpnEdit(p);
    });
    row.querySelector('.btn-ovpn-del').addEventListener('click', async (e) => {
      e.stopPropagation();
      const ok = await showConfirm({ title: t('btnDelete'), message: t('confirmDeleteOvpn', { name: p.name }), okText: t('btnDelete'), danger: true });
      if (!ok) return;
      const res = await window.api.openvpnDelete(p.id);
      if (!res || !res.success) return showToast(t('updateError'), 'error');
      state.openvpnProfiles = state.openvpnProfiles.filter((x) => x.id !== p.id);
      if (state.selectedOpenvpnId === p.id) {
        state.selectedOpenvpnId = state.openvpnProfiles[0] ? state.openvpnProfiles[0].id : null;
        await window.api.saveState({ selectedOpenvpnId: state.selectedOpenvpnId });
      }
      renderOvpnProfiles();
      renderActiveServer();
    });
    return row;
  });
  const section = buildSection('ovpn', 'OpenVPN', ICON_SHIELD, rows, false);
  section.querySelector('.loc-rows').setAttribute('role', 'radiogroup');
  section.querySelector('.loc-rows').setAttribute('aria-label', 'OpenVPN');
  ovpnContainer.appendChild(section);
}

function upsertOvpnProfile(profile) {
  if (!profile || !profile.id) return;
  const i = state.openvpnProfiles.findIndex((x) => x.id === profile.id);
  if (i >= 0) state.openvpnProfiles[i] = profile;
  else state.openvpnProfiles.push(profile);
}

async function handleOvpnImportResult(res) {
  if (!res || !res.success) {
    if (res && res.error) showToast(`${t('ovpnImportFailed')}: ${res.error}`, 'error', 7000);
    return false;
  }
  upsertOvpnProfile(res.profile);
  if (res.profile && !state.selectedOpenvpnId) {
    state.selectedOpenvpnId = res.profile.id;
    await window.api.saveState({ selectedOpenvpnId: state.selectedOpenvpnId });
  }
  if (Array.isArray(res.warnings) && res.warnings.length) {
    showToast(res.warnings.join('\n'), 'warning', 9000);
  }
  showToast(t('importedCount', { n: 1 }), 'success');
  renderOvpnProfiles();
  if (window.tunnels) window.tunnels.render();
  renderActiveServer();
  if (res.profile && (res.profile.needsAuth || res.profile.authRequired) && (!res.profile.username || !res.profile.hasPassword)) {
    openOvpnEdit(res.profile);
  }
  return true;
}

function openOvpnEdit(p) {
  ovpnEditingId = p.id;
  ovpnEditName.value = p.name || '';
  ovpnEditUser.value = p.username || '';
  ovpnEditPass.value = '';
  ovpnEditPass.type = 'password';
  btnOvpnPassEye.setAttribute('aria-pressed', 'false');
  ovpnEditPass.placeholder = p.hasPassword ? t('ovpnPasswordUnchanged') : '';
  chkOvpnClearPass.checked = false;
  rowOvpnClearPass.hidden = !p.hasPassword;
  ovpnEditModal.classList.add('active');
  setTimeout(() => ovpnEditName.focus(), 30);
}

function closeOvpnEdit() {
  ovpnEditModal.classList.remove('active');
  ovpnEditPass.value = '';
  ovpnEditingId = null;
}

function closeOvpnPaste() {
  ovpnPasteModal.classList.remove('active');
  ovpnPasteText.value = '';
  ovpnPastePass.value = '';
}

function setupOpenvpnEvents() {
  btnOvpnImport.addEventListener('click', async () => {
    btnOvpnImport.disabled = true;
    try {
      await handleOvpnImportResult(await window.api.openvpnImport({}));
    } catch (e) {
      showToast(`${t('ovpnImportFailed')}: ${e.message}`, 'error');
    } finally {
      btnOvpnImport.disabled = false;
    }
  });

  btnOvpnPaste.addEventListener('click', () => {
    ovpnPasteName.value = '';
    ovpnPasteText.value = '';
    ovpnPasteUser.value = '';
    ovpnPastePass.value = '';
    ovpnPasteModal.classList.add('active');
    setTimeout(() => ovpnPasteText.focus(), 30);
  });
  btnOvpnPasteCancel.addEventListener('click', closeOvpnPaste);
  btnCloseOvpnPaste.addEventListener('click', closeOvpnPaste);
  btnOvpnPasteConfirm.addEventListener('click', async () => {
    const configText = ovpnPasteText.value.trim();
    if (!configText) {
      ovpnPasteText.focus();
      return;
    }
    const payload = { configText };
    if (ovpnPasteName.value.trim()) payload.name = ovpnPasteName.value.trim();
    if (ovpnPasteUser.value.trim()) payload.username = ovpnPasteUser.value.trim();
    if (ovpnPastePass.value) payload.password = ovpnPastePass.value;
    btnOvpnPasteConfirm.disabled = true;
    try {
      if (await handleOvpnImportResult(await window.api.openvpnImport(payload))) closeOvpnPaste();
    } catch (e) {
      showToast(`${t('ovpnImportFailed')}: ${e.message}`, 'error');
    } finally {
      btnOvpnPasteConfirm.disabled = false;
    }
  });

  btnOvpnPassEye.addEventListener('click', () => {
    const show = ovpnEditPass.type === 'password';
    ovpnEditPass.type = show ? 'text' : 'password';
    btnOvpnPassEye.setAttribute('aria-pressed', show ? 'true' : 'false');
  });
  chkOvpnClearPass.addEventListener('change', () => {
    ovpnEditPass.disabled = chkOvpnClearPass.checked;
    if (chkOvpnClearPass.checked) ovpnEditPass.value = '';
  });
  btnOvpnEditCancel.addEventListener('click', closeOvpnEdit);
  btnCloseOvpnEdit.addEventListener('click', closeOvpnEdit);
  btnOvpnEditSave.addEventListener('click', async () => {
    if (!ovpnEditingId) return;
    // Empty password = keep current; null = clear.
    const payload = {
      id: ovpnEditingId,
      name: ovpnEditName.value.trim() || undefined,
      username: ovpnEditUser.value.trim(),
      password: chkOvpnClearPass.checked ? null : ovpnEditPass.value
    };
    btnOvpnEditSave.disabled = true;
    try {
      const res = await window.api.openvpnUpdate(payload);
      if (res && res.success) {
        upsertOvpnProfile(res.profile);
        closeOvpnEdit();
        renderOvpnProfiles();
        renderActiveServer();
        showToast(t('credentialsSaved'), 'success');
      } else {
        showToast(`${t('updateError')}: ${(res && res.error) || ''}`, 'error');
      }
    } catch (e) {
      showToast(`${t('updateError')}: ${e.message}`, 'error');
    } finally {
      btnOvpnEditSave.disabled = false;
      chkOvpnClearPass.checked = false;
      ovpnEditPass.disabled = false;
    }
  });
}

async function refreshSubscription(sub, btn) {
  btn.classList.add('updating');
  const spanText = btn.querySelector('span');
  if (spanText) spanText.textContent = t('subUpdating');
  btn.disabled = true;

  const res = await window.api.fetchSubscription(sub.url, sub.name);
  btn.classList.remove('updating');
  if (spanText) spanText.textContent = t('btnUpdate');
  btn.disabled = false;

  if (res && res.success) {
    sub.serverCount = res.servers ? res.servers.length : 0;
    sub.lastUpdated = new Date().toLocaleTimeString();
    if (res.traffic) sub.traffic = res.traffic;

    mergeServers(res.servers || [], sub);
    await window.api.saveState({
      subscriptions: state.subscriptions,
      servers: state.servers,
      selectedServerId: state.selectedServerId
    });
    renderSubs();
    renderServers();
    renderActiveServer();
    showToast(t('subFetchedCount', { n: sub.serverCount }), 'success');
  } else {
    showToast(res && res.error ? `${t('updateError')}: ${res.error}` : t('updateError'), 'error', 7000);
  }
}

async function loadApps() {
  btnRefreshApps.disabled = true;
  try {
    runningApps = (await window.api.getRunningApps()) || [];
  } catch (e) {
    runningApps = [];
  }
  btnRefreshApps.disabled = false;
  renderApps();
}

// Brand icons (simple-icons, CC0) used when the OS icon is not available, keyed by exe / .app name.
const BRAND_APP_ICONS = {
  telegram: 'telegram', 'google chrome': 'googlechrome', chrome: 'googlechrome', firefox: 'firefoxbrowser',
  discord: 'discord', spotify: 'spotify', steam: 'steam', safari: 'safari', brave: 'brave', 'brave browser': 'brave',
  opera: 'opera', vivaldi: 'vivaldi', whatsapp: 'whatsapp', signal: 'signal'
};

function appIconHtml(app) {
  const key = String(app.exeName || '').toLowerCase().replace(/\.exe$/, '');
  // OS icon from main is a data:image/png URL; anything else is ignored
  if (typeof app.icon === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(app.icon)) {
    return `<span class="app-icon"><img src="${app.icon}" alt="" draggable="false"></span>`;
  }
  const slug = BRAND_APP_ICONS[key];
  if (slug) return `<span class="app-icon app-icon--brand"><img src="./assets/app-icons/${slug}.svg" alt="" draggable="false"></span>`;
  const letter = escapeHtml((key.trim()[0] || '?').toUpperCase());
  return `<span class="app-icon app-icon--letter" aria-hidden="true">${letter}</span>`;
}

function renderApps() {
  navAppCount.textContent = (state.proxiedApps || []).length;
  appsContainer.innerHTML = '';

  const q = (inputSearchApp.value || '').trim().toLowerCase();
  const filtered = runningApps.filter((a) => {
    if (!q) return true;
    return (
      (a.exeName && a.exeName.toLowerCase().includes(q)) ||
      (a.title && a.title.toLowerCase().includes(q))
    );
  });

  filtered.forEach((app) => {
    const isChecked = (state.proxiedApps || []).some(
      (x) => x.toLowerCase() === app.exeName.toLowerCase()
    );

    const item = document.createElement('label');
    item.className = `app-item ${isChecked ? 'active' : ''}`;

    item.innerHTML = `
      <span class="app-left">
        <input type="checkbox" class="app-check" ${isChecked ? 'checked' : ''}>
        ${appIconHtml(app)}
        <span class="app-info">
          <strong>${escapeHtml(IS_ANDROID ? (app.title || app.exeName) : app.exeName)}</strong>
          <span>${escapeHtml(IS_ANDROID ? app.exeName : (app.title || 'App'))}</span>
        </span>
      </span>
      ${app.isRunning ? '<span class="app-status-badge">Active</span>' : ''}
    `;

    // <label> forwards clicks to the checkbox, so `change` is the single source of truth.
    const check = item.querySelector('.app-check');
    check.addEventListener('change', async () => {
      if (check.checked) {
        if (!state.proxiedApps.some((x) => x.toLowerCase() === app.exeName.toLowerCase())) {
          state.proxiedApps.push(app.exeName);
        }
      } else {
        state.proxiedApps = state.proxiedApps.filter(
          (x) => x.toLowerCase() !== app.exeName.toLowerCase()
        );
      }
      item.classList.toggle('active', check.checked);
      navAppCount.textContent = state.proxiedApps.length;
      await window.api.saveState({ proxiedApps: state.proxiedApps });
      if (connectionPhase === 'connected' && state.mode === 'perApp') {
        await connect();
      }
    });

    appsContainer.appendChild(item);
  });
}

function renderSubs() {
  subsContainer.innerHTML = '';
  if (!state.subscriptions || state.subscriptions.length === 0) {
    subsContainer.appendChild(emptyState(t('noSubsFound')));
    return;
  }

  state.subscriptions.forEach((sub) => {
    const card = document.createElement('div');
    card.className = 'sub-card';

    card.innerHTML = `
      <div class="sub-left">
        <div class="sub-header-row">
          ${ICON_LINK}
          <strong>${escapeHtml(sub.name)}</strong>
          <span class="sub-badge">${escapeHtml(sub.serverCount || 0)} ${escapeHtml(t('serversCountSuffix'))}</span>
        </div>
        <span class="sub-url">${escapeHtml(sub.url)}</span>
        ${sub.traffic ? `<span class="sub-traffic">${escapeHtml(sub.traffic)}</span>` : ''}
        <span class="sub-meta">${escapeHtml(t('subLastUpdate'))} ${escapeHtml(sub.lastUpdated || '-')}</span>
      </div>
      <div class="sub-actions">
        <button type="button" class="btn btn-secondary btn-sm btn-update-sub">
          ${ICON_REFRESH}
          <span>${escapeHtml(t('btnUpdate'))}</span>
        </button>
        <button type="button" class="btn btn-secondary btn-sm btn-del-sub">
          ${ICON_TRASH}
          <span>${escapeHtml(t('btnDelete'))}</span>
        </button>
      </div>
    `;

    const btnUpdate = card.querySelector('.btn-update-sub');
    btnUpdate.addEventListener('click', () => refreshSubscription(sub, btnUpdate));

    const btnDel = card.querySelector('.btn-del-sub');
    btnDel.addEventListener('click', async () => {
      const ok = await showConfirm({
        title: t('btnDelete'),
        message: t('confirmDeleteSub', { name: sub.name }),
        okText: t('btnDelete'),
        danger: true
      });
      if (!ok) return;
      state.subscriptions = state.subscriptions.filter((x) => x.id !== sub.id);
      state.servers = state.servers.filter((s) => (s.subId ? s.subId !== sub.id : s.group !== sub.name));
      if (!state.servers.some((s) => s.id === state.selectedServerId)) state.selectedServerId = state.servers[0] ? state.servers[0].id : null;
      await window.api.saveState({
        subscriptions: state.subscriptions,
        servers: state.servers,
        selectedServerId: state.selectedServerId
      });
      renderSubs();
      renderServers();
      renderActiveServer();
    });

    subsContainer.appendChild(card);
  });
}

// ========================================================
// CORE SWITCHER & CORE UPDATE HELPERS
// ========================================================

function updateCoreUI(coreType) {
  state.coreType = coreType;
  const isXray = coreType === 'xray';
  if (btnCoreXray) {
    btnCoreXray.classList.toggle('active', isXray);
    btnCoreXray.setAttribute('aria-pressed', isXray ? 'true' : 'false');
  }
  if (btnCoreSingbox) {
    btnCoreSingbox.classList.toggle('active', !isXray);
    btnCoreSingbox.setAttribute('aria-pressed', !isXray ? 'true' : 'false');
  }
  const vTag = document.querySelector('.version-tag');
  if (vTag) {
    const cName = isXray ? 'Xray-core' : 'Sing-box';
    const ver = String(state.appVersion || '').replace(/[^0-9.]/g, '');
    if (state.language === 'fa') {
      const faVer = ver.replace(/[0-9]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d]);
      vTag.textContent = ver ? `نسخه ${faVer} • موتور ${cName}` : `موتور ${cName}`;
    } else {
      vTag.textContent = ver ? `v${ver} • ${cName}` : cName;
    }
  }
}

async function loadCoreVersions() {
  try {
    const versions = await window.api.getCoreVersions();
    if (versions) {
      if (badgeSbVersion && versions.singbox) badgeSbVersion.textContent = versions.singbox;
      if (badgeXrayVersion && versions.xray) badgeXrayVersion.textContent = versions.xray;
    }
  } catch (e) {}
}

async function switchCore(newCore) {
  if (state.coreType === newCore) return;
  state.coreType = newCore;
  updateCoreUI(newCore);
  await window.api.setCoreType(newCore);
  appendLog(`[INFINIX Client] Core engine switched to [${newCore === 'xray' ? 'Xray-core' : 'Sing-box'}].`);
  // Android: apply the new core right away (desktop main process restarts its core itself)
  if (IS_ANDROID && state.vpnType === 'v2ray') {
    if (connectInFlight) {
      await cancelConnect();
      await connect();
    } else if (connectionPhase === 'connected' || connectionPhase === 'reconnecting') {
      await connect();
    }
  }
}

function showAdminRequiredModal(targetCore = 'all') {
  if (!IS_WIN) return;
  pendingTargetCore = targetCore;
  if (adminPromptModal) adminPromptModal.classList.add('active');
}

function closeAdminPromptModal() {
  if (adminPromptModal) adminPromptModal.classList.remove('active');
}

async function checkPendingCoreUpdate() {
  try {
    const pending = localStorage.getItem('pendingCoreUpdate');
    if (!pending) return;

    const isAdmin = await window.api.isAdmin();
    if (!isAdmin) return;

    localStorage.removeItem('pendingCoreUpdate');
    appendLog('[INFINIX Client] Relaunched as Administrator. Running pending core update...');
    openCoreUpdatesModal();

    setTimeout(async () => {
      try {
        if (cucGeneralMsg) cucGeneralMsg.textContent = t('coreUpdateRunningPending');
        if (pending === 'singbox') {
          await doUpdateCore('singbox');
        } else if (pending === 'xray') {
          await doUpdateCore('xray');
        } else {
          await doUpdateAllCores();
        }
      } catch (err) {
        console.error('Pending update failed:', err);
      }
    }, 1200);
  } catch (e) {
    console.error('checkPendingCoreUpdate error:', e);
  }
}

function openCoreUpdatesModal() {
  if ((!IS_WIN && !IS_ANDROID) || !coreUpdateModal) return;
  coreUpdateModal.classList.add('active');
  checkCoreUpdates();
}

function closeCoreUpdatesModal() {
  if (coreUpdateModal) coreUpdateModal.classList.remove('active');
}

function setUpdateButtonsDisabled(disabled) {
  if (btnUpdateSingbox) btnUpdateSingbox.disabled = disabled;
  if (btnUpdateXray) btnUpdateXray.disabled = disabled;
  if (btnUpdateAllCores) btnUpdateAllCores.disabled = disabled;
}

async function checkCoreUpdates() {
  if (!cucStatusSb || !cucStatusXray) return;
  cucStatusSb.textContent = t('statusChecking');
  cucStatusSb.className = 'cuc-badge';
  cucStatusXray.textContent = t('statusChecking');
  cucStatusXray.className = 'cuc-badge';

  setUpdateButtonsDisabled(true);
  if (cucGeneralMsg) cucGeneralMsg.textContent = '';
  if (sbProgressBox) sbProgressBox.style.display = 'none';
  if (xrayProgressBox) xrayProgressBox.style.display = 'none';

  try {
    if (IS_ANDROID) {
      if (cucAdminBanner) cucAdminBanner.hidden = true;
    } else {
      const isAdmin = await window.api.isAdmin();
      if (cucAdminBanner) {
        cucAdminBanner.hidden = false;
        cucAdminBanner.classList.toggle('admin-active', !!isAdmin);
        if (cucAdminTitle) cucAdminTitle.textContent = t(isAdmin ? 'coreUpdateAdminBannerActive' : 'coreUpdateAdminBannerTitle');
        if (cucAdminDesc) {
          cucAdminDesc.hidden = !!isAdmin;
          cucAdminDesc.textContent = t('coreUpdateAdminBannerDesc');
        }
        if (btnRelaunchAdminUpdate) btnRelaunchAdminUpdate.hidden = !!isAdmin;
      }
    }
  } catch (e) {}

  const applyCore = (info, installedEl, latestEl, badge, setUrl) => {
    if (installedEl) installedEl.textContent = info.current;
    if (latestEl) latestEl.textContent = info.latest;
    badge.textContent = t(info.hasUpdate ? 'statusUpdateAvailable' : 'statusUpToDate');
    badge.className = `cuc-badge ${info.hasUpdate ? 'badge-update' : 'badge-ok'}`;
    if (info.hasUpdate) setUrl(info.downloadUrl);
  };

  try {
    const res = await window.api.checkCoreUpdates();
    if (res && res.success) {
      applyCore(res.singbox, sbInstalledVer, sbLatestVer, cucStatusSb, (u) => (latestSbDownloadUrl = u));
      applyCore(res.xray, xrayInstalledVer, xrayLatestVer, cucStatusXray, (u) => (latestXrayDownloadUrl = u));
    } else if (cucGeneralMsg) {
      cucGeneralMsg.textContent = (res && res.error) || t('updateError');
    }
  } catch (err) {
    if (cucGeneralMsg) cucGeneralMsg.textContent = `${t('updateError')}: ${err.message}`;
  }
  setUpdateButtonsDisabled(false);
}

async function doUpdateCore(coreType) {
  const isAdmin = await window.api.isAdmin();
  if (!isAdmin) {
    showAdminRequiredModal(coreType);
    return false;
  }

  if (connectionPhase !== 'disconnected' && connectionPhase !== 'error') {
    showToast(t('coreUpdateDisconnectFirst'), 'warning');
    return false;
  }

  const pBox = coreType === 'singbox' ? sbProgressBox : xrayProgressBox;
  const pFill = coreType === 'singbox' ? sbProgressFill : xrayProgressFill;
  const pText = coreType === 'singbox' ? sbProgressText : xrayProgressText;
  const btn = coreType === 'singbox' ? btnUpdateSingbox : btnUpdateXray;
  const statusBadge = coreType === 'singbox' ? cucStatusSb : cucStatusXray;
  const coreName = coreType === 'singbox' ? 'Sing-box' : 'Xray';

  if (pBox) pBox.style.display = 'flex';
  if (pFill) pFill.style.width = '5%';
  if (pText) pText.textContent = '5%';
  if (btn) btn.disabled = true;
  if (statusBadge) {
    statusBadge.textContent = t('statusUpdating');
    statusBadge.className = 'cuc-badge badge-update';
  }

  const downloadUrl = coreType === 'singbox' ? latestSbDownloadUrl : latestXrayDownloadUrl;
  const fail = (msg) => {
    if (statusBadge) {
      statusBadge.textContent = t('updateError');
      statusBadge.className = 'cuc-badge badge-error';
    }
    if (cucGeneralMsg) cucGeneralMsg.textContent = `${t('updateError')}: ${msg || ''}`;
    if (btn) btn.disabled = false;
    return false;
  };

  try {
    const res = await window.api.updateCore({ coreType, downloadUrl });
    if (res && res.success) {
      if (pFill) pFill.style.width = '100%';
      if (pText) pText.textContent = '100%';
      if (statusBadge) {
        statusBadge.textContent = t('statusUpdated');
        statusBadge.className = 'cuc-badge badge-ok';
      }
      if (cucGeneralMsg) cucGeneralMsg.textContent = `${coreName} → ${res.version}`;
      appendLog(`[INFINIX Client] ${coreName} core updated (${res.version}).`);
      await loadCoreVersions();
      if (coreType === 'singbox' && sbInstalledVer) sbInstalledVer.textContent = res.version;
      if (coreType === 'xray' && xrayInstalledVer) xrayInstalledVer.textContent = res.version;
      setTimeout(checkCoreUpdates, 1000);
      if (IS_ANDROID && window.api.restartApp) {
        const restart = await showConfirm({
          title: t('coreUpdateRestartTitle'),
          message: t('coreUpdateRestartMsg'),
          okText: t('btnRestartApp')
        });
        if (restart) await window.api.restartApp();
      }
      return true;
    }
    if (res && res.requireAdmin) {
      showAdminRequiredModal(coreType);
      return false;
    }
    return fail(res && res.error);
  } catch (err) {
    return fail(err.message);
  }
}

async function doUpdateAllCores() {
  const isAdmin = await window.api.isAdmin();
  if (!isAdmin) {
    showAdminRequiredModal('all');
    return;
  }

  if (connectionPhase !== 'disconnected' && connectionPhase !== 'error') {
    showToast(t('coreUpdateDisconnectFirst'), 'warning');
    return;
  }

  if (btnUpdateAllCores) btnUpdateAllCores.disabled = true;
  try {
    if (cucGeneralMsg) cucGeneralMsg.textContent = 'Sing-box…';
    await doUpdateCore('singbox');
    await delay(600);
    if (cucGeneralMsg) cucGeneralMsg.textContent = 'Xray…';
    await doUpdateCore('xray');
  } catch (err) {
    if (cucGeneralMsg) cucGeneralMsg.textContent = `${t('updateError')}: ${err.message}`;
  } finally {
    if (btnUpdateAllCores) btnUpdateAllCores.disabled = false;
  }
}

// ========================================================
// QR CODE SCANNER (WEBCAM & FILE)
// ========================================================

function playQrSuccessBeep() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(800, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1200, ctx.currentTime + 0.1);
    gain.gain.setValueAtTime(0.2, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.01, ctx.currentTime + 0.12);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
  } catch (e) {}
}

async function openQrScanner(mode = 'config') {
  qrTargetMode = mode;
  if (qrModalTitle) {
    if (mode === 'sub') {
      qrModalTitle.textContent = t('qrModalTitleSub');
    } else {
      qrModalTitle.textContent = t('qrModalTitleConfig');
    }
  }
  if (qrModalDesc) qrModalDesc.textContent = t('qrScanInstruction');
  if (qrCameraError) qrCameraError.style.display = 'none';
  if (qrModal) qrModal.classList.add('active');
  await startCameraStream();
}

async function startCameraStream(deviceId = null) {
  stopCameraStream();
  qrScannerActive = true;

  if (qrCameraError) qrCameraError.style.display = 'none';

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    if (qrCameraError) {
      qrCameraError.style.display = 'flex';
      if (qrErrorMsg) qrErrorMsg.textContent = t('qrCameraError');
    }
    return;
  }

  try {
    const constraints = {
      video: deviceId
        ? { deviceId: { exact: deviceId } }
        : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
    };

    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    qrStream = stream;

    if (qrVideo) {
      qrVideo.srcObject = stream;
      qrVideo.setAttribute('playsinline', 'true');
      await qrVideo.play();
      requestAnimationFrame(scanQrFrame);
    }

    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = devices.filter((d) => d.kind === 'videoinput');
      if (qrCameraSelect) {
        if (videoDevices.length > 1) {
          qrCameraSelect.style.display = 'block';
          qrCameraSelect.innerHTML = '';
          videoDevices.forEach((dev, idx) => {
            const opt = document.createElement('option');
            opt.value = dev.deviceId;
            opt.textContent = dev.label || `Camera ${idx + 1}`;
            if (deviceId && dev.deviceId === deviceId) opt.selected = true;
            qrCameraSelect.appendChild(opt);
          });
        } else {
          qrCameraSelect.style.display = 'none';
        }
      }
    } catch (e) {}
  } catch (err) {
    console.warn('[QR] Camera stream error:', err);
    if (qrCameraError) {
      qrCameraError.style.display = 'flex';
      if (qrErrorMsg) {
        qrErrorMsg.textContent = (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')
          ? t('qrCameraAccessDenied')
          : t('qrCameraError');
      }
    }
  }
}

function scanQrFrame() {
  if (!qrScannerActive || !qrVideo || !qrCanvas) return;

  if (qrVideo.readyState === qrVideo.HAVE_ENOUGH_DATA) {
    qrCanvas.width = qrVideo.videoWidth;
    qrCanvas.height = qrVideo.videoHeight;
    const ctx = qrCanvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(qrVideo, 0, 0, qrCanvas.width, qrCanvas.height);

    const imgData = ctx.getImageData(0, 0, qrCanvas.width, qrCanvas.height);
    if (typeof jsQR !== 'undefined') {
      const code = jsQR(imgData.data, imgData.width, imgData.height, {
        inversionAttempts: 'dontInvert'
      });

      if (code && code.data && code.data.trim()) {
        const text = code.data.trim();
        playQrSuccessBeep();
        closeQrScanner();
        handleScannedQrResult(text, qrTargetMode);
        return;
      }
    }
  }

  if (qrScannerActive) {
    qrAnimFrameId = requestAnimationFrame(scanQrFrame);
  }
}

function stopCameraStream() {
  qrScannerActive = false;
  if (qrAnimFrameId) {
    cancelAnimationFrame(qrAnimFrameId);
    qrAnimFrameId = null;
  }
  if (qrStream) {
    qrStream.getTracks().forEach((track) => track.stop());
    qrStream = null;
  }
  if (qrVideo) qrVideo.srcObject = null;
}

function closeQrScanner() {
  stopCameraStream();
  if (qrModal) qrModal.classList.remove('active');
  if (qrFileInput) qrFileInput.value = '';
}

function handleQrFileSelected(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (event) => {
    const img = new Image();
    img.onload = () => {
      if (!qrCanvas) return;
      qrCanvas.width = img.width;
      qrCanvas.height = img.height;
      const ctx = qrCanvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const imgData = ctx.getImageData(0, 0, img.width, img.height);
      if (typeof jsQR !== 'undefined') {
        const code = jsQR(imgData.data, imgData.width, imgData.height, {
          inversionAttempts: 'attemptBoth'
        });
        if (code && code.data && code.data.trim()) {
          playQrSuccessBeep();
          closeQrScanner();
          handleScannedQrResult(code.data.trim(), qrTargetMode);
        } else {
          showToast(t('qrNoCodeFound'), 'error');
        }
      }
    };
    img.src = event.target.result;
  };
  reader.readAsDataURL(file);
}

function fillSubFromUrl(rawText) {
  inputSubUrl.value = rawText;
  if (!inputSubName.value.trim()) {
    try {
      inputSubName.value = new URL(rawText).hostname || 'QR Sub';
    } catch (e) {
      inputSubName.value = 'QR Sub';
    }
  }
  switchTab('tab-subs');
  showToast(t('qrSuccessSub'), 'info');
  btnAddSub.click();
}

async function handleScannedQrResult(rawText, mode) {
  if (!rawText) return;
  // SSH accounts / WireGuard configs / OpenVPN text are recognised first
  if (window.tunnels && (await window.tunnels.tryImportText(rawText, '', 'qr'))) return;

  const isHttpUrl = rawText.startsWith('http://') || rawText.startsWith('https://');
  if (isHttpUrl) {
    fillSubFromUrl(rawText);
    return;
  }

  const parsed = await window.api.parseLinks(rawText);
  if (parsed && parsed.length > 0) {
    await addParsedServers(parsed);
    switchTab('tab-servers');
    showToast(`${t('qrSuccessConfig')} (${parsed.length})`, 'success');
  } else if (mode === 'sub') {
    inputSubUrl.value = rawText;
    switchTab('tab-subs');
  } else {
    showToast(t('qrNoCodeFound'), 'error');
  }
}
