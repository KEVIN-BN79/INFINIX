const { spawn, execFile } = require('child_process');
const { tr, err: msgErr } = require('./messages');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const pathHelper = require('./pathHelper');

const MAX_CONFIG_BYTES = 1024 * 1024;
const CONNECT_TIMEOUT_MS = 90 * 1000;

// Directives that run programs, load code, touch arbitrary files or fight our own control of the process.
// A .ovpn from the internet must never be able to execute anything (OpenVPN runs as root / Administrator).
const BLOCKED_DIRECTIVES = new Set([
  'up', 'down', 'route-up', 'route-pre-down', 'ipchange', 'client-connect', 'client-disconnect', 'learn-address',
  'tls-verify', 'auth-user-pass-verify', 'script-security', 'plugin', 'setenv-safe', 'tls-export-cert',
  'management', 'management-client-auth', 'management-hold', 'management-query-passwords', 'management-signal',
  'management-forget-disconnect', 'management-up-down', 'management-log-cache', 'management-client',
  'log', 'log-append', 'syslog', 'daemon', 'cd', 'chroot', 'writepid', 'status', 'config', 'askpass', 'tmp-dir',
  'dev-node', 'windows-driver', 'service', 'auth-user-pass', 'iproute', 'route-noexec', 'ifconfig-noexec', 'machine-readable-output',
  // load native code / crypto modules or hand keys to another process
  'pkcs11-providers', 'pkcs11-id', 'pkcs11-id-management', 'engine', 'providers', 'management-external-key',
  'management-external-cert', 'cryptoapicert', 'msg-channel', 'dns-updown', 'route-pre-down', 'plugin-dir'
]);

// Options removed in OpenVPN 2.6 (old configs still carry them): dropped instead of failing the whole connect.
const REMOVED_26 = new Set(['keysize', 'ncp-disable', 'tls-remote', 'max-routes', 'prng', 'no-replay', 'no-iv', 'opt-verify',
  'mtu-dynamic', 'client-cert-not-required', 'compat-names', 'no-name-remapping', 'dhcp-release', 'dhcp-renew', 'win-sys',
  'show-net-up', 'tun-ipv6', 'udp-mtu', 'allow-recursive-routing']);

// Directives that may appear inside <connection> blocks (OpenVPN's own whitelist).
const CONNECTION_DIRECTIVES = new Set(['remote', 'proto', 'port', 'local', 'lport', 'rport', 'bind', 'nobind', 'float',
  'connect-retry', 'connect-retry-max', 'connect-timeout', 'explicit-exit-notify', 'http-proxy', 'http-proxy-option',
  'socks-proxy', 'link-mtu', 'tun-mtu', 'tun-mtu-extra', 'mssfix', 'fragment', 'remote-random-hostname']);

// Directives whose argument is a file path; only allowed in inline <tag> form.
const FILE_DIRECTIVES = new Set(['ca', 'cert', 'key', 'tls-auth', 'tls-crypt', 'tls-crypt-v2', 'pkcs12', 'secret', 'crl-verify', 'dh', 'extra-certs', 'http-proxy-user-pass', 'capath', 'auth-gen-token-secret', 'peer-fingerprint']);
// Inline block names OpenVPN accepts; anything else is not passed through.
const INLINE_BLOCKS = new Set(['ca', 'cert', 'key', 'tls-auth', 'tls-crypt', 'tls-crypt-v2', 'pkcs12', 'secret', 'crl-verify', 'dh', 'extra-certs', 'http-proxy-user-pass', 'peer-fingerprint', 'connection']);
// Ciphers that need OpenSSL 3's legacy provider
const COMPAT_ERRORS = /md too weak|ca key too small|ee key too small|key too small|digest algorithm too weak|unsupported protocol|no protocols available|wrong version number|alert protocol version|unsafe legacy renegotiation|no shared cipher|sslv3 alert handshake failure|certificate signature failure|cipher final failed|AEAD Decrypt error|failed to negotiate cipher|no common cipher|Unsupported cipher|cipher .* not (supported|available)|bad decrypt/i;
const LEGACY_CIPHER = /^(bf|cast5?|des(?!-ede3)|idea|seed|rc2|rc4|desx)/i;

/**
 * Removes dangerous directives from an OpenVPN config. Returns { config, warnings, summary }.
 * Throws if the config is unusable.
 */
