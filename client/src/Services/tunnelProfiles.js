/**
 * SSH Direct + WireGuard profiles: parsing (share links, QR text, .conf files), secret storage and the
 * "server" objects handed to CoreManager (sing-box). Secrets (SSH password, WireGuard private / pre-shared key)
 * are encrypted at rest with the OS key where available and never sent to the renderer.
 */
const crypto = require('crypto');
const { tr, err: msgErr } = require('./messages');
const net = require('net');

const MAX_TEXT = 256 * 1024;
const HOST_RE = /^[A-Za-z0-9.\-_:\[\]]{1,255}$/;
const WG_KEY_RE = /^[A-Za-z0-9+/]{42,43}=?$/;

// ---------- secrets ----------
function getSafeStorage() {
  try {
    const { safeStorage } = require('electron');
    return safeStorage && safeStorage.isEncryptionAvailable() ? safeStorage : null;
  } catch (e) {
    return null;
  }
}

function sealSecret(plain) {
  if (!plain) return '';
  const ss = process.platform === 'win32' ? getSafeStorage() : null;
  // macOS / Linux: store.json itself is 0600 plaintext (same policy as the rest of the store)
  return ss ? 'e:' + ss.encryptString(String(plain)).toString('base64') : 'p:' + Buffer.from(String(plain), 'utf-8').toString('base64');
}

function openSecret(sealed) {
  if (!sealed) return '';
  const s = String(sealed);
  if (s.startsWith('p:')) return Buffer.from(s.slice(2), 'base64').toString('utf-8');
  if (s.startsWith('e:')) {
    const ss = getSafeStorage();
    if (!ss) throw msgErr('secureStorageUnavailable');
    return ss.decryptString(Buffer.from(s.slice(2), 'base64'));
  }
  return '';
}

// ---------- helpers ----------
function newId(prefix) {
  return prefix + crypto.randomBytes(6).toString('hex');
}

function cleanName(name, fallback) {
  const n = typeof name === 'string' ? name.replace(/[\x00-\x1f]/g, '').trim().slice(0, 80) : '';
  return n || fallback;
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch (e) {
    return s;
  }
}

function toPort(v, def) {
  const p = parseInt(String(v == null ? '' : v).trim(), 10);
  return Number.isInteger(p) && p >= 1 && p <= 65535 ? p : def;
}

/** "host:port" / "[v6]:port" */
function splitHostPort(hp, defPort) {
  let s = String(hp || '').trim();
  let host = s;
  let port = defPort;
  if (s.startsWith('[')) {
    const end = s.indexOf(']');
    host = s.substring(1, end > 0 ? end : s.length);
    const rest = end > 0 ? s.substring(end + 1) : '';
    if (rest.startsWith(':')) port = toPort(rest.substring(1), defPort);
  } else {
    const i = s.lastIndexOf(':');
    if (i > 0 && s.indexOf(':') === i) {
      host = s.substring(0, i);
      port = toPort(s.substring(i + 1), defPort);
    }
  }
  return { host: host.trim(), port };
}

function validHost(h) {
  return typeof h === 'string' && HOST_RE.test(h);
}

// ---------- SSH ----------
/**
 * Accepts the field values from the manual form (or a parsed link) and returns a validated SSH profile
 * (without id / secret handling). Throws a user-facing Persian message on bad input.
 */
function validateSsh(input) {
  const host = String(input.host || '').trim();
  if (!validHost(host)) throw msgErr('sshHostInvalid');
  const port = toPort(input.port, 0);
  if (!port) throw msgErr('sshPortInvalid');
  let udpgwPort = 0;
  if (input.udpgwPort !== undefined && input.udpgwPort !== null && String(input.udpgwPort).trim() !== '') {
    udpgwPort = toPort(input.udpgwPort, 0);
    if (!udpgwPort) throw msgErr('udpgwPortInvalid');
  }
  const username = String(input.username || '').trim();
  if (!username || username.length > 128 || /[\x00-\x1f\s]/.test(username)) throw msgErr('sshUserInvalid');
  return { host, port, udpgwPort, username };
}

/**
 * SSH share formats:
 *   ssh://user:pass@host:port?udpgw=7300#name
 *   host:port@user:pass            (HTTP Custom / Injector style)
 *   host:port:user:pass
 */
