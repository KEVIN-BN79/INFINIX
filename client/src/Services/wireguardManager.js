/**
 * WireGuard with the official WireGuard for Windows engine (wireguard.exe + WireGuardNT driver).
 *
 *   connect:    wireguard.exe /installtunnelservice <run\InfinixWG.conf>   → Windows service "WireGuardTunnel$InfinixWG"
 *   disconnect: wireguard.exe /uninstalltunnelservice InfinixWG
 *   status:     wg.exe show InfinixWG dump   (handshake time + transfer counters)
 *
 * Kill switch: WireGuard for Windows blocks all untunnelled traffic itself when the only peer has
 * AllowedIPs = 0.0.0.0/0, ::/0 (its built-in firewall). Bypass Iran is IP based: Iranian ranges
 * (from geoip.dat) and LAN ranges are left out of AllowedIPs, so those go direct.
 */
const fs = require('fs');
const { tr, err: msgErr } = require('./messages');
const path = require('path');
const { execFile } = require('child_process');
const pathHelper = require('./pathHelper');

const TUNNEL = 'InfinixWG';
const SERVICE = `WireGuardTunnel$${TUNNEL}`;
const HANDSHAKE_TIMEOUT_MS = 20000;

function run(file, args, timeout = 30000) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: String(stdout || ''), err: String(stderr || (err && err.message) || '') });
    });
  });
}

// ---------- geoip.dat (V2Ray protobuf) → IPv4 ranges of one country ----------
function readVarint(buf, pos) {
  let result = 0;
  let shift = 0;
  for (;;) {
    const b = buf[pos++];
    result += (b & 0x7f) * 2 ** shift;
    if (!(b & 0x80)) return [result, pos];
    shift += 7;
  }
}

/** Returns [start,end] IPv4 ranges (as numbers) for a country code from geoip.dat. */
function geoipRanges(file, code) {
  const buf = fs.readFileSync(file);
  const want = Buffer.from(code.toUpperCase());
  let pos = 0;
  while (pos < buf.length) {
    let tag;
    [tag, pos] = readVarint(buf, pos);
    if (tag >> 3 !== 1 || (tag & 7) !== 2) throw new Error('bad geoip.dat');
    let len;
    [len, pos] = readVarint(buf, pos);
    const end = pos + len;
    // GeoIP { string country_code = 1; repeated CIDR cidr = 2; ... }
    let p = pos;
    let t;
    [t, p] = readVarint(buf, p);
    let match = false;
    if (t === 0x0a) {
      let l;
      [l, p] = readVarint(buf, p);
      match = buf.subarray(p, p + l).toString().toUpperCase() === want.toString();
      p += l;
    }
    if (match) {
      const ranges = [];
      while (p < end) {
        [t, p] = readVarint(buf, p);
        let l;
        if ((t & 7) === 2) {
          [l, p] = readVarint(buf, p);
          if (t >> 3 === 2) {
            // CIDR { bytes ip = 1; uint32 prefix = 2; }
            const cEnd = p + l;
            let ip = null;
            let prefix = 0;
            let q = p;
            while (q < cEnd) {
              let ct;
              [ct, q] = readVarint(buf, q);
              if (ct === 0x0a) {
                let il;
                [il, q] = readVarint(buf, q);
                ip = buf.subarray(q, q + il);
                q += il;
              } else if (ct === 0x10) {
                [prefix, q] = readVarint(buf, q);
              } else break;
            }
            if (ip && ip.length === 4 && prefix <= 32) {
              const start = ip.readUInt32BE(0) & (prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0);
              ranges.push([start >>> 0, (start >>> 0) + 2 ** (32 - prefix) - 1]);
            }
          }
          p += l;
        } else if ((t & 7) === 0) {
          [, p] = readVarint(buf, p);
        } else break;
      }
      return ranges;
    }
    pos = end;
  }
  return [];
}

const LAN_V4 = ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.168.0.0/16', '224.0.0.0/4', '240.0.0.0/4'];

function cidrToRange(c) {
  const [ip, bits] = c.split('/');
  const n = ip.split('.').reduce((a, x) => a * 256 + parseInt(x, 10), 0);
  const b = parseInt(bits, 10);
  return [n, n + 2 ** (32 - b) - 1];
}

/** Complement of the given ranges inside 0.0.0.0/0, as minimal CIDRs. */
function complementCidrs(ranges) {
  const sorted = ranges.slice().sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const r of sorted) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  const out = [];
  let cur = 0;
  const emit = (s, e) => {
    while (s <= e) {
      let size = 32;
      while (size > 0) {
        const block = 2 ** (32 - size + 1);
        if (s % block !== 0 || s + block - 1 > e) break;
        size--;
      }
      const ip = [s >>> 24, (s >>> 16) & 255, (s >>> 8) & 255, s & 255].join('.');
      out.push(`${ip}/${size}`);
      s += 2 ** (32 - size);
    }
  };
  for (const [s, e] of merged) {
    if (s > cur) emit(cur, s - 1);
    cur = Math.max(cur, e + 1);
  }
  if (cur <= 0xffffffff) emit(cur, 0xffffffff);
  return out;
}

