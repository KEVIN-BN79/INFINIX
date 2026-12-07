const http = require('http');
const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const pathHelper = require('./pathHelper');

class TrafficMonitor {
  constructor(port = 20809, apiSecret = '') {
    this.port = port;
    this.apiSecret = apiSecret;
    this.statsPort = port + 1; // 20810 for Xray Stats API
    this.coreDir = pathHelper.getCoreDir();
    this.xrayExe = path.join(this.coreDir, pathHelper.exeName('xray'));

    this.timer = null;
    this.onTrafficCallback = null;
    this.activeCore = 'singbox';
    this.apps = new Map(); // appId -> { name, iconPath, down, up, downSpeed, upSpeed, connections }
    this.conns = new Map(); // clash connection id -> last seen { down, up }

    this.lastDownloadTotal = 0;
    this.lastUploadTotal = 0;
    this.lastTime = 0;
    this.accumulatedDown = 0;
    this.accumulatedUp = 0;
  }

  start(onTraffic, activeCore = 'singbox') {
    this.stop();
    this.onTrafficCallback = onTraffic;
    this.activeCore = (activeCore || 'singbox').toLowerCase();

    this.lastDownloadTotal = 0;
    this.lastUploadTotal = 0;
    this.lastTime = Date.now();
    this.hasInitialized = false;

    this.timer = setInterval(() => {
      if (this.activeCore === 'xray') {
        this.fetchXrayTraffic();
      } else {
        this.fetchSingboxTraffic();
      }
    }, 1000);
  }

  /**
   * Per-application traffic from Clash API connection metadata (processPath, sing-box only).
   * Each connection's bytes are cumulative; we add only what changed since the last poll, so
   * closed connections keep counting toward their app's session totals.
   */
  trackApps(connections) {
    const now = Date.now();
    const dt = Math.max(0.2, (now - (this.lastAppPoll || now - 1000)) / 1000);
    this.lastAppPoll = now;
    const seen = new Set();
    for (const app of this.apps.values()) {
      app.downSpeed = 0;
      app.upSpeed = 0;
      app.connections = 0;
    }
    for (const c of connections) {
      const meta = c.metadata || {};
      // "C:\\...\\chrome.exe" / "/Applications/.../Google Chrome Helper (alice)" → strip the " (user)" suffix
      const procPath = String(meta.processPath || '').replace(/ \([^()]*\)$/, '');
      if (!procPath || !c.id) continue;
      seen.add(c.id);
      const prev = this.conns.get(c.id) || { down: 0, up: 0 };
      const dDown = Math.max(0, (c.download || 0) - prev.down);
      const dUp = Math.max(0, (c.upload || 0) - prev.up);
      this.conns.set(c.id, { down: c.download || 0, up: c.upload || 0 });
      const key = appKeyFromPath(procPath);
      const app = this.apps.get(key.id) || { ...key, down: 0, up: 0, downSpeed: 0, upSpeed: 0, connections: 0 };
      app.down += dDown;
      app.up += dUp;
      app.downSpeed += dDown / dt;
      app.upSpeed += dUp / dt;
      app.connections += 1;
      app.lastSeen = now;
      this.apps.set(key.id, app);
    }
    for (const id of this.conns.keys()) if (!seen.has(id)) this.conns.delete(id);
  }

  /** Apps of this session, busiest first (active ones on top). */
  getApps() {
    return Array.from(this.apps.values())
      .sort((a, b) => b.connections - a.connections || b.downSpeed + b.upSpeed - (a.downSpeed + a.upSpeed) || b.down + b.up - (a.down + a.up))
      .slice(0, 24)
      .map((a) => ({ id: a.id, name: a.name, iconPath: a.iconPath, down: a.down, up: a.up, downSpeed: Math.round(a.downSpeed), upSpeed: Math.round(a.upSpeed), connections: a.connections }));
  }

  stop() {
    this.apps = new Map();
    this.conns = new Map();
    this.lastAppPoll = 0;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.lastDownloadTotal = 0;
    this.lastUploadTotal = 0;
    this.lastTime = 0;
  }

