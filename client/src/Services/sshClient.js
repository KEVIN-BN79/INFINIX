/**
 * Minimal SSH-2 client (RFC 4253/4252/4254) in pure Node — no native modules.
 *
 * Why: SSH Client accounts very often allow only "keyboard-interactive" login (PAM), which the SSH
 * outbound of sing-box does not support. This client does password AND keyboard-interactive, then
 * opens "direct-tcpip" channels (what `ssh -D` does) for every proxied TCP connection.
 *
 * Supported: kex curve25519-sha256, ecdh-sha2-nistp256/384/521, diffie-hellman-group14-sha256/sha1,
 * group16-sha512, group1-sha1 · host keys ed25519 / ecdsa / rsa(-sha2) with signature verification ·
 * ciphers aes128/192/256-ctr · MAC hmac-sha2-256/512 (+etm), hmac-sha1 · server-initiated re-key ·
 * keepalive@openssh.com.
 */
const net = require('net');
const { tr, err: msgErr } = require('./messages');
const crypto = require('crypto');
const { Duplex } = require('stream');
const { EventEmitter } = require('events');

const MSG = {
  DISCONNECT: 1, IGNORE: 2, UNIMPLEMENTED: 3, DEBUG: 4, SERVICE_REQUEST: 5, SERVICE_ACCEPT: 6, EXT_INFO: 7,
  KEXINIT: 20, NEWKEYS: 21, KEX_30: 30, KEX_31: 31,
  USERAUTH_REQUEST: 50, USERAUTH_FAILURE: 51, USERAUTH_SUCCESS: 52, USERAUTH_BANNER: 53, USERAUTH_60: 60, USERAUTH_INFO_RESPONSE: 61,
  GLOBAL_REQUEST: 80, REQUEST_SUCCESS: 81, REQUEST_FAILURE: 82,
  CHANNEL_OPEN: 90, CHANNEL_OPEN_CONFIRMATION: 91, CHANNEL_OPEN_FAILURE: 92, CHANNEL_WINDOW_ADJUST: 93, CHANNEL_DATA: 94,
  CHANNEL_EXTENDED_DATA: 95, CHANNEL_EOF: 96, CHANNEL_CLOSE: 97, CHANNEL_REQUEST: 98, CHANNEL_SUCCESS: 99, CHANNEL_FAILURE: 100
};

const CLIENT_VERSION = 'SSH-2.0-OpenSSH_9.6';
const KEX_ALGS = ['curve25519-sha256', 'curve25519-sha256@libssh.org', 'ecdh-sha2-nistp256', 'ecdh-sha2-nistp384', 'ecdh-sha2-nistp521',
  'diffie-hellman-group14-sha256', 'diffie-hellman-group16-sha512', 'diffie-hellman-group14-sha1', 'diffie-hellman-group1-sha1'];
const HOSTKEY_ALGS = ['ssh-ed25519', 'ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521', 'rsa-sha2-512', 'rsa-sha2-256', 'ssh-rsa'];
const CIPHERS = {
  'aes128-ctr': ['aes-128-ctr', 16], 'aes192-ctr': ['aes-192-ctr', 24], 'aes256-ctr': ['aes-256-ctr', 32],
  'aes128-gcm@openssh.com': ['aes-128-gcm', 16, true], 'aes256-gcm@openssh.com': ['aes-256-gcm', 32, true]
};
const CIPHER_ORDER = ['aes128-ctr', 'aes256-ctr', 'aes192-ctr', 'aes128-gcm@openssh.com', 'aes256-gcm@openssh.com'];
const MACS = {
  'hmac-sha2-256-etm@openssh.com': ['sha256', 32, true], 'hmac-sha2-512-etm@openssh.com': ['sha512', 64, true],
  'hmac-sha2-256': ['sha256', 32, false], 'hmac-sha2-512': ['sha512', 64, false], 'hmac-sha1': ['sha1', 20, false]
};
const MAC_ORDER = ['hmac-sha2-256-etm@openssh.com', 'hmac-sha2-256', 'hmac-sha2-512-etm@openssh.com', 'hmac-sha2-512', 'hmac-sha1'];
const WINDOW = 2 * 1024 * 1024;
const MAX_PACKET = 32768;
const REKEY_BYTES = 1024 * 1024 * 1024;