class WireGuardManager {
  constructor(coreDir) {
    this.coreDir = coreDir;
    this.runtimeDir = pathHelper.getRuntimeDir();
    this.confPath = path.join(this.runtimeDir, `${TUNNEL}.conf`);
    this.isRunning = false;
    this.currentServer = null;
    this.logs = [];
    this.timer = null;
    this.lastBytes = null;
    this.bypassCache = null;
  }

  setCallbacks(onLog, onState, onTraffic) {
    this.onLog = onLog;
    this.onState = onState;
    this.onTraffic = onTraffic;
  }

  log(msg) {
    const line = `[${new Date().toTimeString().split(' ')[0]}] [WireGuard] ${msg}`;
    this.logs.push(line);
    if (this.logs.length > 500) this.logs.shift();
    try {
      fs.appendFileSync(path.join(this.runtimeDir, 'core.log'), line + '\n');
    } catch (e) {}
    if (this.onLog) this.onLog(line);
  }

  /** Bundled copy (resources\core\wireguard) first, then an installed WireGuard for Windows. */
  exePaths() {
    const candidates = [path.join(this.coreDir, 'wireguard'), path.join(process.env.ProgramFiles || 'C:\\Program Files', 'WireGuard')];
    for (const dir of candidates) {
      const wireguard = path.join(dir, 'wireguard.exe');
      const wg = path.join(dir, 'wg.exe');
      if (fs.existsSync(wireguard) && fs.existsSync(wg)) return { wireguard, wg };
    }
    return null;
  }

  available() {
    return process.platform === 'win32' && !!this.exePaths();
  }

  bypassAllowedIps() {
    if (this.bypassCache) return this.bypassCache;
    const geoip = path.join(this.coreDir, 'geoip.dat');
    let ir = [];
    try {
      ir = geoipRanges(geoip, 'IR');
    } catch (e) {
      this.log(`⚠️ geoip.dat could not be read (${e.message}); Bypass Iran only routes the local network directly.`);
    }
    // every excluded range costs Windows routes: merge, then keep blocks of /20 (4096 addresses) and larger.
    // That covers ~90% of Iranian address space with ~1700 routes; the small remainder simply goes via the client.
    const merged = [];
    for (const r of ir.slice().sort((a, b) => a[0] - b[0])) {
      const last = merged[merged.length - 1];
      if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
      else merged.push([r[0], r[1]]);
    }
    const big = merged.filter((r) => r[1] - r[0] + 1 >= 4096);
    this.bypassCache = complementCidrs([...big, ...LAN_V4.map(cidrToRange)]);
    return this.bypassCache;
  }

  buildConf(server, settings) {
    const lines = ['[Interface]', `PrivateKey = ${server.wgPrivateKey}`, `Address = ${server.wgAddresses.join(', ')}`];
    // DNS inside the tunnel (the config's own, else public resolvers) → no DNS leak to the ISP
    lines.push(`DNS = ${(server.wgDns && server.wgDns.length ? server.wgDns : ['1.1.1.1', '8.8.8.8']).join(', ')}`);
    if (server.wgMtu) lines.push(`MTU = ${server.wgMtu}`);
    lines.push('', '[Peer]', `PublicKey = ${server.wgPublicKey}`);
    if (server.wgPreSharedKey) lines.push(`PresharedKey = ${server.wgPreSharedKey}`);
    const host = server.server.includes(':') && !server.server.startsWith('[') ? `[${server.server}]` : server.server;
    lines.push(`Endpoint = ${host}:${server.serverPort || 51820}`);
    let allowed;
    if (settings.bypassIran) {
      allowed = [...this.bypassAllowedIps(), '::/0'];
      this.log(`🇮🇷 Bypass Iran: Iranian IPs and the local network connect directly (${allowed.length - 1} routes via the client).`);
    } else {
      // exactly 0.0.0.0/0 + ::/0 → WireGuard for Windows turns on its own kill switch (blocks untunnelled traffic)
      allowed = ['0.0.0.0/0', '::/0'];
    }
    lines.push(`AllowedIPs = ${allowed.join(', ')}`);
    lines.push(`PersistentKeepalive = ${server.wgKeepalive || 25}`);
    return lines.join('\r\n') + '\r\n';
  }