  fetchSingboxTraffic() {
    const req = http.get(
      `http://127.0.0.1:${this.port}/connections`,
      { timeout: 1500, headers: this.apiSecret ? { Authorization: `Bearer ${this.apiSecret}` } : {} },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          try {
            const data = JSON.parse(raw);
            // sing-box's downloadTotal/uploadTotal already include active connections
            // (adding data.connections on top double-counted every live byte).
            const downTotal = data.downloadTotal || 0;
            const upTotal = data.uploadTotal || 0;
            this.trackApps(Array.isArray(data.connections) ? data.connections : []);
            this.processTrafficDelta(downTotal, upTotal);
          } catch (e) {}
        });
      }
    );

    req.on('error', () => {});
    req.on('timeout', () => req.destroy());
  }

  fetchXrayTraffic() {
    if (!fs.existsSync(this.xrayExe)) return;

    execFile(
      this.xrayExe,
      ['api', 'statsquery', `--server=127.0.0.1:${this.statsPort}`],
      { timeout: 900, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout) return;
        try {
          const json = JSON.parse(stdout);
          let upTotal = 0;
          let downTotal = 0;

          if (json.stat && Array.isArray(json.stat)) {
            for (const item of json.stat) {
              const val = parseInt(item.value || 0, 10);
              const name = (item.name || '').toLowerCase();
              // Count http-in and socks-in traffic
              if (name.includes('inbound') && !name.includes('api-in')) {
                if (name.includes('uplink')) upTotal += val;
                if (name.includes('downlink')) downTotal += val;
              }
            }
          }

          this.processTrafficDelta(downTotal, upTotal);
        } catch (e) {}
      }
    );
  }

  processTrafficDelta(downTotal, upTotal) {
    const now = Date.now();
    const timeDelta = Math.max(0.2, (now - (this.lastTime || (now - 1000))) / 1000);

    let downSpeed = 0;
    let upSpeed = 0;
    let deltaDown = 0;
    let deltaUp = 0;

    if (this.hasInitialized) {
      deltaDown = Math.max(0, downTotal - this.lastDownloadTotal);
      deltaUp = Math.max(0, upTotal - this.lastUploadTotal);
      if (downTotal >= this.lastDownloadTotal) {
        downSpeed = Math.round((downTotal - this.lastDownloadTotal) / timeDelta);
      }
      if (upTotal >= this.lastUploadTotal) {
        upSpeed = Math.round((upTotal - this.lastUploadTotal) / timeDelta);
      }
    } else {
      this.hasInitialized = true;
    }

    this.lastDownloadTotal = downTotal;
    this.lastUploadTotal = upTotal;
    this.lastTime = now;

    if (this.onTrafficCallback) {
      this.onTrafficCallback({
        downSpeedStr: this.formatSpeed(downSpeed),
        upSpeedStr: this.formatSpeed(upSpeed),
        downTotalStr: this.formatBytes(downTotal),
        upTotalStr: this.formatBytes(upTotal),
        downSpeed,
        upSpeed,
        downTotal,
        upTotal,
        deltaDown,
        deltaUp,
        apps: this.activeCore === 'xray' ? null : this.getApps()
      });
    }
  }

  formatSpeed(bytes) {
    if (!bytes || bytes <= 0) return '0 B/s';
    if (bytes < 1024) return `${bytes} B/s`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB/s`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB/s`;
  }

  formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
}

/** Group helper processes under their app: macOS → outermost .app bundle; Windows → exe. */
function appKeyFromPath(p) {
  // Safari (and other WebKit apps) send traffic from the system WebKit networking service
  if (/\/com\.apple\.WebKit\.Networking/.test(p)) return { id: 'webkit-networking', name: 'Safari', iconPath: '/Applications/Safari.app' };
  const mac = /^(.*?\/([^/]+)\.app)(\/|$)/.exec(p);
  if (mac) return { id: mac[1].toLowerCase(), name: mac[2], iconPath: mac[1] };
  const base = p.split(/[\\/]/).pop() || p;
  return { id: p.toLowerCase(), name: base.replace(/\.exe$/i, ''), iconPath: /\.exe$/i.test(p) ? p : '' };
}

module.exports = TrafficMonitor;
module.exports.appKeyFromPath = appKeyFromPath;