// ---------- encoding ----------
function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0, 0);
  return b;
}
function sshString(v) {
  const b = Buffer.isBuffer(v) ? v : Buffer.from(String(v), 'utf-8');
  return Buffer.concat([u32(b.length), b]);
}
function mpint(buf) {
  let i = 0;
  while (i < buf.length - 1 && buf[i] === 0) i++;
  let b = buf.subarray(i);
  if (b.length === 1 && b[0] === 0) return u32(0);
  if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
  return Buffer.concat([u32(b.length), b]);
}
function nameList(arr) {
  return sshString(arr.join(','));
}

class Reader {
  constructor(buf, off = 0) {
    this.b = buf;
    this.o = off;
  }
  byte() {
    if (this.o >= this.b.length) throw new Error('short packet');
    return this.b[this.o++];
  }
  bool() {
    return this.byte() !== 0;
  }
  u32() {
    if (this.o + 4 > this.b.length) throw new Error('short packet');
    const v = this.b.readUInt32BE(this.o);
    this.o += 4;
    return v;
  }
  bytes(n) {
    if (this.o + n > this.b.length) throw new Error('short packet');
    const v = this.b.subarray(this.o, this.o + n);
    this.o += n;
    return v;
  }
  string() {
    return this.bytes(this.u32());
  }
  str() {
    return this.string().toString('utf-8');
  }
  list() {
    const s = this.str();
    return s ? s.split(',') : [];
  }
}

/** Increments the 64-bit invocation counter (bytes 4..11) of an aes-gcm@openssh.com nonce in place. */
function gcmIncrement(iv) {
  for (let i = 11; i >= 4; i--) {
    iv[i] = (iv[i] + 1) & 0xff;
    if (iv[i] !== 0) break;
  }
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function stripMp(buf) {
  let i = 0;
  while (i < buf.length - 1 && buf[i] === 0) i++;
  return buf.subarray(i);
}
function pad(buf, len) {
  const b = stripMp(buf);
  if (b.length >= len) return b.subarray(b.length - len);
  return Buffer.concat([Buffer.alloc(len - b.length), b]);
}

const CURVES = {
  nistp256: { crv: 'P-256', len: 32, hash: 'sha256', ecdh: 'prime256v1' },
  nistp384: { crv: 'P-384', len: 48, hash: 'sha384', ecdh: 'secp384r1' },
  nistp521: { crv: 'P-521', len: 66, hash: 'sha512', ecdh: 'secp521r1' }
};

/** Verifies the server's signature over the exchange hash with its host key. */
function verifyHostSignature(hostKeyBlob, sigBlob, H) {
  const k = new Reader(hostKeyBlob);
  const type = k.str();
  const s = new Reader(sigBlob);
  const sigType = s.str();
  const sig = s.string();
  if (type === 'ssh-ed25519') {
    const key = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: b64url(k.string()) }, format: 'jwk' });
    return crypto.verify(null, H, key, sig);
  }
  if (type === 'ssh-rsa') {
    const e = stripMp(k.string());
    const n = stripMp(k.string());
    const key = crypto.createPublicKey({ key: { kty: 'RSA', e: b64url(e), n: b64url(n) }, format: 'jwk' });
    const hash = sigType === 'rsa-sha2-512' ? 'sha512' : sigType === 'rsa-sha2-256' ? 'sha256' : 'sha1';
    return crypto.verify(hash, H, { key, padding: crypto.constants.RSA_PKCS1_PADDING }, sig);
  }
  if (type.startsWith('ecdsa-sha2-')) {
    const c = CURVES[k.str()];
    if (!c) return false;
    const q = k.string();
    if (q[0] !== 4) return false;
    const key = crypto.createPublicKey({
      key: { kty: 'EC', crv: c.crv, x: b64url(q.subarray(1, 1 + c.len)), y: b64url(q.subarray(1 + c.len)) },
      format: 'jwk'
    });
    const rs = new Reader(sig);
    const raw = Buffer.concat([pad(rs.string(), c.len), pad(rs.string(), c.len)]);
    return crypto.verify(c.hash, H, { key, dsaEncoding: 'ieee-p1363' }, raw);
  }
  return false;
}

function kexHash(alg) {
  if (alg.endsWith('sha512') || alg === 'ecdh-sha2-nistp521') return 'sha512';
  if (alg === 'ecdh-sha2-nistp384') return 'sha384';
  if (alg.endsWith('sha1')) return 'sha1';
  return 'sha256';
}

function pick(client, server, what) {
  for (const a of client) if (server.includes(a)) return a;
  throw new Error(`SSH: no common ${what} algorithm (server offers: ${server.join(', ') || 'none'})`);
}

