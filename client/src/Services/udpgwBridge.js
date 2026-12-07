/**
 * UDPGW bridge for SSH Direct.
 *
 * SSH only carries TCP. Servers that run badvpn-udpgw (the "UDPGW port" of SSH Client accounts) accept UDP
 * packets framed over one TCP stream. sing-box has no udpgw client, so:
 *
 *   TUN UDP → sing-box "udpgw-out" (SOCKS5 UDP) → this bridge (127.0.0.1)
 *   bridge  → one SSH direct-tcpip channel → server 127.0.0.1:<udpgw>
 *
 * Wire format (badvpn udpgw): every packet is [len u16 LE][flags u8][conid u16 LE][addr][port][data],
 * addr = 4 bytes (IPv4) or 16 bytes (flag IPV6), port in network order.
 */
const net = require('net');
const dgram = require('dgram');

const FLAG_KEEPALIVE = 0x01;
const FLAG_DNS = 0x04;
const FLAG_IPV6 = 0x08;
const KEEPALIVE_MS = 10000;
const CONN_IDLE_MS = 120000;
const MAX_QUEUE = 256;

function ipToBuf(ip) {
  if (net.isIPv4(ip)) return Buffer.from(ip.split('.').map((x) => parseInt(x, 10)));
  // IPv6 → 16 bytes
  let parts = ip.split('::');
  const head = parts[0] ? parts[0].split(':') : [];
  const tail = parts.length > 1 && parts[1] ? parts[1].split(':') : [];
  const fill = 8 - head.length - tail.length;
  const groups = [...head, ...Array(Math.max(fill, 0)).fill('0'), ...tail];
  const b = Buffer.alloc(16);
  groups.slice(0, 8).forEach((g, i) => b.writeUInt16BE(parseInt(g || '0', 16), i * 2));
  return b;
}

function bufToIp(b) {
  if (b.length === 4) return Array.from(b).join('.');
  const g = [];
  for (let i = 0; i < 16; i += 2) g.push(b.readUInt16BE(i).toString(16));
  return g.join(':');
}

class UdpgwBridge {
  /**
   * @param {object} o
   * @param {function} o.openStream (host, port) → Promise<Duplex>: a TCP stream opened through the SSH link
   * @param {number} o.udpgwPort  udpgw port on the SSH server (reached as 127.0.0.1 from the server)
   * @param {function} [o.log]
   */
  constructor({ openStream, udpgwPort, udpgwHost = '127.0.0.1', log = () => {} }) {
    this.openStream = openStream;
    this.udpgwPort = udpgwPort;
    this.udpgwHost = udpgwHost;
    this.log = log;
    this.server = null;
    this.port = 0;
    this.assocs = new Set();
    this.conids = new Map(); // conid → { assoc, addr, port, last }
    this.byKey = new Map(); // assoc.id|addr|port → conid
    this.nextConid = 1;
    this.gw = null; // TCP stream to udpgw
    this.gwReady = false;
    this.gwConnecting = false;
    this.queue = [];
    this.rx = Buffer.alloc(0);
    this.timer = null;
    this.stopped = false;
    this.assocSeq = 0;
    this.warnedDomain = false;
    this.failures = 0;
  }