  async start(server, settings = {}) {
    if (process.platform !== 'win32') throw msgErr('wgWinOnly');
    const exe = this.exePaths();
    if (!exe) throw msgErr('wgMissing');
    await this.stop({ quiet: true });
    // stop() bumps startSeq: a start that is still waiting for the handshake then gives up at once (user cancel)
    const seq = (this.startSeq = (this.startSeq || 0) + 1);
    const canceled = () => seq !== this.startSeq;

    this.currentServer = server;
    fs.writeFileSync(this.confPath, this.buildConf(server, settings), { mode: 0o600 });
    this.log(`Connecting to ${server.server}:${server.serverPort} with the official WireGuard engine...`);
    const res = await run(exe.wireguard, ['/installtunnelservice', this.confPath], 60000);
    if (res.code !== 0) {
      this.cleanupConf();
      this.currentServer = null;
      throw msgErr('wgInstallFailed', { msg: (res.err || res.out).trim().slice(0, 300) || 'code ' + res.code });
    }

    // wait for the first handshake: only then does traffic really flow
    const t0 = Date.now();
    let hs = 0;
    while (Date.now() - t0 < HANDSHAKE_TIMEOUT_MS) {
      await new Promise((r) => setTimeout(r, 1000));
      if (canceled()) {
        const e = new Error('canceled');
        e.canceled = true;
        throw e;
      }
      const st = await this.status();
      if (st && st.handshake > 0) {
        hs = st.handshake;
        break;
      }
    }
    if (!hs) {
      await this.stop({ quiet: true });
      throw msgErr('wgNoHandshake');
    }
    this.isRunning = true;
    this.lastBytes = null;
    this.log(`✅ Connected (handshake ${Math.round((Date.now() - t0) / 1000)}s). ${settings.bypassIran ? '' : 'WireGuard kill switch is on.'}`);
    if (this.onState) this.onState(true, tr('statusConnectedVia', { mode: 'WireGuard' }), {});
    this.timer = setInterval(() => this.poll().catch(() => {}), 2000);
    return server;
  }

  /** { handshake (unix s), rx, tx } of the peer, or null when the tunnel is not up. */
  async status() {
    const exe = this.exePaths();
    if (!exe) return null;
    const r = await run(exe.wg, ['show', TUNNEL, 'dump'], 5000);
    if (r.code !== 0) return null;
    const lines = r.out.trim().split(/\r?\n/);
    if (lines.length < 2) return { handshake: 0, rx: 0, tx: 0 };
    const f = lines[1].split('\t'); // public-key, psk, endpoint, allowed-ips, latest-handshake, rx, tx, keepalive
    return { handshake: parseInt(f[4], 10) || 0, rx: parseInt(f[5], 10) || 0, tx: parseInt(f[6], 10) || 0 };
  }

  async poll() {
    if (!this.isRunning) return;
    const st = await this.status();
    if (!st) {
      // service gone (removed outside the app, crash): report the drop
      this.log('⚠️ WireGuard tunnel stopped.');
      this.isRunning = false;
      clearInterval(this.timer);
      this.timer = null;
      if (this.onState) this.onState(false, tr('wgDropped'), { error: tr('wgDropped') });
      return;
    }
    const now = Date.now();
    const prev = this.lastBytes;
    this.lastBytes = { inB: st.rx, outB: st.tx, now };
    if (!prev || !this.onTraffic) return;
    const dt = Math.max(0.001, (now - prev.now) / 1000);
    const down = Math.max(0, (st.rx - prev.inB) / dt);
    const up = Math.max(0, (st.tx - prev.outB) / dt);
    const fmt = (b) => (b < 1024 ? b.toFixed(0) + ' B' : b < 1048576 ? (b / 1024).toFixed(1) + ' KB' : b < 1073741824 ? (b / 1048576).toFixed(1) + ' MB' : (b / 1073741824).toFixed(2) + ' GB');
    this.onTraffic({ deltaDown: Math.max(0, st.rx - prev.inB), deltaUp: Math.max(0, st.tx - prev.outB), apps: null, downSpeed: down, upSpeed: up, downSpeedStr: fmt(down) + '/s', upSpeedStr: fmt(up) + '/s', downTotalStr: fmt(st.rx), upTotalStr: fmt(st.tx) });
  }

  cleanupConf() {
    try {
      fs.unlinkSync(this.confPath); // holds the private key
    } catch (e) {}
  }

  async stop({ quiet = false } = {}) {
    this.startSeq = (this.startSeq || 0) + 1; // cancels a start() that is still waiting for the handshake
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const wasRunning = this.isRunning;
    this.isRunning = false;
    const exe = this.exePaths();
    if (exe && process.platform === 'win32') {
      const r = await run(exe.wireguard, ['/uninstalltunnelservice', TUNNEL], 30000);
      if (r.code === 0 && !quiet) this.log('Disconnected.');
    }
    this.cleanupConf();
    this.currentServer = null;
    if (wasRunning && this.onState) this.onState(false, tr('statusDisconnected'), {});
  }

  /** A tunnel left behind by a crash would keep blocking/redirecting traffic: remove it at startup. */
  async cleanupStale() {
    if (process.platform !== 'win32' || !this.exePaths()) return;
    const r = await run('sc.exe', ['query', SERVICE], 10000);
    if (r.code === 0 && /SERVICE_NAME/i.test(r.out)) {
      await run(this.exePaths().wireguard, ['/uninstalltunnelservice', TUNNEL], 30000);
    }
    this.cleanupConf();
  }
}

module.exports = { WireGuardManager, geoipRanges, complementCidrs, cidrToRange, LAN_V4, TUNNEL };