// ---------- channel stream ----------
class Channel extends Duplex {
  constructor(conn, localId) {
    super({ allowHalfOpen: true });
    this.conn = conn;
    this.localId = localId;
    this.remoteId = 0;
    this.remoteWindow = 0;
    this.remoteMaxPacket = MAX_PACKET;
    this.localWindow = WINDOW;
    this.unacked = 0;
    this.pendingWrites = [];
    this.sshClosedByUs = false;
    this.sshClosed = false;
    this.eofSent = false;
  }

  _read() {
    this.flushAdjust(true);
  }

  flushAdjust(force) {
    if (this.sshClosed || this.unacked === 0) return;
    if (force || this.unacked >= WINDOW / 2) {
      this.conn.send(Buffer.concat([Buffer.from([MSG.CHANNEL_WINDOW_ADJUST]), u32(this.remoteId), u32(this.unacked)]));
      this.localWindow += this.unacked;
      this.unacked = 0;
    }
  }

  onData(data) {
    if (this.destroyed || this.rxEnded) return;
    this.localWindow -= data.length;
    this.unacked += data.length;
    if (this.push(data)) this.flushAdjust(false);
  }

  _write(chunk, enc, cb) {
    this.pendingWrites.push({ chunk, cb });
    this.pump();
  }

  pump() {
    while (this.pendingWrites.length && this.remoteWindow > 0 && !this.sshClosed) {
      const w = this.pendingWrites[0];
      const n = Math.min(w.chunk.length, this.remoteWindow, this.remoteMaxPacket - 64);
      const part = w.chunk.subarray(0, n);
      this.conn.send(Buffer.concat([Buffer.from([MSG.CHANNEL_DATA]), u32(this.remoteId), sshString(part)]));
      this.remoteWindow -= n;
      if (n === w.chunk.length) {
        this.pendingWrites.shift();
        w.cb();
      } else {
        w.chunk = w.chunk.subarray(n);
      }
    }
    if (this.sshClosed) {
      for (const w of this.pendingWrites) w.cb(new Error('channel closed'));
      this.pendingWrites = [];
    }
  }

  _final(cb) {
    if (!this.sshClosed && !this.eofSent) {
      this.eofSent = true;
      this.conn.send(Buffer.concat([Buffer.from([MSG.CHANNEL_EOF]), u32(this.remoteId)]));
    }
    cb();
  }

  _destroy(err, cb) {
    if (!this.sshClosed && !this.sshClosedByUs) {
      this.sshClosedByUs = true;
      this.conn.send(Buffer.concat([Buffer.from([MSG.CHANNEL_CLOSE]), u32(this.remoteId)]));
    }
    cb(err);
  }
}

// ---------- connection ----------
class SshConnection extends EventEmitter {
  /**
   * @param {object} o host, port, username, password, [readyTimeout], [log]
   */
  constructor(o) {
    super();
    this.o = o;
    this.log = o.log || (() => {});
    this.sock = null;
    this.buf = Buffer.alloc(0);
    this.versionDone = false;
    this.serverVersion = '';
    this.seqOut = 0;
    this.seqIn = 0;
    this.enc = null; // { cipher, macKey, macAlg, macLen, etm }
    this.dec = null;
    this.nextEnc = null;
    this.nextDec = null;
    this.blockIn = 8;
    this.sessionId = null;
    this.kex = null;
    this.kexQueue = [];
    this.inKex = false;
    this.authed = false;
    this.channels = new Map();
    this.nextChannelId = 0;
    this.pendingGlobal = [];
    this.closed = false;
    this.bytesSinceKex = 0;
    this.lastRx = Date.now();
  }

  /** Connects, exchanges keys and authenticates. Resolves when channels can be opened. */
  connect(sockOrOptions) {
    return new Promise((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
      const timer = setTimeout(() => this.fail(msgErr('sshTimeout')), this.o.readyTimeout || 20000);
      this.once('ready', () => clearTimeout(timer));
      this.once('close', () => clearTimeout(timer));
      const s = sockOrOptions || net.connect({ host: this.o.host, port: this.o.port });
      this.sock = s;
      s.setNoDelay(true);
      s.setKeepAlive(true, 15000);
      s.on('data', (d) => this.onSocketData(d));
      s.on('error', (e) => this.fail(e.code === 'ECONNREFUSED' ? msgErr('sshRefused', { port: this.o.port }) : msgErr('sshGeneric', { msg: e.message })));
      s.on('close', () => this.fail(msgErr('sshClosed')));
      s.write(CLIENT_VERSION + '\r\n');
      this.sendKexInit();
    });
  }