function parseSshText(text) {
  const raw = String(text || '').trim();
  if (!raw || raw.length > 4096) return null;
  if (/^ssh:\/\//i.test(raw)) {
    let rest = raw.slice(6);
    let name = '';
    const hash = rest.indexOf('#');
    if (hash >= 0) {
      name = safeDecode(rest.slice(hash + 1));
      rest = rest.slice(0, hash);
    }
    let query = '';
    const q = rest.indexOf('?');
    if (q >= 0) {
      query = rest.slice(q + 1);
      rest = rest.slice(0, q);
    }
    rest = rest.replace(/\/+$/, '');
    const at = rest.lastIndexOf('@');
    if (at < 0) return null;
    const cred = rest.slice(0, at);
    const c = cred.indexOf(':');
    const username = safeDecode(c >= 0 ? cred.slice(0, c) : cred);
    const password = c >= 0 ? safeDecode(cred.slice(c + 1)) : '';
    const { host, port } = splitHostPort(rest.slice(at + 1), 22);
    const params = new URLSearchParams(query);
    const udpgw = params.get('udpgw') || params.get('udpgw_port') || params.get('udpgwPort') || params.get('badvpn') || '';
    return { name, host, port, username, password, udpgwPort: udpgw };
  }
  // host:port@user:pass
  let m = /^([^\s@]+?):(\d{1,5})@([^\s:]+):(.+)$/.exec(raw);
  if (m) return { name: '', host: m[1].replace(/^\[|\]$/g, ''), port: m[2], username: m[3], password: m[4], udpgwPort: '' };
  // host:port:user:pass
  m = /^([A-Za-z0-9.\-_]+):(\d{1,5}):([^\s:]+):(.+)$/.exec(raw);
  if (m) return { name: '', host: m[1], port: m[2], username: m[3], password: m[4], udpgwPort: '' };
  return null;
}

function publicSsh(p) {
  return { id: p.id, kind: 'ssh', name: p.name, host: p.host, port: p.port, udpgwPort: p.udpgwPort || 0, username: p.username, hasPassword: !!p.passwordEnc, createdAt: p.createdAt };
}

function sshServer(p) {
  return {
    id: p.id,
    tag: p.name,
    protocol: 'ssh',
    server: p.host,
    serverPort: p.port,
    sshUser: p.username,
    sshPassword: openSecret(p.passwordEnc),
    sshHostKey: p.hostKey || '',
    udpgwPort: p.udpgwPort || 0
  };
}

// ---------- WireGuard ----------
function normAddress(a) {
  const s = String(a || '').trim();
  if (!s) return '';
  if (s.includes('/')) return s;
  return net.isIPv6(s) ? `${s}/128` : `${s}/32`;
}

function parseReserved(v) {
  if (!v) return undefined;
  const parts = String(v).split(/[,\s]+/).filter(Boolean).map((x) => parseInt(x, 10));
  if (parts.length === 3 && parts.every((x) => Number.isInteger(x) && x >= 0 && x <= 255)) return parts;
  return undefined;
}