function sanitizeConfig(text, { drop = [] } = {}) {
  if (typeof text !== 'string' || !text.trim()) throw msgErr('ovpnEmpty');
  if (Buffer.byteLength(text) > MAX_CONFIG_BYTES) throw msgErr('ovpnFileTooLarge');
  if (/\0/.test(text)) throw msgErr('ovpnInvalid');

  const dropSet = new Set(drop.map((d) => String(d).toLowerCase()));
  const out = [];
  const warnings = [];
  const summary = { remote: '', port: 1194, proto: 'udp', needsAuth: false, cipher: '', dataCiphers: '', devType: 'tun', hasCompress: false };
  let inBlock = null;
  let inConnection = false;

  // one directive line → pushed line or null (dropped). Throws on external file references.
  const handleDirective = (raw, line, insideConnection) => {
    const tokens = line.split(/\s+/);
    const directive = tokens[0].replace(/^--/, '').toLowerCase();
    const args = tokens.slice(1);

    if (directive === 'auth-user-pass') summary.needsAuth = true;
    if (insideConnection && !CONNECTION_DIRECTIVES.has(directive)) {
      warnings.push(`removed (connection): ${directive}`);
      return null;
    }
    if (BLOCKED_DIRECTIVES.has(directive) || dropSet.has(directive)) {
      if (directive !== 'auth-user-pass') warnings.push(`removed: ${directive}`);
      return null;
    }
    if (REMOVED_26.has(directive)) {
      warnings.push(`removed (obsolete): ${directive}`);
      return null;
    }
    if (directive === 'ns-cert-type') {
      // removed in 2.6; same check as remote-cert-tls
      return (args[0] || '').toLowerCase() === 'server' ? 'remote-cert-tls server' : null;
    }
    if (FILE_DIRECTIVES.has(directive) && args.length > 0 && !(directive === 'tls-auth' && /^[01]$/.test(args[0])) && !(directive === 'peer-fingerprint' && /^[0-9a-f:]{64,}$/i.test(args[0]))) {
      throw msgErr('ovpnExternalFile', { file: args[0], directive });
    }
    if ((directive === 'http-proxy' || directive === 'socks-proxy') && args.length > 2) {
      // 3rd argument is a credentials FILE path (reads arbitrary files as root) → keep only the safe keywords
      const keep = directive === 'http-proxy' && /^(auto|auto-nct|none)$/i.test(args[2]);
      if (!keep) warnings.push(`removed ${directive} auth file`);
      return [directive, args[0], args[1], ...(keep ? args.slice(2, 4) : [])].join(' ');
    }
    if (directive === 'remote' && !summary.remote) {
      summary.remote = args[0] || '';
      if (args[1] && /^\d+$/.test(args[1])) summary.port = parseInt(args[1], 10);
      if (args[2]) summary.proto = args[2].toLowerCase();
    }
    if (directive === 'port' && /^\d+$/.test(args[0] || '') && !insideConnection) summary.port = parseInt(args[0], 10);
    if (directive === 'proto' && args[0]) summary.proto = args[0].toLowerCase();
    if (directive === 'cipher' && args[0]) summary.cipher = args[0];
    if ((directive === 'data-ciphers' || directive === 'ncp-ciphers') && args[0]) summary.dataCiphers = args[0];
    if (directive === 'dev' && args[0]) summary.devType = args[0].toLowerCase().startsWith('tap') ? 'tap' : 'tun';
    if (directive === 'dev-type' && args[0]) summary.devType = args[0].toLowerCase() === 'tap' ? 'tap' : summary.devType;
    if (directive === 'comp-lzo' || directive === 'compress') summary.hasCompress = true;
    return raw;
  };

  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (inBlock) {
      if (line.toLowerCase() === `</${inBlock}>`) {
        inBlock = null;
        out.push(raw);
        continue;
      }
      if (/^<\/?[a-z0-9-]+>$/i.test(line)) throw msgErr('ovpnNestedBlock');
      out.push(raw);
      continue;
    }
    if (inConnection) {
      if (line.toLowerCase() === '</connection>') {
        inConnection = false;
        out.push(raw);
        continue;
      }
      if (!line || line.startsWith('#') || line.startsWith(';')) continue;
      if (/^<[a-z0-9-]+>$/i.test(line)) throw msgErr('ovpnNestedBlock');
      const r = handleDirective(raw, line, true);
      if (r !== null) out.push(r);
      continue;
    }
    const open = line.match(/^<([a-z0-9-]+)>$/i);
    if (open) {
      const name = open[1].toLowerCase();
      if (!INLINE_BLOCKS.has(name)) throw msgErr('ovpnBlockUnsupported', { name });
      if (name === 'connection') {
        inConnection = true;
      } else {
        inBlock = name;
      }
      out.push(raw);
      continue;
    }
    if (!line || line.startsWith('#') || line.startsWith(';')) {
      out.push(raw);
      continue;
    }
    const r = handleDirective(raw, line, false);
    if (r !== null) out.push(r);
  }

  if (inBlock || inConnection) throw msgErr('ovpnBlockUnclosed', { name: inBlock || 'connection' });
  if (!summary.remote) throw msgErr('ovpnNoRemote');
  if (!/^[A-Za-z0-9.\-:\[\]_]{1,255}$/.test(summary.remote)) throw msgErr('ovpnBadRemote');
  summary.proto = summary.proto.startsWith('tcp') ? 'tcp' : 'udp';

  return { config: out.join('\n') + '\n', warnings, summary };
}