  fail(err) {
    if (this.closed) return;
    this.closed = true;
    if (this.keepalive) clearInterval(this.keepalive);
    try {
      this.sock.destroy();
    } catch (e) {}
    for (const ch of this.channels.values()) {
      ch.sshClosed = true;
      if (ch.openReject) ch.openReject(err);
      else ch.destroy();
    }
    this.channels.clear();
    for (const g of this.pendingGlobal) g(false);
    this.pendingGlobal = [];
    if (this.readyReject) this.readyReject(err);
    this.readyReject = null;
    this.emit('close', err);
  }

  end() {
    if (this.closed) return;
    try {
      this.sendRaw(Buffer.concat([Buffer.from([MSG.DISCONNECT]), u32(11), sshString('bye'), sshString('')]));
    } catch (e) {}
    this.fail(new Error('closed'));
  }

  // ---- framing ----
  send(payload) {
    if (this.closed) return;
    const type = payload[0];
    // during a key exchange only transport messages may be sent
    if (this.inKex && type >= 50) {
      this.kexQueue.push(payload);
      return;
    }
    this.sendRaw(payload);
  }

  sendRaw(payload) {
    const enc = this.enc;
    const block = enc ? 16 : 8;
    const etm = enc && (enc.etm || enc.gcm);
    const lenField = etm ? 0 : 4; // ETM: the length is not part of the padded/encrypted area
    let padLen = block - ((lenField + 1 + payload.length) % block);
    if (padLen < 4) padLen += block;
    const packetLen = 1 + payload.length + padLen;
    const plain = Buffer.concat([u32(packetLen), Buffer.from([padLen]), payload, crypto.randomBytes(padLen)]);
    let out;
    if (!enc) {
      out = plain;
    } else if (enc.gcm) {
      // aes-gcm@openssh.com: length is AAD (not encrypted), nonce = fixed(4) || invocation counter(8), +1 per packet
      const c = crypto.createCipheriv(enc.alg, enc.key, enc.iv);
      c.setAAD(plain.subarray(0, 4));
      const body = Buffer.concat([c.update(plain.subarray(4)), c.final()]);
      out = Buffer.concat([plain.subarray(0, 4), body, c.getAuthTag()]);
      gcmIncrement(enc.iv);
    } else if (etm) {
      const body = enc.cipher.update(plain.subarray(4));
      const mac = crypto.createHmac(enc.macAlg, enc.macKey).update(Buffer.concat([u32(this.seqOut), plain.subarray(0, 4), body])).digest();
      out = Buffer.concat([plain.subarray(0, 4), body, mac]);
    } else {
      const mac = crypto.createHmac(enc.macAlg, enc.macKey).update(Buffer.concat([u32(this.seqOut), plain])).digest();
      out = Buffer.concat([enc.cipher.update(plain), mac]);
    }
    this.seqOut = (this.seqOut + 1) >>> 0;
    this.bytesSinceKex += out.length;
    this.sock.write(out);
  }

  onSocketData(d) {
    this.lastRx = Date.now();
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    try {
      if (!this.versionDone) {
        // lines before the version string are allowed (banner)
        for (;;) {
          const nl = this.buf.indexOf(10);
          if (nl < 0) {
            if (this.buf.length > 8192) throw msgErr('sshNotSsh');
            return;
          }
          const line = this.buf.subarray(0, nl).toString('latin1').replace(/\r$/, '');
          this.buf = this.buf.subarray(nl + 1);
          if (line.startsWith('SSH-')) {
            if (!/^SSH-(2\.0|1\.99)-/.test(line)) throw msgErr('sshBadVersion', { v: line });
            this.serverVersion = line;
            this.versionDone = true;
            break;
          }
        }
      }
      this.readPackets();
    } catch (e) {
      this.fail(e instanceof Error ? e : new Error(String(e)));
    }
  }