/** WireGuard .conf ([Interface] / [Peer]) → profile fields. Only the first peer is used. */
function parseWgConf(text) {
  const t = String(text || '');
  if (!/\[Interface\]/i.test(t) || !/PrivateKey\s*=/i.test(t)) return null;
  const iface = {};
  const peers = [];
  let section = '';
  for (const rawLine of t.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.replace(/[#;].*$/, '').trim();
    if (!line) continue;
    const sec = /^\[(\w+)\]$/.exec(line);
    if (sec) {
      section = sec[1].toLowerCase();
      if (section === 'peer') peers.push({});
      continue;
    }
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim().toLowerCase();
    const val = line.slice(eq + 1).trim();
    if (section === 'interface') iface[key] = val;
    else if (section === 'peer' && peers.length) peers[peers.length - 1][key] = val;
  }
  const peer = peers[0] || {};
  if (!peer.endpoint) return null;
  const { host, port } = splitHostPort(peer.endpoint, 51820);
  return {
    name: '',
    privateKey: iface.privatekey || '',
    addresses: String(iface.address || '').split(',').map(normAddress).filter(Boolean),
    mtu: parseInt(iface.mtu, 10) || 0,
    dns: String(iface.dns || '').split(',').map((x) => x.trim()).filter((x) => net.isIP(x)),
    host,
    port,
    publicKey: peer.publickey || '',
    preSharedKey: peer.presharedkey || '',
    keepalive: parseInt(peer.persistentkeepalive, 10) || 0,
    reserved: parseReserved(peer.reserved || iface.reserved)
  };
}

/** wireguard://PRIVATEKEY@host:port?publickey=..&address=..&mtu=..&reserved=1,2,3&presharedkey=..#name */
function parseWgUri(text) {
  const raw = String(text || '').trim();
  const m = /^(wireguard|wg):\/\//i.exec(raw);
  if (!m) return null;
  let rest = raw.slice(m[0].length);
  let name = '';
  const hash = rest.indexOf('#');
  if (hash >= 0) {
    name = safeDecode(rest.slice(hash + 1));
    rest = rest.slice(0, hash);
  }
  let query = '';
  const q = rest.indexOf('?');
  if (q >= 0) {
    query = rest.slice(q + 1);
    rest = rest.slice(0, q);
  }
  rest = rest.replace(/\/+$/, '');
  const at = rest.lastIndexOf('@');
  if (at < 0) return null;
  // base64 keys often arrive with a raw "+", which URLSearchParams would turn into a space
  const params = new URLSearchParams(query.replace(/\+/g, '%2B'));
  const { host, port } = splitHostPort(rest.slice(at + 1), 51820);
  return {
    name,
    privateKey: safeDecode(rest.slice(0, at)),
    addresses: String(params.get('address') || params.get('ip') || '').split(',').map(normAddress).filter(Boolean),
    mtu: parseInt(params.get('mtu'), 10) || 0,
    host,
    port,
    publicKey: params.get('publickey') || params.get('publicKey') || params.get('peer_public_key') || '',
    preSharedKey: params.get('presharedkey') || params.get('preSharedKey') || params.get('psk') || '',
    keepalive: parseInt(params.get('keepalive'), 10) || 0,
    reserved: parseReserved(params.get('reserved'))
  };
}

function validateWg(w) {
  if (!w) throw msgErr('wgInvalid');
  if (!WG_KEY_RE.test(w.privateKey)) throw msgErr('wgPrivateKeyInvalid');
  if (!WG_KEY_RE.test(w.publicKey)) throw msgErr('wgPublicKeyInvalid');
  if (w.preSharedKey && !WG_KEY_RE.test(w.preSharedKey)) throw msgErr('wgPskInvalid');
  if (!validHost(w.host)) throw msgErr('wgEndpointInvalid');
  if (!w.addresses.length) throw msgErr('wgNoAddress');
  if (w.mtu && (w.mtu < 576 || w.mtu > 9000)) w.mtu = 0;
  return w;
}

function publicWg(p) {
  return { id: p.id, kind: 'wireguard', name: p.name, host: p.host, port: p.port, addresses: p.addresses, mtu: p.mtu || 0, hasPsk: !!p.preSharedKeyEnc, createdAt: p.createdAt };
}

function wgServer(p) {
  return {
    id: p.id,
    tag: p.name,
    protocol: 'wireguard',
    server: p.host,
    serverPort: p.port,
    wgPrivateKey: openSecret(p.privateKeyEnc),
    wgPublicKey: p.publicKey,
    wgPreSharedKey: openSecret(p.preSharedKeyEnc),
    wgAddresses: p.addresses,
    wgMtu: p.mtu || 0,
    wgKeepalive: p.keepalive || 0,
    wgReserved: p.reserved,
    wgDns: Array.isArray(p.dns) ? p.dns : []
  };
}

function makeWgProfile(w, name) {
  return {
    id: newId('wg-'),
    name: cleanName(name || w.name, `WireGuard ${w.host}`),
    host: w.host,
    port: w.port,
    addresses: w.addresses.slice(0, 8),
    mtu: w.mtu || 0,
    publicKey: w.publicKey,
    keepalive: w.keepalive || 0,
    reserved: w.reserved,
    dns: (w.dns || []).slice(0, 4),
    privateKeyEnc: sealSecret(w.privateKey),
    preSharedKeyEnc: sealSecret(w.preSharedKey),
    createdAt: Date.now()
  };
}

function makeSshProfile(input, existing) {
  const v = validateSsh(input);
  const serverChanged = !!existing && (existing.host !== v.host || existing.port !== v.port);
  // Never send the old server's password to a new server: a changed host/port needs the password again
  if (serverChanged && !(typeof input.password === 'string' && input.password)) throw msgErr('sshPasswordRequired');
  const p = existing || { id: newId('ssh-'), createdAt: Date.now() };
  const typed = typeof input.name === 'string' ? input.name.trim() : '';
  // keep a name the user chose; an auto name ("SSH <old host>") follows the new host
  const autoOld = existing ? `SSH ${existing.host}` : null;
  p.name = cleanName(!typed || (serverChanged && typed === autoOld) ? `SSH ${v.host}` : typed, `SSH ${v.host}`);
  if (serverChanged) p.hostKey = ''; // new server → learn its key again
  p.host = v.host;
  p.port = v.port;
  p.udpgwPort = v.udpgwPort;
  p.username = v.username;
  if (input.password === null) p.passwordEnc = '';
  else if (typeof input.password === 'string' && input.password) p.passwordEnc = sealSecret(input.password);
  else if (!existing) p.passwordEnc = '';
  return p;
}

// ---------- detection (drag & drop, paste, QR) ----------
function looksLikeOpenvpn(text, fileName) {
  if (/\.ovpn$/i.test(fileName || '')) return true;
  return /^\s*remote\s+\S+/m.test(text) && (/^\s*(client|dev\s+(tun|tap))\b/m.test(text) || /<ca>/i.test(text));
}

/** Returns 'wireguard' | 'openvpn' | 'ssh' | 'links' | null */
function detectKind(text, fileName) {
  const t = String(text || '');
  if (!t.trim() || t.length > MAX_TEXT) return null;
  if (parseWgConf(t)) return 'wireguard';
  if (/^\s*(wireguard|wg):\/\//i.test(t)) return 'wireguard';
  if (looksLikeOpenvpn(t, fileName)) return 'openvpn';
  if (/^\s*ssh:\/\//i.test(t) || (t.trim().split('\n').length === 1 && parseSshText(t))) return 'ssh';
  if (/(vless|vmess|trojan|ss|hysteria2|hy2|tuic):\/\//i.test(t)) return 'links';
  return null;
}

module.exports = {
  sealSecret,
  openSecret,
  parseSshText,
  validateSsh,
  makeSshProfile,
  publicSsh,
  sshServer,
  parseWgConf,
  parseWgUri,
  validateWg,
  makeWgProfile,
  publicWg,
  wgServer,
  detectKind,
  cleanName,
  MAX_TEXT
};
