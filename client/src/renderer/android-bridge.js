// Android WebView bridge adapter for INFINIX Client.
// On Electron desktop, window.api is already exposed by preload.js, so this is a no-op.
(function () {
  if (window.api) return;
  const nativePort = window.infinixNative || window.infinixAndroidBridge;
  if (!nativePort) return;

  const pending = new Map();
  const listeners = new Map();
  let seq = 0;

  function emit(channel, data) {
    const set = listeners.get(channel);
    if (!set) return;
    set.forEach((cb) => {
      try {
        cb(data);
      } catch (_) {}
    });
  }

  function on(channel, cb) {
    if (typeof cb !== 'function') return () => {};
    if (!listeners.has(channel)) listeners.set(channel, new Set());
    listeners.get(channel).add(cb);
    return () => {
      const set = listeners.get(channel);
      if (set) set.delete(cb);
    };
  }

  function handleMessage(raw) {
    try {
      const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'reply' && msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.ok) resolve(msg.result);
        else reject(new Error(msg.error || 'Native bridge error'));
      } else if (msg.type === 'event' && msg.channel) {
        emit(msg.channel, msg.data);
      }
    } catch (_) {}
  }

  window.__infinixOnNativeMsg = handleMessage;
  if (window.infinixNative) {
    window.infinixNative.onmessage = function (event) {
      handleMessage(event && event.data !== undefined ? event.data : event);
    };
  }

  function invoke(method, ...args) {
    return new Promise((resolve, reject) => {
      const id = 'm' + (++seq);
      pending.set(id, { resolve, reject });
      try {
        nativePort.postMessage(JSON.stringify({ id, method, args }));
      } catch (err) {
        pending.delete(id);
        reject(err);
      }
    });
  }

  window.api = {
    platform: 'android',
    getInitialState: () => invoke('getInitialState'),
    saveState: (patch) => invoke('saveState', patch),
    connect: (server, settings) => invoke('connect', server, settings),
    disconnect: () => invoke('disconnect'),
    openvpnImport: (opts) => invoke('openvpnImport', opts || {}),
    openvpnUpdate: (opts) => invoke('openvpnUpdate', opts || {}),
    openvpnDelete: (id) => invoke('openvpnDelete', id),
    sshSave: (params) => invoke('sshSave', params || {}),
    wgImport: (params) => invoke('wgImport', params || {}),
    tunnelRename: (params) => invoke('tunnelRename', params || {}),
    tunnelDelete: (params) => invoke('tunnelDelete', params || {}),
    importConfigText: (params) => invoke('importConfigText', params || {}),
    testPing: (server) => invoke('testPing', server),
    testAllPings: (servers) => invoke('testAllPings', servers),
    getRunningApps: () => invoke('getRunningApps'),
    parseLinks: (rawText, groupName) => invoke('parseLinks', rawText, groupName),
    fetchSubscription: (url, name) => invoke('fetchSubscription', url, name),
    getLogs: () => invoke('getLogs'),
    isAdmin: () => invoke('isAdmin'),
    getShortcutInfo: () => invoke('getShortcutInfo'),
    testNotification: () => invoke('testNotification'),
    getUsage: () => invoke('getUsage'),
    restartApp: () => invoke('restartApp'),
    relaunchAsAdmin: () => Promise.resolve(false),
    getCoreVersions: () => invoke('getCoreVersions'),
    checkCoreUpdates: () => invoke('checkCoreUpdates'),
    updateCore: (opts) => invoke('updateCore', opts || {}),
    setCoreType: (coreType) => invoke('setCoreType', coreType),
    clipboardRead: () => invoke('clipboardRead'),
    clipboardWrite: (value) => invoke('clipboardWrite', value),

    onStateChange: (cb) => on('state-change', cb),
    onLogReceived: (cb) => on('log-received', cb),
    onPingUpdated: (cb) => on('ping-updated', cb),
    onTrafficUpdated: (cb) => on('traffic-updated', cb),
    onTlsVerifyFailed: (cb) => on('tls-verify-failed', cb),
    onCoreUpdateProgress: (cb) => on('core-update-progress', cb),
    onUsageUpdated: (cb) => on('usage-updated', cb),
    onAppsTraffic: (cb) => on('apps-traffic', cb)
  };
})();