  readPackets() {
    for (;;) {
      const dec = this.dec;
      if (!dec) {
        if (this.buf.length < 5) return;
        const len = this.buf.readUInt32BE(0);
        if (len > 256 * 1024 || len < 5) throw new Error('SSH: bad packet length');
        if (this.buf.length < 4 + len) return;
        const pkt = this.buf.subarray(4, 4 + len);
        this.buf = this.buf.subarray(4 + len);
        this.handlePacket(pkt);
        continue;
      }
      if (dec.gcm) {
        if (this.buf.length < 4) return;
        const len = this.buf.readUInt32BE(0);
        if (len > 256 * 1024 || len < 16 || len % 16) throw new Error('SSH: bad packet length');
        const total = 4 + len + 16;
        if (this.buf.length < total) return;
        const d = crypto.createDecipheriv(dec.alg, dec.key, dec.iv);
        d.setAAD(this.buf.subarray(0, 4));
        d.setAuthTag(this.buf.subarray(4 + len, total));
        let plain;
        try {
          plain = Buffer.concat([d.update(this.buf.subarray(4, 4 + len)), d.final()]);
        } catch (e) {
          throw new Error('SSH: MAC error');
        }
        gcmIncrement(dec.iv);
        this.buf = this.buf.subarray(total);
        this.handlePacket(plain);
        continue;
      }
      if (dec.etm) {
        if (this.buf.length < 4) return;
        const len = this.buf.readUInt32BE(0);
        if (len > 256 * 1024 || len < 5) throw new Error('SSH: bad packet length');
        const total = 4 + len + dec.macLen;
        if (this.buf.length < total) return;
        const enc = this.buf.subarray(4, 4 + len);
        const mac = this.buf.subarray(4 + len, total);
        const calc = crypto.createHmac(dec.macAlg, dec.macKey).update(Buffer.concat([u32(this.seqIn), this.buf.subarray(0, 4 + len)])).digest();
        if (!crypto.timingSafeEqual(calc, mac)) throw new Error('SSH: MAC error');
        const plain = dec.cipher.update(enc);
        this.buf = this.buf.subarray(total);
        this.handlePacket(plain);
        continue;
      }
      // encrypt-and-MAC: decrypt the first block to learn the length
      if (!this.partial) {
        if (this.buf.length < 16) return;
        const first = dec.cipher.update(this.buf.subarray(0, 16));
        const len = first.readUInt32BE(0);
        if (len > 256 * 1024 || len < 12) throw new Error('SSH: bad packet length');
        this.partial = { first, len };
        this.buf = this.buf.subarray(16);
      }
      const { first, len } = this.partial;
      const restLen = 4 + len - 16;
      if (this.buf.length < restLen + dec.macLen) return;
      const rest = dec.cipher.update(this.buf.subarray(0, restLen));
      const mac = this.buf.subarray(restLen, restLen + dec.macLen);
      this.buf = this.buf.subarray(restLen + dec.macLen);
      this.partial = null;
      const plain = Buffer.concat([first, rest]);
      const calc = crypto.createHmac(dec.macAlg, dec.macKey).update(Buffer.concat([u32(this.seqIn), plain])).digest();
      if (!crypto.timingSafeEqual(calc, mac)) throw new Error('SSH: MAC error');
      this.handlePacket(plain.subarray(4));
    }
  }

  handlePacket(pkt) {
    // pkt = padding_length || payload || padding
    const padLen = pkt[0];
    const payload = pkt.subarray(1, pkt.length - padLen);
    this.seqIn = (this.seqIn + 1) >>> 0;
    if (!payload.length) return;
    this.dispatch(payload);
  }

  // ---- key exchange ----
  sendKexInit() {
    this.inKex = true;
    const payload = Buffer.concat([
      Buffer.from([MSG.KEXINIT]),
      crypto.randomBytes(16),
      nameList(KEX_ALGS),
      nameList(HOSTKEY_ALGS),
      nameList(CIPHER_ORDER),
      nameList(CIPHER_ORDER),
      nameList(MAC_ORDER),
      nameList(MAC_ORDER),
      nameList(['none']),
      nameList(['none']),
      nameList([]),
      nameList([]),
      Buffer.from([0]),
      u32(0)
    ]);
    this.kex = { I_C: payload };
    this.sendRaw(payload);
  }