  /** Starts the local SOCKS5 (UDP ASSOCIATE) server; resolves with its port. */
  start() {
    this.stopped = false;
    return new Promise((resolve, reject) => {
      this.server = net.createServer((sock) => this.onSocksClient(sock));
      this.server.on('error', reject);
      this.server.listen(0, '127.0.0.1', () => {
        this.port = this.server.address().port;
        this.timer = setInterval(() => this.tick(), KEEPALIVE_MS);
        resolve(this.port);
      });
    });
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const a of this.assocs) this.closeAssoc(a);
    this.assocs.clear();
    this.conids.clear();
    this.byKey.clear();
    this.queue = [];
    if (this.gw) this.gw.destroy();
    this.gw = null;
    this.gwReady = false;
    if (this.server) this.server.close();
    this.server = null;
  }

  // ---------------- SOCKS5 server side (talks to sing-box) ----------------
  onSocksClient(sock) {
    sock.setNoDelay(true);
    let stage = 0;
    let buf = Buffer.alloc(0);
    const fail = (code) => {
      try {
        sock.end(Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0]));
      } catch (e) {}
    };
    sock.on('error', () => {});
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (stage === 0) {
        if (buf.length < 2) return;
        const n = buf[1];
        if (buf[0] !== 5 || buf.length < 2 + n) return buf[0] !== 5 ? sock.destroy() : undefined;
        buf = buf.subarray(2 + n);
        sock.write(Buffer.from([5, 0])); // no auth (loopback only)
        stage = 1;
      }
      if (stage === 1) {
        if (buf.length < 5) return;
        const atyp = buf[3];
        const addrLen = atyp === 1 ? 4 : atyp === 4 ? 16 : atyp === 3 ? 1 + buf[4] : -1;
        if (addrLen < 0) return fail(8);
        if (buf.length < 4 + addrLen + 2) return;
        const cmd = buf[1];
        buf = buf.subarray(4 + addrLen + 2);
        stage = 2;
        if (cmd !== 3) return fail(7); // only UDP ASSOCIATE
        this.openAssoc(sock).catch(() => fail(1));
      }
    });
  }

  async openAssoc(sock) {
    const udp = dgram.createSocket('udp4');
    await new Promise((resolve, reject) => {
      udp.once('error', reject);
      udp.bind(0, '127.0.0.1', resolve);
    });
    const assoc = { id: ++this.assocSeq, sock, udp, client: null };
    this.assocs.add(assoc);
    const p = udp.address().port;
    sock.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, (p >> 8) & 0xff, p & 0xff]));
    udp.on('message', (msg, rinfo) => this.onClientDatagram(assoc, msg, rinfo));
    udp.on('error', () => this.closeAssoc(assoc));
    sock.on('close', () => this.closeAssoc(assoc));
  }

  closeAssoc(assoc) {
    if (!this.assocs.has(assoc)) return;
    this.assocs.delete(assoc);
    try {
      assoc.udp.close();
    } catch (e) {}
    try {
      assoc.sock.destroy();
    } catch (e) {}
    for (const [conid, c] of this.conids) {
      if (c.assoc === assoc) {
        this.conids.delete(conid);
        this.byKey.delete(`${assoc.id}|${c.addr}|${c.port}`);
      }
    }
  }

  onClientDatagram(assoc, msg, rinfo) {
    // only the local sing-box may use the relay
    if (rinfo.address !== '127.0.0.1') return;
    assoc.client = rinfo;
    if (msg.length < 10 || msg[2] !== 0) return; // fragmented datagrams are not supported (RFC 1928 allows dropping)
    const atyp = msg[3];
    let off = 4;
    let addr;
    if (atyp === 1) {
      addr = bufToIp(msg.subarray(off, off + 4));
      off += 4;
    } else if (atyp === 4) {
      addr = bufToIp(msg.subarray(off, off + 16));
      off += 16;
    } else {
      // domain destinations would need a local DNS lookup (leak) — udpgw only speaks IPs
      if (!this.warnedDomain) {
        this.warnedDomain = true;
        this.log('[UDPGW] UDP packet with a domain destination dropped (udpgw supports IP destinations only).');
      }
      return;
    }
    if (msg.length < off + 2) return;
    const port = msg.readUInt16BE(off);
    const data = msg.subarray(off + 2);
    this.sendToGw(this.conidFor(assoc, addr, port), addr, port, data);
  }

  conidFor(assoc, addr, port) {
    const key = `${assoc.id}|${addr}|${port}`;
    let conid = this.byKey.get(key);
    if (conid !== undefined) {
      this.conids.get(conid).last = Date.now();
      return conid;
    }
    for (let i = 0; i < 65535; i++) {
      const c = this.nextConid;
      this.nextConid = this.nextConid >= 65535 ? 1 : this.nextConid + 1;
      if (!this.conids.has(c)) {
        conid = c;
        break;
      }
    }
    if (conid === undefined) conid = 1;
    this.conids.set(conid, { assoc, addr, port, last: Date.now() });
    this.byKey.set(key, conid);
    return conid;
  }

  // ---------------- udpgw side ----------------
  frame(flags, conid, addr, port, data) {
    const v6 = addr && !net.isIPv4(addr);
    const a = addr ? ipToBuf(addr) : Buffer.alloc(0);
    const body = Buffer.alloc(3 + (addr ? a.length + 2 : 0) + (data ? data.length : 0));
    body[0] = flags | (v6 ? FLAG_IPV6 : 0);
    body.writeUInt16LE(conid, 1);
    if (addr) {
      a.copy(body, 3);
      body.writeUInt16BE(port, 3 + a.length);
      if (data) data.copy(body, 5 + a.length);
    }
    const head = Buffer.alloc(2);
    head.writeUInt16LE(body.length, 0);
    return Buffer.concat([head, body]);
  }

  sendToGw(conid, addr, port, data) {
    if (data.length > 65000) return;
    const pkt = this.frame(port === 53 ? FLAG_DNS : 0, conid, addr, port, data);
    if (this.gwReady && this.gw) {
      this.gw.write(pkt);
      return;
    }
    if (this.queue.length < MAX_QUEUE) this.queue.push(pkt);
    this.connectGw();
  }

  connectGw() {
    if (this.gwConnecting || this.gwReady || this.stopped) return;
    this.gwConnecting = true;
    this.openStream(this.udpgwHost, this.udpgwPort).then(
      (s) => {
        this.gwConnecting = false;
        if (this.stopped) return s.destroy();
        this.failures = 0;
        this.gw = s;
        this.gwReady = true;
        this.rx = Buffer.alloc(0);
        s.on('data', (d) => this.onGwData(d));
        s.on('error', () => {});
        const gone = () => {
          if (this.gw !== s) return;
          this.gw = null;
          this.gwReady = false;
          // the server forgets every conid with the stream; start fresh
          this.conids.clear();
          this.byKey.clear();
        };
        s.on('close', gone);
        s.on('end', gone);
        const q = this.queue;
        this.queue = [];
        for (const p of q) s.write(p);
      },
      (err) => {
        this.gwConnecting = false;
        this.queue = [];
        this.failures++;
        if (this.failures === 1 || this.failures % 20 === 0) {
          this.log(`[UDPGW] ⚠️ Could not reach the server's UDPGW port (${this.udpgwPort}): ${err.message}. Calls/games (UDP) will not work; check the UDPGW port.`);
        }
      }
    );
  }

  onGwData(chunk) {
    this.rx = this.rx.length ? Buffer.concat([this.rx, chunk]) : chunk;
    while (this.rx.length >= 2) {
      const len = this.rx.readUInt16LE(0);
      if (this.rx.length < 2 + len) break;
      const pkt = this.rx.subarray(2, 2 + len);
      this.rx = this.rx.subarray(2 + len);
      this.onGwPacket(pkt);
    }
  }

  onGwPacket(pkt) {
    if (pkt.length < 3) return;
    const flags = pkt[0];
    const conid = pkt.readUInt16LE(1);
    if (flags & FLAG_KEEPALIVE) return;
    const alen = flags & FLAG_IPV6 ? 16 : 4;
    if (pkt.length < 3 + alen + 2) return;
    const c = this.conids.get(conid);
    if (!c || !c.assoc.client || !this.assocs.has(c.assoc)) return;
    c.last = Date.now();
    const addrBuf = pkt.subarray(3, 3 + alen);
    const portBuf = pkt.subarray(3 + alen, 5 + alen);
    const data = pkt.subarray(5 + alen);
    const head = Buffer.from([0, 0, 0, alen === 4 ? 1 : 4]);
    const out = Buffer.concat([head, addrBuf, portBuf, data]);
    c.assoc.udp.send(out, c.assoc.client.port, c.assoc.client.address);
  }

  tick() {
    if (this.gwReady && this.gw) this.gw.write(this.frame(FLAG_KEEPALIVE, 0));
    const now = Date.now();
    for (const [conid, c] of this.conids) {
      if (now - c.last > CONN_IDLE_MS) {
        this.conids.delete(conid);
        this.byKey.delete(`${c.assoc.id}|${c.addr}|${c.port}`);
      }
    }
  }
}

module.exports = { UdpgwBridge, ipToBuf, bufToIp };
