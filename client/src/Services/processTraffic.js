const { execFile } = require('child_process');
const { appKeyFromPath } = require('./trafficMonitor');

/**
 * macOS per-app traffic from the OS (`nettop`, no root needed). Used when the engine itself can't tell
 * which app sent what (OpenVPN tunnels the whole system, so every app's traffic goes through the client).
 * Emits the same shape as TrafficMonitor.getApps().
 */
class ProcessTraffic {
  constructor() {
    this.timer = null;
    this.prev = new Map(); // "pid|flow tuple" -> { in, out } — per connection, so closed connections don't lose bytes
    this.paths = new Map(); // pid -> executable path
    this.apps = new Map();
    this.lastTick = 0;
    this.busy = false;
  }

  static supported() {
    return process.platform === 'darwin';
  }

  start(onApps, intervalMs = 1000) {
    this.stop();
    if (!ProcessTraffic.supported()) return;
    this.onApps = onApps;
    this.tick(true); // baseline: only traffic after connect counts
    this.timer = setInterval(() => this.tick(false), intervalMs);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.prev = new Map();
    this.paths = new Map();
    this.apps = new Map();
    this.lastTick = 0;
  }

  run(file, args) {
    return new Promise((resolve) => {
      execFile(file, args, { timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => resolve(err ? '' : String(out)));
    });
  }

  async tick(baseline) {
    if (this.busy) return;
    this.busy = true;
    try {
      // Per-flow rows (not -P): a process row "name.pid,in,out," followed by its connections "tcp4 a:p<->b:q,in,out,".
      // Process totals only cover *open* connections and drop when they close, so we diff each connection.
      const out = await this.run('/usr/bin/nettop', ['-L', '1', '-x', '-J', 'bytes_in,bytes_out']);
      if (!this.timer && !baseline) return;
      const now = Date.now();
      const dt = Math.max(0.5, (now - (this.lastTick || now - 1000)) / 1000);
      this.lastTick = now;

      const perPid = new Map(); // pid -> { dIn, dOut }
      const next = new Map();
      let pid = null;
      for (const raw of out.split('\n').slice(1)) {
        const line = raw.trim();
        if (!line) continue;
        const flow = /^((?:tcp|udp)\S*\s+.+?),(\d*),(\d*),?$/.exec(line);
        if (!flow) {
          const proc = /^(.*)\.(\d+),\d*,\d*,?$/.exec(line);
          pid = proc ? proc[2] : null;
          continue;
        }
        if (!pid || flow[2] === '' || /\*[:.]\*<->\*[:.]\*/.test(flow[1])) continue; // listeners / no counters
        const key = `${pid}|${flow[1]}`;
        const bin = Number(flow[2]);
        const bout = Number(flow[3] || 0);
        next.set(key, { in: bin, out: bout });
        if (baseline) continue;
        const p = this.prev.get(key) || { in: 0, out: 0 }; // new connection since last sample: all of it is new
        const dIn = Math.max(0, bin - p.in);
        const dOut = Math.max(0, bout - p.out);
        if (!dIn && !dOut) continue;
        const acc = perPid.get(pid) || { dIn: 0, dOut: 0 };
        acc.dIn += dIn;
        acc.dOut += dOut;
        perPid.set(pid, acc);
      }
      this.prev = next;
      const deltas = Array.from(perPid, ([p, d]) => ({ pid: p, ...d }));
      if (baseline) return;

      // resolve executable paths for new pids (one ps call)
      const unknown = deltas.map((d) => d.pid).filter((pid) => !this.paths.has(pid));
      if (unknown.length) {
        const ps = await this.run('/bin/ps', ['-o', 'pid=,comm=', '-p', unknown.join(',')]);
        for (const l of ps.split('\n')) {
          const m = /^\s*(\d+)\s+(.+)$/.exec(l);
          if (m) this.paths.set(m[1], m[2].trim());
        }
      }

      for (const a of this.apps.values()) {
        a.downSpeed = 0;
        a.upSpeed = 0;
        a.connections = 0;
      }
      for (const d of deltas) {
        const p = this.paths.get(d.pid) || '';
        // the tunnel itself (encrypted copy of everything) and our own app are not "apps using the client"
        if (!p || /\/core\/openvpn$|\/INFINIX Client\.app\/|^\/usr\/sbin\/|^\/usr\/libexec\/|^\/System\/Library\/(?!Frameworks\/WebKit)/.test(p)) continue;
        const key = appKeyFromPath(p);
        const app = this.apps.get(key.id) || { ...key, down: 0, up: 0, downSpeed: 0, upSpeed: 0, connections: 0 };
        app.down += d.dIn;
        app.up += d.dOut;
        app.downSpeed += d.dIn / dt;
        app.upSpeed += d.dOut / dt;
        app.connections += 1;
        this.apps.set(key.id, app);
      }
      if (this.onApps) {
        const list = Array.from(this.apps.values())
          .sort((a, b) => b.connections - a.connections || b.downSpeed + b.upSpeed - (a.downSpeed + a.upSpeed) || b.down + b.up - (a.down + a.up))
          .slice(0, 24)
          .map((a) => ({ id: a.id, name: a.name, iconPath: a.iconPath, down: a.down, up: a.up, downSpeed: Math.round(a.downSpeed), upSpeed: Math.round(a.upSpeed), connections: a.connections }));
        this.onApps(list);
      }
    } finally {
      this.busy = false;
    }
  }
}

module.exports = ProcessTraffic;