  onKexInit(payload) {
    if (!this.kex) this.sendKexInit(); // server-initiated re-key
    const r = new Reader(payload, 17);
    const sKex = r.list();
    const sHost = r.list();
    const sEncCS = r.list();
    const sEncSC = r.list();
    const sMacCS = r.list();
    const sMacSC = r.list();
    const sCompCS = r.list();
    const sCompSC = r.list();
    r.list();
    r.list();
    const follows = r.bool();
    if (!sCompCS.includes('none') || !sCompSC.includes('none')) throw new Error('SSH: server requires compression');
    const k = this.kex;
    k.I_S = payload;
    k.alg = pick(KEX_ALGS, sKex, 'key-exchange');
    k.hostAlg = pick(HOSTKEY_ALGS, sHost, 'host-key');
    k.encCS = pick(CIPHER_ORDER, sEncCS, 'cipher');
    k.encSC = pick(CIPHER_ORDER, sEncSC, 'cipher');
    // with an AEAD cipher the MAC list is ignored (servers may offer MACs we lack)
    k.macCS = CIPHERS[k.encCS][2] ? null : pick(MAC_ORDER, sMacCS, 'MAC');
    k.macSC = CIPHERS[k.encSC][2] ? null : pick(MAC_ORDER, sMacSC, 'MAC');
    k.hash = kexHash(k.alg);
    // a wrongly guessed first kex packet from the server must be ignored
    k.ignoreNext = follows && (sKex[0] !== k.alg || sHost[0] !== k.hostAlg);
    let Q;
    if (k.alg.startsWith('curve25519')) {
      const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
      k.priv = privateKey;
      Q = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64');
    } else if (k.alg.startsWith('ecdh-sha2-')) {
      k.ecdh = crypto.createECDH(CURVES[k.alg.slice(10)].ecdh);
      Q = k.ecdh.generateKeys();
    } else {
      const group = k.alg.includes('group1-') ? 'modp2' : k.alg.includes('group16') ? 'modp16' : 'modp14';
      k.dh = crypto.getDiffieHellman(group);
      Q = k.dh.generateKeys();
    }
    k.Q_C = Q;
    const isDh = !!k.dh;
    this.sendRaw(Buffer.concat([Buffer.from([MSG.KEX_30]), isDh ? mpint(Q) : sshString(Q)]));
  }

