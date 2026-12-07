/**
 * SSH Direct tunnel: a loopback SOCKS5 server whose CONNECTs become SSH "direct-tcpip" channels
 * (like `ssh -D`). sing-box TUN sends all TCP here; UDP goes through UdpgwBridge over the same SSH link.
 *
 * One SSH connection is shared by every channel. If it drops, the next request reconnects
 * (with a short back-off) — meanwhile requests fail instead of leaking around the tunnel.
 */
const net = require('net');
const { SshConnection } = require('./sshClient');

class SshTunnel {
  constructor({ host, port, username, password, hostKey = '', onHostKey = null, log = () => {} }) {
    this.o = { host, port, username, password, hostKey, onHostKey };
    this.log = log;
    this.conn = null;
    this.connecting = null;
    this.server = null;
    this.port = 0;
    this.stopped = false;
    this.lastAttempt = 0;
    this.lastError = null;
    this.failures = 0;
  }

  /** Ensures an authenticated SSH connection (shared). */
  ensure() {
    if (this.stopped) return Promise.reject(new Error('stopped'));
    if (this.conn && !this.conn.closed && this.conn.authed) return Promise.resolve(this.conn);
    if (this.connecting) return this.connecting;
    // back-off after failures so a dead server is not hammered by every browser request
    const wait = this.failures ? Math.min(30000, 1000 * 2 ** Math.min(this.failures, 5)) - (Date.now() - this.lastAttempt) : 0;
    this.connecting = (async () => {
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.lastAttempt = Date.now();
      const c = new SshConnection({ ...this.o, log: this.log, readyTimeout: 20000 });
      try {
        await c.connect();
        this.failures = 0;
        this.lastError = null;
        this.conn = c;
        c.on('close', (err) => {
          if (this.conn === c) this.conn = null;
          if (!this.stopped && err && err.message !== 'closed') this.log(`[SSH] ⚠️ ${err.message} — reconnecting on the next request.`);
        });
        return c;
      } catch (err) {
        this.failures++;
        this.lastError = err;
        if (this.failures <= 3 || this.failures % 10 === 0) this.log(`[SSH] ❌ ${err.message}`);
        throw err;
      } finally {
        this.connecting = null;
      }
    })();
    return this.connecting;
  }

  async openTcp(host, port) {
    const c = await this.ensure();
    return c.openTcp(host, port);
  }

  /** Local SOCKS5 server (CONNECT only, no auth, loopback only). Resolves with its port. */
  start() {
    this.stopped = false;
    return new Promise((resolve, reject) => {
      this.server = net.createServer((s) => this.onClient(s));
      this.server.on('error', reject);
      this.server.listen(0, '127.0.0.1', () => {
        this.port = this.server.address().port;
        resolve(this.port);
      });
    });
  }

  stop() {
    this.stopped = true;
    if (this.server) this.server.close();
    this.server = null;
    if (this.conn) this.conn.end();
    this.conn = null;
  }

  onClient(sock) {
    sock.setNoDelay(true);
    sock.on('error', () => {});
    let buf = Buffer.alloc(0);
    let stage = 0;
    const reply = (code) => sock.write(Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0]));
    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (stage === 0) {
        if (buf.length < 2) return;
        if (buf[0] !== 5) return sock.destroy();
        if (buf.length < 2 + buf[1]) return;
        buf = buf.subarray(2 + buf[1]);
        sock.write(Buffer.from([5, 0]));
        stage = 1;
      }
      if (stage === 1) {
        if (buf.length < 5) return;
        const cmd = buf[1];
        const atyp = buf[3];
        let host;
        let off;
        if (atyp === 1) {
          if (buf.length < 10) return;
          host = Array.from(buf.subarray(4, 8)).join('.');
          off = 8;
        } else if (atyp === 3) {
          const l = buf[4];
          if (buf.length < 5 + l + 2) return;
          host = buf.subarray(5, 5 + l).toString('utf-8');
          off = 5 + l;
        } else if (atyp === 4) {
          if (buf.length < 22) return;
          const g = [];
          for (let i = 0; i < 16; i += 2) g.push(buf.readUInt16BE(4 + i).toString(16));
          host = g.join(':');
          off = 20;
        } else {
          reply(8);
          return sock.destroy();
        }
        const port = buf.readUInt16BE(off);
        const early = buf.subarray(off + 2);
        stage = 2;
        sock.removeListener('data', onData);
        sock.pause();
        if (cmd !== 1) {
          reply(7);
          return sock.end();
        }
        this.openTcp(host, port).then(
          (ch) => {
            if (sock.destroyed) return ch.destroy();
            reply(0);
            if (early.length) ch.write(early);
            sock.pipe(ch);
            ch.pipe(sock);
            ch.on('error', () => sock.destroy());
            sock.on('close', () => ch.destroy());
            ch.on('close', () => sock.destroy());
            sock.resume();
          },
          (err) => {
            // 5 = connection refused (server could not reach the target), 4 = host unreachable (no SSH link)
            reply(err && err.sshCode ? 5 : 4);
            sock.end();
          }
        );
      }
    };
    sock.on('data', onData);
  }
}

module.exports = { SshTunnel };
