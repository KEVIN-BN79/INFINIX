const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  getInitialState: () => ipcRenderer.invoke('get-initial-state'),
  saveState: (state) => ipcRenderer.invoke('save-state', state),
  connect: (serverId) => ipcRenderer.invoke('connect', serverId),
  disconnect: () => ipcRenderer.invoke('disconnect'),
  openvpnImport: (params) => ipcRenderer.invoke('openvpn-import', params),
  openvpnUpdate: (params) => ipcRenderer.invoke('openvpn-update', params),
  openvpnDelete: (id) => ipcRenderer.invoke('openvpn-delete', id),
  sshSave: (params) => ipcRenderer.invoke('ssh-save', params),
  wgImport: (params) => ipcRenderer.invoke('wg-import', params),
  tunnelRename: (params) => ipcRenderer.invoke('tunnel-rename', params),
  tunnelDelete: (params) => ipcRenderer.invoke('tunnel-delete', params),
  importConfigText: (params) => ipcRenderer.invoke('import-config-text', params),
  testPing: (serverId) => ipcRenderer.invoke('test-ping', serverId),
  testAllPings: () => ipcRenderer.invoke('test-all-pings'),
  getRunningApps: () => ipcRenderer.invoke('get-running-apps'),
  parseLinks: (text) => ipcRenderer.invoke('parse-links', text),
  fetchSubscription: (url, name) => ipcRenderer.invoke('fetch-subscription', url, name),
  getLogs: () => ipcRenderer.invoke('get-logs'),
  isAdmin: () => ipcRenderer.invoke('is-admin'),
  getShortcutInfo: () => ipcRenderer.invoke('get-shortcut-info'),
  testNotification: () => ipcRenderer.invoke('test-notification'),
  getUsage: () => ipcRenderer.invoke('get-usage'),
  onUsageUpdated: (callback) => {
    ipcRenderer.on('usage-updated', (event, days) => callback(days));
  },
  onAppsTraffic: (callback) => {
    ipcRenderer.on('apps-traffic', (event, apps) => callback(apps));
  },
  relaunchAsAdmin: () => ipcRenderer.invoke('relaunch-as-admin'),

  // Core switcher & updates
  getCoreVersions: () => ipcRenderer.invoke('get-core-versions'),
  checkCoreUpdates: () => ipcRenderer.invoke('check-core-updates'),
  updateCore: (params) => ipcRenderer.invoke('update-core', params),
  setCoreType: (coreType) => ipcRenderer.invoke('set-core-type', coreType),

  // Event listeners
  onStateChange: (callback) => {
    ipcRenderer.on('state-changed', (event, data) => callback(data));
  },
  onLogReceived: (callback) => {
    ipcRenderer.on('log-received', (event, log) => callback(log));
  },
  onPingUpdated: (callback) => {
    ipcRenderer.on('ping-updated', (event, server) => callback(server));
  },
  onTrafficUpdated: (callback) => {
    ipcRenderer.on('traffic-updated', (event, traffic) => callback(traffic));
  },
  onTlsVerifyFailed: (callback) => {
    ipcRenderer.on('tls-verify-failed', (event, data) => callback(data));
  },
  onCoreUpdateProgress: (callback) => {
    ipcRenderer.on('core-update-progress', (event, data) => callback(data));
  }
});