  onKexReply(payload) {
    const k = this.kex;
    if (k.ignoreNext) {
      k.ignoreNext = false;
      return;
    }
    const r = new Reader(payload, 1);
    const K_S = r.string();
    const isDh = !!k.dh;
    const Q_S = isDh ? r.string() : r.string();
    const sig = r.string();
    let shared;
    if (k.priv) {
      const pub = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: b64url(Q_S) }, format: 'jwk' });
      shared = crypto.diffieHellman({ privateKey: k.priv, publicKey: pub });
    } else if (k.ecdh) {
      shared = k.ecdh.computeSecret(Q_S);
    } else {
      shared = k.dh.computeSecret(stripMp(Q_S));
    }
    const K = mpint(shared);
    const H = crypto
      .createHash(k.hash)
      .update(Buffer.concat([
        sshString(CLIENT_VERSION), sshString(this.serverVersion), sshString(k.I_C), sshString(k.I_S), sshString(K_S),
        isDh ? mpint(k.Q_C) : sshString(k.Q_C), isDh ? mpint(stripMp(Q_S)) : sshString(Q_S), K
      ]))
      .digest();
    if (!verifyHostSignature(K_S, sig, H)) throw msgErr('sshBadSignature');
    const keyType = new Reader(K_S).str();
    if (!this.sessionId) {
      this.sessionId = H;
      this.hostKeyFingerprint = 'SHA256:' + crypto.createHash('sha256').update(K_S).digest('base64').replace(/=+$/, '');
      this.log(`[SSH] Server key: ${keyType} ${this.hostKeyFingerprint}`);
      if (this.o.hostKey && this.o.hostKey !== this.hostKeyFingerprint) {
        throw msgErr('sshHostKeyChanged');
      }
      if (this.o.onHostKey) this.o.onHostKey(this.hostKeyFingerprint);
    }
    const derive = (letter, len) => {
      let out = crypto.createHash(k.hash).update(Buffer.concat([K, H, Buffer.from(letter), this.sessionId])).digest();
      while (out.length < len) out = Buffer.concat([out, crypto.createHash(k.hash).update(Buffer.concat([K, H, out])).digest()]);
      return out.subarray(0, len);
    };
    const mk = (encName, macName, ivL, keyL, macL) => {
      const [cipherAlg, keyLen, gcm] = CIPHERS[encName];
      if (gcm) return { cipherAlg, gcm: true, iv: derive(ivL, 12), key: derive(keyL, keyLen), macLen: 16 };
      const [macAlg, macLen, etm] = MACS[macName];
      return { cipherAlg, iv: derive(ivL, 16), key: derive(keyL, keyLen), macAlg, macLen, etm, macKey: derive(macL, macLen) };
    };
    k.out = mk(k.encCS, k.macCS, 'A', 'C', 'E');
    k.in = mk(k.encSC, k.macSC, 'B', 'D', 'F');
    this.sendRaw(Buffer.from([MSG.NEWKEYS]));
    const o = k.out;
    this.enc = o.gcm
      ? { gcm: true, alg: o.cipherAlg, key: o.key, iv: Buffer.from(o.iv), macLen: 16 }
      : { cipher: crypto.createCipheriv(o.cipherAlg, o.key, o.iv), macAlg: o.macAlg, macKey: o.macKey, macLen: o.macLen, etm: o.etm };
    this.bytesSinceKex = 0;
  }

  onNewKeys() {
    const i = this.kex.in;
    this.dec = i.gcm
      ? { gcm: true, alg: i.cipherAlg, key: i.key, iv: Buffer.from(i.iv), macLen: 16 }
      : { cipher: crypto.createDecipheriv(i.cipherAlg, i.key, i.iv), macAlg: i.macAlg, macKey: i.macKey, macLen: i.macLen, etm: i.etm };
    this.partial = null;
    this.kex = null;
    this.inKex = false;
    const q = this.kexQueue;
    this.kexQueue = [];
    for (const p of q) this.sendRaw(p);
    if (!this.authStarted) {
      this.authStarted = true;
      this.sendRaw(Buffer.concat([Buffer.from([MSG.SERVICE_REQUEST]), sshString('ssh-userauth')]));
    }
  }

  // ---- authentication ----
  authPassword() {
    this.authMethod = 'password';
    this.triedPassword = true;
    this.sendRaw(Buffer.concat([
      Buffer.from([MSG.USERAUTH_REQUEST]), sshString(this.o.username), sshString('ssh-connection'), sshString('password'),
      Buffer.from([0]), sshString(this.o.password || '')
    ]));
  }

  authKbdInt() {
    this.authMethod = 'keyboard-interactive';
    this.triedKbd = true;
    this.sendRaw(Buffer.concat([
      Buffer.from([MSG.USERAUTH_REQUEST]), sshString(this.o.username), sshString('ssh-connection'), sshString('keyboard-interactive'),
      sshString(''), sshString('')
    ]));
  }

  onAuthFailure(payload) {
    const r = new Reader(payload, 1);
    const methods = r.list();
    if (!this.triedKbd && methods.includes('keyboard-interactive')) return this.authKbdInt();
    if (!this.triedPassword && methods.includes('password')) return this.authPassword();
    const wrong = this.triedPassword || this.triedKbd;
    throw new Error(wrong && (methods.includes('password') || methods.includes('keyboard-interactive'))
      ? tr('sshAuthFailed')
      : tr('sshNoPasswordAuth', { methods: methods.join(', ') || '-' }));
  }

  onAuthSuccess() {
    this.authed = true;
    this.log(`[SSH] ✅ Logged in (${this.authMethod}) to ${this.o.host}:${this.o.port}`);
    // keepalive: detects dead links (NAT timeouts, server restarts) so the next connection reconnects
    this.keepalive = setInterval(() => {
      if (Date.now() - this.lastRx > 60000) return this.fail(msgErr('sshKeepalive'));
      this.globalRequest('keepalive@openssh.com');
      if (this.bytesSinceKex > REKEY_BYTES && !this.inKex) this.sendKexInit();
    }, 15000);
    this.emit('ready');
    if (this.readyResolve) this.readyResolve(this);
    this.readyResolve = null;
    this.readyReject = null;
  }

  globalRequest(name) {
    this.pendingGlobal.push(() => {});
    this.send(Buffer.concat([Buffer.from([MSG.GLOBAL_REQUEST]), sshString(name), Buffer.from([1])]));
  }

  // ---- channels ----
  /** Opens a direct-tcpip channel to host:port as seen from the SSH server. Resolves with a Duplex stream. */
  openTcp(host, port, origin = { host: '127.0.0.1', port: 0 }) {
    if (this.closed || !this.authed) return Promise.reject(new Error('SSH not connected'));
    const id = this.nextChannelId++;
    const ch = new Channel(this, id);
    this.channels.set(id, ch);
    return new Promise((resolve, reject) => {
      ch.openResolve = resolve;
      ch.openReject = (e) => {
        this.channels.delete(id);
        reject(e);
      };
      this.send(Buffer.concat([
        Buffer.from([MSG.CHANNEL_OPEN]), sshString('direct-tcpip'), u32(id), u32(WINDOW), u32(MAX_PACKET),
        sshString(String(host)), u32(port), sshString(origin.host), u32(origin.port)
      ]));
    });
  }

  dispatch(p) {
    const type = p[0];
    const k = this.kex;
    if (type === MSG.KEXINIT) return this.onKexInit(p);
    if (type === MSG.KEX_31 && k) return this.onKexReply(p);
    if (type === MSG.NEWKEYS) return this.onNewKeys();
    switch (type) {
      case MSG.DISCONNECT: {
        const r = new Reader(p, 1);
        r.u32();
        throw msgErr('sshServerClosed', { reason: r.str() });
      }
      case MSG.IGNORE:
      case MSG.DEBUG:
      case MSG.UNIMPLEMENTED:
      case MSG.EXT_INFO:
        return;
      case MSG.SERVICE_ACCEPT:
        return this.authPassword();
      case MSG.USERAUTH_FAILURE:
        return this.onAuthFailure(p);
      case MSG.USERAUTH_SUCCESS:
        return this.onAuthSuccess();
      case MSG.USERAUTH_BANNER: {
        const r = new Reader(p, 1);
        const banner = r.str().trim();
        if (banner) this.log('[SSH] ' + banner.split('\n').slice(0, 5).join(' | ').slice(0, 300));
        return;
      }
      case MSG.USERAUTH_60: {
        if (this.authMethod === 'password') throw msgErr('sshPasswordExpired');
        // keyboard-interactive INFO_REQUEST: answer every prompt with the password (that is what PAM asks for)
        const r = new Reader(p, 1);
        r.str();
        r.str();
        r.str();
        const n = r.u32();
        const parts = [Buffer.from([MSG.USERAUTH_INFO_RESPONSE]), u32(n)];
        for (let i = 0; i < n; i++) {
          r.str();
          r.bool();
          parts.push(sshString(this.o.password || ''));
        }
        return this.sendRaw(Buffer.concat(parts));
      }
      case MSG.GLOBAL_REQUEST: {
        const r = new Reader(p, 1);
        r.str();
        if (r.bool()) this.send(Buffer.from([MSG.REQUEST_FAILURE]));
        return;
      }
      case MSG.REQUEST_SUCCESS:
      case MSG.REQUEST_FAILURE: {
        const cb = this.pendingGlobal.shift();
        if (cb) cb(type === MSG.REQUEST_SUCCESS);
        return;
      }
      default:
        break;
    }
    if (type >= 91 && type <= 100) {
      const r = new Reader(p, 1);
      const ch = this.channels.get(r.u32());
      if (!ch) return;
      if (type === MSG.CHANNEL_OPEN_CONFIRMATION) {
        ch.remoteId = r.u32();
        ch.remoteWindow = r.u32();
        ch.remoteMaxPacket = Math.max(1024, Math.min(r.u32(), MAX_PACKET));
        const res = ch.openResolve;
        ch.openResolve = null;
        ch.openReject = null;
        if (res) res(ch);
      } else if (type === MSG.CHANNEL_OPEN_FAILURE) {
        const code = r.u32();
        const desc = r.str();
        const rej = ch.openReject;
        ch.openResolve = null;
        ch.openReject = null;
        this.channels.delete(ch.localId);
        if (rej) {
          const e = new Error(`SSH channel refused (${code}${desc ? ': ' + desc : ''})`);
          e.sshCode = code;
          rej(e);
        }
      } else if (type === MSG.CHANNEL_WINDOW_ADJUST) {
        ch.remoteWindow += r.u32();
        ch.pump();
      } else if (type === MSG.CHANNEL_DATA) {
        ch.onData(Buffer.from(r.string()));
      } else if (type === MSG.CHANNEL_EXTENDED_DATA) {
        r.u32();
        r.string();
      } else if (type === MSG.CHANNEL_EOF) {
        if (!ch.rxEnded) {
          ch.rxEnded = true;
          ch.push(null);
        }
      } else if (type === MSG.CHANNEL_CLOSE) {
        if (!ch.sshClosedByUs) {
          ch.sshClosedByUs = true;
          this.send(Buffer.concat([Buffer.from([MSG.CHANNEL_CLOSE]), u32(ch.remoteId)]));
        }
        ch.sshClosed = true;
        this.channels.delete(ch.localId);
        if (!ch.rxEnded) {
          ch.rxEnded = true;
          ch.push(null);
        }
        ch.pump(); // fails any pending writes; the readable side ends after the consumer drains it
      } else if (type === MSG.CHANNEL_REQUEST) {
        r.str();
        if (r.bool()) this.send(Buffer.concat([Buffer.from([MSG.CHANNEL_FAILURE]), u32(ch.remoteId)]));
      }
    }
  }
}

module.exports = { SshConnection, verifyHostSignature, mpint };