// ---------- password encryption (DPAPI on Windows, Keychain on macOS) ----------
function getSafeStorage() {
  try {
    const { safeStorage } = require('electron');
    return safeStorage && safeStorage.isEncryptionAvailable() ? safeStorage : null;
  } catch (e) {
    return null;
  }
}

function encryptSecret(plain) {
  const ss = getSafeStorage();
  if (!ss) throw msgErr('secureStorageNoSave');
  return ss.encryptString(plain).toString('base64');
}

function decryptSecret(enc) {
  if (!enc) return '';
  const ss = getSafeStorage();
  if (!ss) throw msgErr('secureStorageUnavailable');
  return ss.decryptString(Buffer.from(enc, 'base64'));
}

/** Renderer-safe view of a profile (never includes config text or the password). */
function publicProfile(p) {
  return { id: p.id, name: p.name, remote: p.remote, port: p.port, proto: p.proto, username: p.username || '', hasPassword: !!p.passwordEnc, needsAuth: !!p.needsAuth, createdAt: p.createdAt };
}

function cleanName(name, fallback) {
  const n = typeof name === 'string' ? name.replace(/[\x00-\x1f]/g, '').trim().slice(0, 80) : '';
  return n || fallback;
}

// management-protocol string quoting
function mq(s) {
  return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function run(file, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 60000, ...opts }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || '') + String(stderr || '') }));
  });
}

class OpenVPNManager {
  constructor() {
    this.coreDir = pathHelper.getCoreDir();
    this.exe = process.platform === 'win32' ? path.join(this.coreDir, 'openvpn', 'openvpn.exe') : path.join(this.coreDir, 'openvpn');
    this.runtimeDir = pathHelper.getRuntimeDir();
    this.isRunning = false;
    this.currentServer = null;
    this.proc = null;
    this.sock = null;
    this.stopping = false;
    this.logs = [];
    this.onLog = null;
    this.onState = null;
    this.onTraffic = null;
    this.lastBytes = null;
    this.gen = 0;
    this.connectOpts = { compat: false, noDco: false };
    this.earlyLines = [];
    this.mgmtAttached = false;
    this.pendingFail = null;
  }

  setCallbacks(onLog, onState, onTraffic) {
    this.onLog = onLog;
    this.onState = onState;
    this.onTraffic = onTraffic;
  }

  log(msg) {
    const line = `[${new Date().toTimeString().split(' ')[0]}] [OpenVPN] ${msg}`;
    this.logs.push(line);
    if (this.logs.length > 1000) this.logs.shift();
    if (this.onLog) this.onLog(line);
  }

  available() {
    return fs.existsSync(this.exe);
  }

  /** ovpn-dco driver .inf for this Windows build, or '' when this edition doesn't ship one (32-bit). */
  dcoInfPath() {
    const build = parseInt(os.release().split('.')[2] || '0', 10);
    const inf = path.join(this.coreDir, 'openvpn', 'drivers', 'ovpn-dco', build >= 22000 ? 'Win11' : 'Win10', 'ovpn-dco.inf');
    return fs.existsSync(inf) ? inf : '';
  }

  // ---------- Windows adapters (ovpn-dco + tap-windows6), installed once with Administrator rights ----------
  async ensureWindowsAdapters() {
    const dir = path.join(this.coreDir, 'openvpn');
    const tapctl = path.join(dir, 'tapctl.exe');
    const list = await run(tapctl, ['list']);
    const hasDco = /InfinixClient DCO/i.test(list.out);
    const hasTap = /InfinixClient TAP/i.test(list.out);
    const dcoInf = this.dcoInfPath();
    if (hasTap && (hasDco || !dcoInf)) return;

    const tapInf = path.join(dir, 'drivers', 'tap-windows6', 'OemVista.inf');
    const pnputil = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'pnputil.exe');

    // the 32-bit edition ships no ovpn-dco driver: tap-windows6 only
    if (!hasDco && dcoInf) {
      this.log('Installing ovpn-dco driver...');
      await run(pnputil, ['/add-driver', dcoInf, '/install']);
      const r = await run(tapctl, ['create', '--hwid', 'ovpn-dco', '--name', 'InfinixClient DCO']);
      if (!r.ok) this.log('ovpn-dco adapter: ' + r.out.trim());
    }
    if (!hasTap) {
      this.log('Installing tap-windows6 driver...');
      await run(pnputil, ['/add-driver', tapInf, '/install']);
      const r = await run(tapctl, ['create', '--hwid', 'root\\tap0901', '--name', 'InfinixClient TAP']);
      if (!r.ok) this.log('tap adapter: ' + r.out.trim());
    }
  }

  /** OpenSSL 3 "legacy" provider shipped next to openvpn.exe (needed for BF-CBC / CAST / DES servers). */
  legacyModulesDir() {
    const dir = process.platform === 'win32' ? path.join(this.coreDir, 'openvpn', 'ssl', 'modules') : '';
    return dir && fs.existsSync(path.join(dir, 'legacy.dll')) ? dir : '';
  }

  /**
   * Options that make OpenVPN 2.6 talk to every server generation (2.3 … 2.6). The first attempt stays modern
   * (AEAD + DCO); "compat" is only used after the server failed with a TLS / cipher error.
   */
  compatArgs(summary, { compat = false, dropArgs = [] } = {}) {
    const args = [];
    const legacyDir = this.legacyModulesDir();
    const modern = ['AES-256-GCM', 'AES-128-GCM', 'CHACHA20-POLY1305'];
    const cbc = ['AES-256-CBC', 'AES-192-CBC', 'AES-128-CBC'];
    const fromCfg = String(summary.dataCiphers || '').split(':').map((c) => c.trim()).filter(Boolean);
    const cfgCipher = String(summary.cipher || '').trim();
    let list = [...fromCfg, ...modern];
    if (cfgCipher && cfgCipher.toLowerCase() !== 'none') list.push(cfgCipher);
    if (compat) list.push(...cbc, ...(legacyDir ? ['BF-CBC'] : []));
    if (!legacyDir || !compat) list = list.filter((c) => !LEGACY_CIPHER.test(c) || (legacyDir && c === cfgCipher));
    const seen = new Set();
    list = list.filter((c) => !seen.has(c.toUpperCase()) && seen.add(c.toUpperCase()));
    args.push('--data-ciphers', list.join(':'));

    // Peers without cipher negotiation (2.3 / 2.4 without NCP) use the config's cipher, or BF-CBC (old default)
    let fallback = cfgCipher && cfgCipher.toLowerCase() !== 'none' ? cfgCipher : (compat && legacyDir ? 'BF-CBC' : '');
    if (fallback && LEGACY_CIPHER.test(fallback) && !legacyDir) fallback = '';
    if (fallback) args.push('--data-ciphers-fallback', fallback);
    if (legacyDir && ((fallback && LEGACY_CIPHER.test(fallback)) || list.some((c) => LEGACY_CIPHER.test(c)))) {
      args.push('--providers', 'legacy', 'default');
    }
    if (compat) {
      // old servers: SHA1 / 1024-bit certs, TLS 1.0, old cipher suites
      args.push('--tls-cert-profile', 'insecure', '--tls-cipher', 'DEFAULT:@SECLEVEL=0', '--tls-version-min', '1.0');
    }
    // an option the bundled OpenVPN rejected on the command line is left out on the next attempt
    const out = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i].startsWith('--') && dropArgs.includes(args[i].slice(2))) {
        while (i + 1 < args.length && !args[i + 1].startsWith('--')) i++;
        continue;
      }
      out.push(args[i]);
    }
    return out;
  }

  async start(profile, opts = {}) {
    const { killSwitch = false, noDco = false, compat = false, drop = [], dropArgs = [], attempt = 0 } = opts;
    await this.stop({ internal: attempt > 0 });
    const gen = this.gen;
    if (!this.available()) throw msgErr('ovpnBinaryMissing', { path: this.exe });
    if (!profile || !profile.config) throw msgErr('ovpnNotSelected');
    if (profile.needsAuth && !profile.username) throw msgErr('ovpnNeedsCreds');

    const password = profile.needsAuth ? decryptSecret(profile.passwordEnc) : '';
    this.stopping = false;
    this.lastBytes = null;
    this.connectOpts = { compat, noDco };
    this.earlyLines = [];
    this.currentServer = { id: profile.id, tag: profile.name, protocol: 'openvpn', server: profile.remote, serverPort: profile.port };

    // Re-sanitize at launch time in case store.json was edited by hand.
    const { config, summary } = sanitizeConfig(profile.config, { drop });
    const cfgPath = path.join(this.runtimeDir, 'openvpn_active.ovpn');
    const pwPath = path.join(this.runtimeDir, 'openvpn_mgmt.pw');
    const mgmtPassword = crypto.randomBytes(24).toString('hex');
    fs.writeFileSync(cfgPath, config, { mode: 0o600 });
    fs.writeFileSync(pwPath, mgmtPassword + '\n', { mode: 0o600 });
    const port = await freePort();
    // Session record (0600) so a restarted app can re-attach to a still-running OpenVPN and stop it later
    fs.writeFileSync(this.sessionPath(), JSON.stringify({ port, mgmtPassword, server: this.currentServer, startedAt: Date.now() }), { mode: 0o600 });

    // Our options come AFTER --config so they override anything left in the file.
    const common = ['--management', '127.0.0.1', String(port), null /* pw file */, '--management-hold', '--management-query-passwords', '--auth-nocache', '--auth-retry', 'none', '--verb', '3'];
    if (profile.needsAuth) common.push('--auth-user-pass');
    if (killSwitch) common.push('--persist-tun'); // keep tunnel + routes during reconnects so traffic is held, not leaked
    // Many servers still push comp-lzo/compress. 'asym' accepts compressed packets from the server but never compresses
    // what we send (avoids the VORACLE attack) — without it OpenVPN 2.6 refuses such pushes and the tunnel never comes up.
    common.push('--allow-compression', 'asym');
    common.push(...this.compatArgs(summary, { compat, dropArgs }));
    // DCO handles AEAD + tun only: TAP configs, compat (CBC) and DCO failures use tap-windows6
    const useTap = noDco || compat || summary.devType === 'tap' || (process.platform === 'win32' && !this.dcoInfPath());
    if (process.platform === 'win32' && useTap) common.push('--disable-dco');

    this.log(`Connecting to ${profile.remote}:${profile.port}/${profile.proto}${compat ? ' (compatibility mode)' : ''} ...`);

    if (process.platform === 'win32') {
      await this.ensureWindowsAdapters();
      const args = ['--config', cfgPath, ...common.map((a) => (a === null ? pwPath : a)), '--script-security', '1'];
      const env = { ...process.env };
      const legacyDir = this.legacyModulesDir();
      if (legacyDir) env.OPENSSL_MODULES = legacyDir;
      this.proc = spawn(this.exe, args, { cwd: path.dirname(this.exe), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const proc = this.proc;
      // Until the management interface is attached, stdout is the only place option errors show up.
      // After that the same lines arrive via management 'log on', so stdout is drained silently.
      proc.stdout.on('data', (d) => {
        if (this.mgmtAttached) return;
        d.toString().split('\n').forEach((l) => {
          const t = l.trim();
          if (!t) return;
          this.earlyLines.push(t);
          if (this.earlyLines.length > 200) this.earlyLines.shift();
          this.log(t);
        });
      });
      proc.stderr.on('data', (d) => d.toString().split('\n').forEach((l) => {
        const t = l.trim();
        if (!t) return;
        this.earlyLines.push(t);
        this.log('[ERR] ' + t);
      }));
      proc.on('error', (e) => {
        if (this.proc === proc && this.pendingFail) this.pendingFail(null, e.message);
      });
      proc.on('exit', (code) => {
        if (this.proc !== proc) return;
        if (this.pendingFail) this.pendingFail(code);
        this.handleGone(`openvpn exited (${code})`);
      });
    } else if (process.platform === 'darwin') {
      await this.launchMacPrivileged(cfgPath, pwPath, common);
    } else {
      throw new Error('OpenVPN on this platform is not supported yet.');
    }

    try {
      await this.attachManagement(port, mgmtPassword, profile.username || '', password);
    } catch (err) {
      // automatic recovery, unless the user stopped / restarted meanwhile
      if (this.gen === gen && attempt < 6) {
        const next = { killSwitch, noDco, compat, drop, dropArgs, attempt: attempt + 1 };
        if (err.dropOption && !drop.includes(err.dropOption)) {
          this.log(`Option "${err.dropOption}" is not supported by this OpenVPN version; retrying without it...`);
          return this.start(profile, { ...next, drop: [...drop, err.dropOption] });
        }
        if (err.dropArg && !dropArgs.includes(err.dropArg)) {
          return this.start(profile, { ...next, dropArgs: [...dropArgs, err.dropArg] });
        }
        if (err.compatNeeded && !compat) {
          this.log('Old server (TLS / cipher); retrying in compatibility mode...');
          return this.start(profile, { ...next, compat: true });
        }
        if (err.dcoIncompatible && process.platform === 'win32' && !noDco) {
          this.log('Server options are not supported by the DCO driver; retrying with the TAP driver...');
          return this.start(profile, { ...next, noDco: true });
        }
      }
      throw err;
    }
  }

  /** Turns the output of an OpenVPN that exited during startup into an actionable error. */
  classifyEarlyExit(code, spawnError) {
    const text = (this.earlyLines || []).join('\n');
    const unk = /Unrecognized option or missing or extra parameter\(s\) in (.+?):\d+: ([A-Za-z0-9-]+)/i.exec(text);
    if (unk) {
      const err = new Error('OpenVPN: ' + unk[0]);
      if (/CMD-LINE/i.test(unk[1])) err.dropArg = unk[2].toLowerCase();
      else err.dropOption = unk[2].toLowerCase();
      return err;
    }
    const optErr = /Options error: (.+)/i.exec(text);
    if (optErr) {
      const err = new Error('OpenVPN: ' + optErr[1].slice(0, 300));
      if (/cipher|provider|tls-cert-profile|tls-version/i.test(optErr[1])) err.compatNeeded = !this.connectOpts.compat;
      if (/dco/i.test(optErr[1])) err.dcoIncompatible = true;
      return err;
    }
    if (spawnError) return msgErr('ovpnStartFailed', { msg: spawnError });
    const last = (this.earlyLines || []).slice(-3).join(' | ');
    return msgErr('ovpnExited', { code, detail: last ? ': ' + last.slice(0, 300) : '' });
  }

  /**
   * macOS: OpenVPN needs root. We ask once per connect with the system admin prompt.
   * To avoid a swap-the-config race (user-writable dir → root), the privileged shell copies the files into a
   * root-only directory and checks the config's SHA-256 before starting OpenVPN.
   */
  async launchMacPrivileged(cfgPath, pwPath, common) {
    const sha = crypto.createHash('sha256').update(fs.readFileSync(cfgPath)).digest('hex');
    const dnsScript = path.join(this.coreDir, 'openvpn-dns.sh');
    const sq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
    const rootDir = '/var/run/infinixvpn';
    const args = ['--config', `${rootDir}/c.ovpn`, ...common.map((a) => (a === null ? `${rootDir}/m.pw` : a)), '--daemon', 'infinixvpn-openvpn'];
    if (fs.existsSync(dnsScript)) {
      // our own trusted script (inside the app bundle) applies pushed DNS servers, so DNS does not leak to the ISP
      args.push('--script-security', '2', '--up', `"${dnsScript}" up`, '--down', `"${dnsScript}" down`, '--up-restart');
    } else {
      args.push('--script-security', '1');
    }
    const shell = [
      'set -e',
      'umask 077',
      `mkdir -p ${rootDir}`,
      `chown root ${rootDir}`,
      `chmod 700 ${rootDir}`,
      `cp ${sq(cfgPath)} ${rootDir}/c.ovpn`,
      `cp ${sq(pwPath)} ${rootDir}/m.pw`,
      `[ "$(/usr/bin/shasum -a 256 ${rootDir}/c.ovpn | cut -d' ' -f1)" = "${sha}" ]`,
      // only wait when a stale OpenVPN actually had to be stopped (was an unconditional 1s delay)
      `if /usr/bin/pgrep -f ${sq(this.orphanPattern())} >/dev/null; then /usr/bin/pkill -TERM -f ${sq(this.orphanPattern())}; sleep 1; fi`,
      [sq(this.exe), ...args.map(sq)].join(' ')
    ].join('; ');
    const appleScript = `do shell script "${shell.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}" with administrator privileges with prompt "INFINIX Client needs administrator access to start OpenVPN."`;
    const r = await run('/usr/bin/osascript', ['-e', appleScript], { timeout: 120000 });
    if (!r.ok) {
      throw /-128|User canceled/i.test(r.out) ? msgErr('ovpnAdminDenied') : msgErr('ovpnStartFailed', { msg: r.out.trim().slice(0, 300) });
    }
  }

  attachManagement(port, mgmtPassword, username, password) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.pendingFail = null;
        if (err) {
          this.stop({ internal: true }).finally(() => reject(err));
        } else {
          resolve(true);
        }
      };
      const timer = setTimeout(() => finish(msgErr('ovpnConnectTimeout')), CONNECT_TIMEOUT_MS);
      this.mgmtAttached = false;
      // OpenVPN died before the tunnel came up (bad option, missing driver, …): fail now instead of polling for 15 s
      this.pendingFail = (code, spawnError) => finish(this.classifyEarlyExit(code, spawnError));

      const tryConnect = (attempt) => {
        const sock = net.connect(port, '127.0.0.1');
        let buf = '';
        sock.setEncoding('utf8');
        sock.on('error', () => {
          sock.destroy();
          if (settled || this.stopping) return;
          if (attempt > 150) return finish(msgErr('ovpnNoMgmt'));
          setTimeout(() => tryConnect(attempt + 1), 100); // OpenVPN waits (management-hold) until we attach: poll fast
        });
        sock.on('connect', () => {
          this.sock = sock;
        });
        sock.on('close', () => {
          if (this.sock === sock) {
            this.sock = null;
            if (!settled) finish(msgErr('ovpnClosedUnexpected'));
            else this.handleGone('management connection closed');
          }
        });
        sock.on('data', (chunk) => {
          buf += chunk;
          let idx;
          while ((idx = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, idx).replace(/\r$/, '');
            buf = buf.slice(idx + 1);
            this.handleMgmtLine(sock, line, { mgmtPassword, username, password, finish });
          }
          if (/^ENTER PASSWORD:/.test(buf)) {
            buf = '';
            sock.write(mgmtPassword + '\n');
          }
        });
      };
      tryConnect(0);
    });
  }

  handleMgmtLine(sock, line, ctx) {
    if (line.startsWith('SUCCESS: password is correct')) {
      this.mgmtAttached = true;
      sock.write('state on\nstate\nlog on\nbytecount 1\nhold release\n');
      return;
    }
    if (line.startsWith('>LOG:')) {
      const parts = line.slice(5).split(',');
      const msg = parts.slice(2).join(',');
      this.log(msg);
      // DCO (Windows data-channel offload) can't do compression / some legacy pushed options → retry without DCO
      if (process.platform === 'win32' && !this.isRunning && /(not supported|unsupported|incompatible).*dco|dco.*(not supported|unsupported|incompatible|disabled)|failed to apply push options|options error.*(compress|comp-lzo)/i.test(msg)) {
        const err = new Error('DCO incompatible: ' + msg);
        err.dcoIncompatible = true;
        ctx.finish(err);
        return;
      }
      // Old servers: weak certificates / TLS 1.0 / BF-CBC → one retry in compatibility mode
      if (!this.isRunning && this.connectOpts && !this.connectOpts.compat && COMPAT_ERRORS.test(msg)) {
        const err = new Error('OpenVPN: ' + msg);
        err.compatNeeded = true;
        ctx.finish(err);
        return;
      }
      if (!this.isRunning && /AUTH_FAILED/.test(msg)) {
        ctx.finish(msgErr('ovpnAuthFailed'));
      }
      return;
    }
    if (line.startsWith(">PASSWORD:Need 'Auth'")) {
      sock.write(`username "Auth" ${mq(ctx.username)}\npassword "Auth" ${mq(ctx.password)}\n`);
      return;
    }
    if (line.startsWith('>PASSWORD:Verification Failed')) {
      return ctx.finish(msgErr('ovpnAuthFailed'));
    }
    if (line.startsWith(">PASSWORD:Need 'Private Key'")) {
      return ctx.finish(msgErr('ovpnKeyEncrypted'));
    }
    if (line.startsWith('>FATAL:')) {
      this.log(line);
      return ctx.finish(new Error('OpenVPN: ' + line.slice(7)));
    }
    if (line.startsWith('>BYTECOUNT:')) {
      const [inB, outB] = line.slice(11).split(',').map((n) => parseInt(n, 10) || 0);
      this.emitTraffic(inB, outB);
      return;
    }
    // reply to the one-shot `state` command has no '>' prefix: "<time>,<STATE>,<detail>,..."
    const plainState = /^\d+,([A-Z_]+),/.exec(line);
    if (line.startsWith('>STATE:') || plainState) {
      const [, state, detail] = (plainState ? line : line.slice(7)).split(',');
      this.log(`state: ${state}${detail ? ' (' + detail + ')' : ''}`);
      if (state === 'CONNECTED') {
        const wasRunning = this.isRunning;
        this.isRunning = true;
        ctx.finish(null);
        if (this.onState) this.onState(true, tr('statusConnectedVia', { mode: 'OpenVPN' }), {});
        if (wasRunning) this.log('reconnected');
      } else if (state === 'RECONNECTING' && this.isRunning) {
        if (this.onState) this.onState(false, tr('statusReconnecting'), { reconnecting: true });
      } else if (state === 'EXITING') {
        this.handleGone('exiting');
      }
    }
  }

  emitTraffic(inB, outB) {
    const now = Date.now();
    const prev = this.lastBytes;
    this.lastBytes = { inB, outB, now };
    if (!prev || !this.onTraffic) return;
    const dt = Math.max(0.001, (now - prev.now) / 1000);
    const down = Math.max(0, (inB - prev.inB) / dt);
    const up = Math.max(0, (outB - prev.outB) / dt);
    const fmt = (b) => (b < 1024 ? b.toFixed(0) + ' B' : b < 1048576 ? (b / 1024).toFixed(1) + ' KB' : b < 1073741824 ? (b / 1048576).toFixed(1) + ' MB' : (b / 1073741824).toFixed(2) + ' GB');
    this.onTraffic({ deltaDown: Math.max(0, inB - prev.inB), deltaUp: Math.max(0, outB - prev.outB), apps: null, downSpeed: down, upSpeed: up, downSpeedStr: fmt(down) + '/s', upSpeedStr: fmt(up) + '/s', downTotalStr: fmt(inB), upTotalStr: fmt(outB) });
  }

  handleGone(reason) {
    if (this.stopping) return;
    const was = this.isRunning;
    this.isRunning = false;
    this.proc = null;
    this.currentServer = null;
    this.cleanupFiles();
    this.log('stopped: ' + reason);
    if (was && this.onState) this.onState(false, tr('ovpnDropped'), { error: tr('ovpnDropped') });
  }

  sessionPath() {
    return path.join(this.runtimeDir, 'openvpn_session.json');
  }

  /** Re-attach to an OpenVPN left running by a previous app instance (crash / forced quit). Returns true if adopted. */
  async adoptExisting() {
    let session;
    try {
      session = JSON.parse(fs.readFileSync(this.sessionPath(), 'utf-8'));
    } catch (e) {
      return false;
    }
    const alive = await new Promise((resolve) => {
      const probe = net.connect(session.port, '127.0.0.1');
      probe.setTimeout(1500);
      probe.on('connect', () => (probe.destroy(), resolve(true)));
      probe.on('error', () => resolve(false));
      probe.on('timeout', () => (probe.destroy(), resolve(false)));
    });
    if (!alive) {
      this.cleanupFiles();
      return false;
    }
    this.stopping = false;
    this.currentServer = session.server;
    this.log('Found a running OpenVPN session from a previous run; re-attaching...');
    try {
      await this.attachManagement(session.port, session.mgmtPassword, '', '');
      return true;
    } catch (e) {
      this.log('Could not re-attach: ' + e.message);
      return false;
    }
  }

  /** macOS: OpenVPN processes of this app that we have no control connection to (they run as root). */
  orphanPattern() {
    return '^' + this.exe.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' ';
  }

  async macOrphans() {
    if (process.platform !== 'darwin') return false;
    const r = await run('/usr/bin/pgrep', ['-f', this.orphanPattern()]);
    return r.ok && r.out.trim().length > 0;
  }

  /** macOS: stop an orphaned root OpenVPN (asks for the admin password). */
  async stopMacOrphans() {
    if (!(await this.macOrphans())) return true;
    const sq = (x) => "'" + String(x).replace(/'/g, "'\\''") + "'";
    const script = `do shell script "/usr/bin/pkill -TERM -f ${sq(this.orphanPattern()).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}; rm -rf /var/run/infinixvpn" with administrator privileges with prompt "INFINIX Client needs administrator access to stop OpenVPN."`;
    const r = await run('/usr/bin/osascript', ['-e', script], { timeout: 120000 });
    this.cleanupFiles();
    return r.ok;
  }

  cleanupFiles() {
    for (const f of ['openvpn_active.ovpn', 'openvpn_mgmt.pw', 'openvpn_session.json']) {
      try {
        fs.unlinkSync(path.join(this.runtimeDir, f));
      } catch (e) {}
    }
  }

  async stop({ internal = false } = {}) {
    if (!internal) this.gen = (this.gen || 0) + 1; // cancels pending automatic retries
    const wasRunning = this.isRunning;
    this.stopping = true;
    const sock = this.sock;
    const proc = this.proc;
    if (sock) {
      await new Promise((resolve) => {
        const t = setTimeout(resolve, 4000);
        sock.once('close', () => {
          clearTimeout(t);
          resolve();
        });
        try {
          sock.write('signal SIGTERM\n');
        } catch (e) {
          clearTimeout(t);
          resolve();
        }
      });
      sock.destroy();
    }
    if (proc && proc.exitCode === null) {
      try {
        proc.kill();
      } catch (e) {}
    }
    this.sock = null;
    this.proc = null;
    this.isRunning = false;
    this.currentServer = null;
    this.cleanupFiles();
    if (wasRunning && this.onState) this.onState(false, tr('statusDisconnected'), {});
  }
}

module.exports = {
  OpenVPNManager,
  sanitizeConfig,
  encryptSecret,
  decryptSecret,
  publicProfile,
  cleanName
};
