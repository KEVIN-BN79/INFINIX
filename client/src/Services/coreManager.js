const { spawn, execFileSync } = require('child_process');
const { tr, err: msgErr } = require('./messages');
const path = require('path');
const http = require('http');
const dns = require('dns');
const fs = require('fs');
const net = require('net');
const os = require('os');
const crypto = require('crypto');
const systemProxy = require('./systemProxy');
const pathHelper = require('./pathHelper');
const XrayConfigBuilder = require('./xrayConfigBuilder');
const { UdpgwBridge } = require('./udpgwBridge');
const { SshTunnel } = require('./sshTunnel');

const IRAN_SUFFIXES = ['.ir', 'digikala.com', 'aparat.com', 'filimo.com', 'varzesh3.com', 'telewebion.com', 'sheypoor.com', 'torob.com', 'eitaa.com', 'bale.ai', 'divar.ir', 'snapp.ir', 'tapsi.ir', 'rubika.ir', 'cafebazaar.ir'];

/**
 * UDP leak guard (TUN + system modes). Must sit after the LAN rule and before any Iran-bypass rule.
 * With bypass on, QUIC (UDP 443) to Iranian destinations is rejected so the browser retries over TCP,
 * which the TCP-only bypass then sends direct. Every other UDP flow goes through the client.
 */
function udpLeakGuardRules(bypassIran, irTags, udpOutbound = 'proxy-out') {
  const out = [];
  if (bypassIran) {
    out.push({ network: 'udp', port: 443, domain_suffix: IRAN_SUFFIXES, action: 'reject' });
    if (irTags.length > 0) out.push({ network: 'udp', port: 443, rule_set: irTags, action: 'reject' });
  }
  // SSH without UDPGW cannot carry UDP: refuse it instead of letting it leak
  out.push(udpOutbound ? { network: 'udp', outbound: udpOutbound } : { network: 'udp', action: 'reject' });
  return out;
}

/**
 * Servers saved by older versions were parsed with fewer fields (gRPC service name, early data, plugins, …).
 * Re-parse the original share link at connect time so existing users get every fix without re-importing.
 * Identity fields (id, name, group, ping) stay as the user has them.
 */
function refreshFromLink(server) {
  if (!server || typeof server.originalLink !== 'string' || !server.originalLink) return server;
  try {
    const fresh = require('./v2rayParser').parseLink(server.originalLink, server.group);
    if (!fresh || fresh.protocol !== String(server.protocol || '').toLowerCase()) return server;
    return { ...server, ...fresh, id: server.id, tag: server.tag, group: server.group, latency: server.latency, latencyText: server.latencyText, latencyColor: server.latencyColor };
  } catch (e) {
    return server;
  }
}

class CoreManager {
  constructor(appDir) {
    this.appDir = appDir;
    this.coreDir = pathHelper.getCoreDir();
    this.coreExe = path.join(this.coreDir, pathHelper.exeName('sing-box'));
    this.xrayExe = path.join(this.coreDir, pathHelper.exeName('xray'));
    // Per-session secret for the local Clash API so other local processes / web pages can't control the core
    this.apiSecret = crypto.randomBytes(24).toString('hex');
    this.userStopping = false;
    this.reconnectAttempts = 0;
    this.lastSettings = null;
    this.runtimeDir = pathHelper.getRuntimeDir();
    this.configPath = path.join(this.runtimeDir, 'active_config.json');
    this.servicePath = path.join(this.runtimeDir, 'active_service.json');
    this.xrayConfigPath = path.join(this.runtimeDir, 'active_xray_config.json');

    this.process = null;
    this.tunProcess = null; // sing-box TUN front-end when an Xray-only config runs in TUN mode
    this.tunConfigPath = path.join(this.runtimeDir, 'active_tun_frontend.json');
    this.logFilePath = path.join(this.runtimeDir, 'core.log');
    this.elevatedCache = null;
    this.isRunning = false;
    this.activeCore = 'singbox'; // 'singbox' | 'xray'
    this.currentServer = null;
    this.currentMode = 'system';
    this.logs = [];
    this.onLogCallback = null;
    this.onStateChangeCallback = null;
  }

  setCallbacks(onLog, onStateChange) {
    this.onLogCallback = onLog;
    this.onStateChangeCallback = onStateChange;
  }

  addLog(msg) {
    // strip terminal colour codes and sing-box's own timestamp prefix (we add our own time)
    msg = String(msg)
      .replace(/\x1b\[[0-9;]*m/g, '')
      .replace(/^[+-]\d{4} \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /, '');
    const time = new Date().toTimeString().split(' ')[0];
    const line = `[${time}] ${msg}`;
    this.logs.push(line);
    if (this.logs.length > 1000) this.logs.shift();
    // same lines on disk (run/core.log) so a failed connection can be diagnosed after the fact
    // (per-connection chatter is skipped there; errors and our own messages are kept)
    if (!/inbound (packet )?connection|inbound DNS packet|found process|outbound (packet )?connection to|failed to search process/.test(msg)) {
      // buffered: an error storm must not turn into one synchronous disk write per line on the main thread
      this.logQueue = this.logQueue || [];
      if (this.logQueue.length < 2000) this.logQueue.push(line);
      if (!this.logFlushTimer) {
        this.logFlushTimer = setTimeout(() => {
          const chunk = this.logQueue.join('\n') + '\n';
          this.logQueue = [];
          this.logFlushTimer = null;
          fs.appendFile(this.logFilePath, chunk, () => {});
        }, 500);
      }
    }
    if (this.onLogCallback) {
      this.onLogCallback(line);
    }
  }

  isElevated() {
    if (process.platform !== 'win32') {
      return typeof process.getuid === 'function' && process.getuid() === 0;
    }
    // Elevation can't change while the process runs: check once (net session blocks the main thread ~0.5s)
    if (this.elevatedCache !== null) return this.elevatedCache;
    try {
      execFileSync('net', ['session'], { stdio: 'ignore', windowsHide: true, timeout: 5000 });
      this.elevatedCache = true;
    } catch (e) {
      this.elevatedCache = false;
    }
    return this.elevatedCache;
  }

  getCoreVersions() {
    let singboxVersion = tr('unknown');
    let xrayVersion = tr('unknown');

    // 1. Detect Sing-box version
    try {
      if (fs.existsSync(this.coreExe)) {
        let out = '';
        try {
          out = execFileSync(this.coreExe, ['version'], {
            encoding: 'utf8',
            timeout: 3000,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe']
          });
        } catch (e) {
          out = (e.stdout || '') + ' ' + (e.stderr || '');
          if (!/sing-box\s+version/i.test(out)) {
            try {
              const dummyCfg = path.join(os.tmpdir(), 'sb_ver_cfg.json');
              const dummySvc = path.join(os.tmpdir(), 'sb_ver_svc.json');
              fs.writeFileSync(dummyCfg, '{}', 'utf-8');
              fs.writeFileSync(dummySvc, JSON.stringify({ core_path: dummyCfg }), 'utf-8');
              out = execFileSync(this.coreExe, ['-s', dummySvc, 'version'], {
                encoding: 'utf8',
                timeout: 3000,
                windowsHide: true,
                stdio: ['ignore', 'pipe', 'pipe']
              });
            } catch (e2) {
              out = (e2.stdout || '') + ' ' + (e2.stderr || '');
            }
          }
        }
        const match = out.match(/sing-box\s+version\s+([v\d\.]+)/i);
        if (match) {
          singboxVersion = 'v' + match[1].replace(/^v/, '');
        }
      }
    } catch (e) {
      singboxVersion = tr('checkError');
    }

    // 2. Detect Xray version
    try {
      if (fs.existsSync(this.xrayExe)) {
        let out = '';
        try {
          out = execFileSync(this.xrayExe, ['version'], {
            encoding: 'utf8',
            timeout: 3000,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe']
          });
        } catch (e) {
          out = (e.stdout || '') + ' ' + (e.stderr || '');
        }
        const match = out.match(/Xray\s+([v\d\.]+)/i);
        if (match) {
          xrayVersion = 'v' + match[1].replace(/^v/, '');
        }
      }
    } catch (e) {
      xrayVersion = tr('checkError');
    }

    return { singbox: singboxVersion, xray: xrayVersion };
  }

  checkConflicts() {
    if (process.platform !== 'win32') return [];
    try {
      const out = execFileSync('tasklist', [], { encoding: 'utf8', windowsHide: true, timeout: 8000 });
      const list = [];
      if (/karingService\.exe|karing\.exe/i.test(out)) list.push('Karing');
      if (/v2rayN\.exe/i.test(out)) list.push('v2rayN');
      if (/nekoray\.exe/i.test(out)) list.push('Nekoray');
      if (/clash-verge/i.test(out)) list.push('Clash Verge');
      return list;
    } catch (e) {
      return [];
    }
  }

  buildConfig(server, settings, forceSystemMode = false) {
    const mixedPort = settings.mixedPort || 20808;
    const clashApiPort = settings.clashApiPort || 20809;
    const proto = (server.protocol || 'vless').toLowerCase();
    // SSH Direct / WireGuard always run as a full TUN tunnel (no system-proxy or per-app variant)
    const fullTunnel = proto === 'ssh' || proto === 'wireguard';
    const mode = fullTunnel ? 'tun' : (forceSystemMode ? 'system' : (settings.mode || 'system'));
    const bypassIran = !!settings.bypassIran;
    const sshLink = proto === 'ssh' && settings._ssh ? settings._ssh : null;

    const inbounds = [
      {
        type: 'mixed',
        tag: 'mixed-in',
        listen: '127.0.0.1',
        listen_port: mixedPort
      }
    ];

    if (mode === 'tun') {
      inbounds.push({
        type: 'tun',
        tag: 'tun-in',
        ...(process.platform === 'win32' ? { interface_name: 'InfinixClient TUN' } : {}),
        address: [
          '172.19.0.1/30',
          'fdfe:dcba:9876::1/126'
        ],
        mtu: 1500,
        auto_route: true,
        strict_route: true,
        stack: 'gvisor',
        endpoint_independent_nat: true,
        platform: {
          http_proxy: {
            enabled: true,
            server: '127.0.0.1',
            server_port: mixedPort
          }
        }
      });
    }

    const endpoints = [];
    const outbounds = [{ type: 'direct', tag: 'direct-out' }];
    if (proto === 'wireguard') endpoints.push(this.buildWireguardEndpoint(server)); // sing-box 1.11+: WireGuard is an endpoint
    else if (proto === 'ssh' && sshLink) {
      // TCP → our SSH client (password + keyboard-interactive) via its loopback SOCKS5 front
      outbounds.unshift({ type: 'socks', tag: 'proxy-out', server: '127.0.0.1', server_port: sshLink.socksPort, version: '5', network: 'tcp' });
    } else outbounds.unshift(this.buildOutbound(server));
    let udpOutbound = 'proxy-out';
    if (proto === 'ssh') {
      udpOutbound = null;
      if (sshLink && sshLink.bridgePort) {
        // UDP → local UDPGW bridge (SOCKS5 UDP) → SSH channel → server's badvpn-udpgw
        outbounds.push({ type: 'socks', tag: 'udpgw-out', server: '127.0.0.1', server_port: sshLink.bridgePort, version: '5', network: 'udp' });
        udpOutbound = 'udpgw-out';
      }
    }

    // Priority-based zero-leak routing rules:
    // 1. Sniff all inbounds (TUN and mixed) to identify domain names & protocols
    // 2. Hijack all DNS queries (protocol dns and UDP/TCP port 53)
    // 3. Block IPv6 outbound completely (prevents Iranian IPv6 bypass & leaks)
    // 4. Force WebRTC / STUN traffic through proxy-out (prevents WebRTC Iran IP leak)
    const rules = [
      // the SSH client's own connection to the server leaves directly (it runs in this app, behind the TUN)
      ...(sshLink && sshLink.serverIps.length ? [{ ip_cidr: sshLink.serverIps.map((ip) => `${ip}/32`), port: server.serverPort, network: 'tcp', outbound: 'direct-out' }] : []),
      { action: 'sniff' },
      { protocol: 'dns', action: 'hijack-dns' },
      { port: 53, action: 'hijack-dns' },
      { ip_version: 6, action: 'reject' }
    ];

    const route = {
      auto_detect_interface: true,
      find_process: true, // process info on every connection → per-app traffic cards (Clash API metadata.processPath)
      default_domain_resolver: 'dns-direct',
      rules
    };

    // Rule sets for Iran bypass
    const rulesDir = path.join(this.coreDir, 'rules');
    const geoipIr = path.join(rulesDir, 'geoip', 'ir.srs');
    const geositeIr = path.join(rulesDir, 'geosite', 'ir.srs');
    const ruleSets = [];
    const irTags = [];

    if (fs.existsSync(geositeIr)) {
      ruleSets.push({
        tag: 'geosite-ir',
        type: 'local',
        format: 'binary',
        path: geositeIr
      });
      irTags.push('geosite-ir');
    }

    if (fs.existsSync(geoipIr)) {
      ruleSets.push({
        tag: 'geoip-ir',
        type: 'local',
        format: 'binary',
        path: geoipIr
      });
      irTags.push('geoip-ir');
    }

    if (ruleSets.length > 0) {
      route.rule_set = ruleSets;
    }

    // DNS configuration with zero leak protection:
    const dnsRules = [];

    // If proxy server is a domain name, resolve it using direct DNS
    if (server.server && net.isIP(server.server) === 0) {
      dnsRules.push({
        domain: [server.server],
        server: 'dns-direct'
      });
    }

    // Only route Iranian domains to direct DNS if bypassIran is explicitly enabled
    if (bypassIran) {
      dnsRules.push({
        domain_suffix: [
          '.ir',
          'digikala.com',
          'aparat.com',
          'filimo.com',
          'varzesh3.com',
          'telewebion.com',
          'sheypoor.com',
          'torob.com',
          'eitaa.com',
          'bale.ai',
          'divar.ir',
          'snapp.ir',
          'tapsi.ir',
          'rubika.ir',
          'cafebazaar.ir'
        ],
        server: 'dns-direct'
      });
      if (irTags.includes('geosite-ir')) {
        dnsRules.push({
          rule_set: ['geosite-ir'],
          server: 'dns-direct'
        });
      }
    }

    if (mode === 'perApp') {
      // Per-App Mode: Route ONLY selected processes to proxy, rest direct
      const proxiedApps = (settings.proxiedApps || [])
        .map((a) => path.basename(a.trim()))
        .filter((a) => a.length > 0);

      if (proxiedApps.length > 0) {
        if (process.platform === 'darwin') {
          // macOS: match the .app bundle path so helper processes (e.g. "Google Chrome Helper") are covered too
          const esc = (n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const regexes = proxiedApps.map((n) => `/${esc(n)}\\.app/`);
          // Safari's traffic comes from the system WebKit networking process, not from Safari.app
          if (proxiedApps.some((n) => n.toLowerCase() === 'safari')) regexes.push('/com\\.apple\\.WebKit\\.Networking');
          rules.push({
            process_path_regex: regexes,
            outbound: 'proxy-out'
          });
        } else {
          rules.push({
            process_name: proxiedApps,
            outbound: 'proxy-out'
          });
        }
      }

      rules.push({
        outbound: 'direct-out'
      });
    } else {
      // System Tunnel or TUN mode:
      // Private LAN IPs (after DNS hijack) go direct for local LAN sharing
      rules.push({
        ip_is_private: true,
        outbound: 'direct-out'
      });

      // Zero-leak rule: every non-LAN UDP packet (WebRTC/STUN/TURN, QUIC, games, VoIP) goes through
      // the client, even to Iranian IPs, so WebRTC and leak tests always show the client IP.
      // Bypass Iran (when the user turns it on) is applied to TCP only. QUIC to Iranian sites is rejected
      // so browsers fall back to TCP and open those sites direct at full speed.
      rules.push(...udpLeakGuardRules(bypassIran, irTags, udpOutbound));
      if (bypassIran) {
        rules.push({ network: 'tcp', domain_suffix: IRAN_SUFFIXES, outbound: 'direct-out' });
        if (irTags.length > 0) rules.push({ network: 'tcp', rule_set: irTags, outbound: 'direct-out' });
      }

      // Default: ALL traffic is routed to the client proxy (Zero IP Leak)
      rules.push({
        outbound: 'proxy-out'
      });
    }

    return {
      log: {
        level: 'info',
        timestamp: true
      },
      dns: {
        servers: [
          {
            // DNS-over-HTTPS on 443 through the tunnel: SSH / proxy servers that only forward web ports would
            // silently drop TCP 53 ("connected but nothing opens"); DoH is also not rewritten by DPI.
            tag: 'dns-remote',
            type: 'https',
            server: '1.1.1.1',
            server_port: 443,
            path: '/dns-query',
            detour: 'proxy-out'
          },
          {
            tag: 'dns-remote-fallback',
            type: 'tcp',
            server: '1.1.1.1',
            server_port: 53,
            detour: 'proxy-out'
          },
          {
            tag: 'dns-direct',
            type: 'local'
          }
        ],
        rules: dnsRules,
        final: 'dns-remote',
        strategy: 'ipv4_only'
      },
      inbounds,
      outbounds,
      ...(endpoints.length ? { endpoints } : {}),
      route,
      experimental: {
        clash_api: {
          external_controller: `127.0.0.1:${clashApiPort}`,
          secret: this.apiSecret
        }
      }
    };
  }

  buildWireguardEndpoint(server) {
    const peer = {
      // an IP here makes sing-box use a "connected" IPv4 UDP socket; with a domain it opens a dual-stack [::]
      // socket, which fails on Windows networks without IPv6 ("listen udp6 … invalid argument") → no handshake
      address: server.wgPeerAddress || server.server,
      port: server.serverPort || 51820,
      public_key: server.wgPublicKey,
      allowed_ips: ['0.0.0.0/0', '::/0']
    };
    if (server.wgPreSharedKey) peer.pre_shared_key = server.wgPreSharedKey;
    if (server.wgKeepalive) peer.persistent_keepalive_interval = server.wgKeepalive;
    if (Array.isArray(server.wgReserved) && server.wgReserved.length === 3) peer.reserved = server.wgReserved;
    return {
      type: 'wireguard',
      tag: 'proxy-out',
      system: false,
      mtu: server.wgMtu || 1280,
      address: server.wgAddresses,
      private_key: server.wgPrivateKey,
      peers: [peer]
    };
  }

  buildOutbound(server) {
    const proto = (server.protocol || 'vless').toLowerCase();
    const ob = {
      tag: 'proxy-out',
      type: proto,
      server: server.server,
      server_port: server.serverPort || 443
    };
    const alpnOf = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim()).filter(Boolean);
    const tlsOf = (forceTls) => {
      const sec = String(server.security || '').toLowerCase();
      if (!forceTls && sec !== 'tls' && sec !== 'reality') return null;
      const tls = {
        enabled: true,
        server_name: server.sni || server.server,
        insecure: !!server.allowInsecure
      };
      if (server.fp && server.fp !== 'none') tls.utls = { enabled: true, fingerprint: server.fp };
      const alpn = alpnOf(server.alpn);
      if (alpn.length > 0) tls.alpn = alpn;
      if (sec === 'reality') {
        tls.reality = { enabled: true, public_key: server.pbk || '', short_id: server.sid || '' };
        if (!tls.utls) tls.utls = { enabled: true, fingerprint: 'chrome' };
        tls.insecure = false;
      }
      return tls;
    };
    const transportOf = () => {
      const transport = String(server.transportType || 'tcp').toLowerCase();
      const host = server.wsHost || server.xhttpHost || '';
      if (transport === 'ws') {
        // "/path?ed=2048" (v2rayN early-data form) → sing-box early data on Sec-WebSocket-Protocol
        let p = server.wsPath || '/';
        const t = { type: 'ws' };
        const m = p.match(/[?&]ed=(\d+)/);
        if (m) {
          t.max_early_data = parseInt(m[1], 10) || 0;
          t.early_data_header_name = 'Sec-WebSocket-Protocol';
          p = p.replace(/([?&])ed=\d+&?/, '$1').replace(/[?&]$/, '');
        }
        t.path = p || '/';
        if (host) t.headers = { Host: host };
        return t;
      }
      if (transport === 'httpupgrade') {
        const t = { type: 'httpupgrade', path: server.wsPath || server.xhttpPath || '/' };
        if (host) t.host = host;
        return t;
      }
      if (transport === 'grpc') return { type: 'grpc', service_name: server.grpcServiceName || '' };
      if (transport === 'http' || transport === 'h2') {
        const t = { type: 'http', path: server.wsPath || '/' };
        const hosts = host.split(',').map((x) => x.trim()).filter(Boolean);
        if (hosts.length > 0) t.host = hosts;
        return t;
      }
      if (transport === 'quic') return { type: 'quic' };
      if (transport === 'tcp' && server.headerType === 'http') {
        return {
          type: 'http',
          method: 'GET',
          path: server.wsPath || '/',
          headers: { Host: (host || server.server).split(',').map((x) => x.trim()).filter(Boolean) }
        };
      }
      return null;
    };

    if (proto === 'vless' || proto === 'vmess' || proto === 'trojan') {
      if (proto === 'trojan') {
        ob.password = server.password || server.uuid;
      } else {
        ob.uuid = server.uuid;
        ob.packet_encoding = 'xudp';
      }
      if (proto === 'vless' && server.flow) ob.flow = server.flow;
      if (proto === 'vmess') {
        const c = String(server.vmessCipher || 'auto').toLowerCase();
        ob.security = ['auto', 'none', 'zero', 'aes-128-gcm', 'chacha20-poly1305', 'aes-128-ctr'].includes(c) ? c : 'auto';
        ob.alter_id = server.alterId || 0;
      }
      // Trojan without an explicit "security=none" is always TLS
      const tls = tlsOf(proto === 'trojan' && String(server.security || 'tls').toLowerCase() !== 'none');
      if (tls) ob.tls = tls;
      const transport = transportOf();
      if (transport) ob.transport = transport;
    } else if (proto === 'shadowsocks') {
      ob.method = server.ssMethod || 'aes-256-gcm';
      ob.password = server.password;
      if (server.ssPlugin) {
        ob.plugin = server.ssPlugin;
        if (server.ssPluginOpts) ob.plugin_opts = server.ssPluginOpts;
      }
    } else if (proto === 'hysteria2') {
      ob.password = server.password;
      const tls = tlsOf(true);
      delete tls.utls; // QUIC: uTLS does not apply
      ob.tls = tls;
      if (server.hopPorts) {
        const ports = String(server.hopPorts).split(',').map((x) => x.trim().replace('-', ':')).filter((x) => /^\d+(:\d+)?$/.test(x));
        if (ports.length > 0) {
          ob.server_ports = ports.map((x) => (x.includes(':') ? x : `${x}:${x}`));
          delete ob.server_port;
        }
      }
      if (server.upMbps) ob.up_mbps = server.upMbps;
      if (server.downMbps) ob.down_mbps = server.downMbps;
      if (server.obfsType) {
        ob.obfs = { type: server.obfsType, password: server.obfsPassword || '' };
      }
    } else if (proto === 'ssh') {
      ob.user = server.sshUser || '';
      if (server.sshPassword) ob.password = server.sshPassword;
    } else if (proto === 'tuic') {
      ob.uuid = server.uuid;
      ob.password = server.password || '';
      ob.congestion_control = server.congestionControl || 'bbr';
      ob.udp_relay_mode = server.udpRelayMode === 'quic' ? 'quic' : 'native';
      const tls = tlsOf(true);
      delete tls.utls;
      if (!tls.alpn) tls.alpn = ['h3'];
      ob.tls = tls;
    }

    return ob;
  }


  /**
   * TUN mode for configs only Xray can carry (ML-KEM VLESS encryption, xhttp, TCP-HTTP header, HTTPUpgrade, pcs):
   * sing-box owns the Wintun adapter (auto_route + strict_route) and hands every TCP/UDP flow to Xray's local
   * SOCKS5 inbound. Without this, "TUN" silently fell back to the system proxy and WebRTC/UDP (STUN) leaked the
   * real IP. Xray's own connections to the client server are sent direct (by process and by server IP) so they
   * never loop back into the tunnel.
   */
  buildTunFrontendConfig(server, settings, serverIps = []) {
    const mixedPort = settings.mixedPort || 20808;
    const socksPort = mixedPort - 1;
    const clashApiPort = settings.clashApiPort || 20809;
    const bypassIran = !!settings.bypassIran;
    const xrayName = path.basename(this.xrayExe);

    const rules = [
      { action: 'sniff' },
      { protocol: 'dns', action: 'hijack-dns' },
      { port: 53, action: 'hijack-dns' },
      // Xray's own sockets (server connection) bypass the tunnel → no routing loop
      { process_name: [xrayName], outbound: 'direct-out' }
    ];
    const v4 = serverIps.filter((ip) => net.isIPv4(ip));
    if (v4.length > 0) rules.push({ ip_cidr: v4.map((ip) => `${ip}/32`), outbound: 'direct-out' });
    rules.push({ ip_version: 6, action: 'reject' });
    rules.push({ ip_is_private: true, outbound: 'direct-out' });

    const rulesDir = path.join(this.coreDir, 'rules');
    const ruleSets = [];
    const irTags = [];
    for (const [tag, rel] of [['geosite-ir', ['geosite', 'ir.srs']], ['geoip-ir', ['geoip', 'ir.srs']]]) {
      const file = path.join(rulesDir, ...rel);
      if (fs.existsSync(file)) {
        ruleSets.push({ tag, type: 'local', format: 'binary', path: file });
        irTags.push(tag);
      }
    }
    const dnsRules = [];
    if (server.server && net.isIP(server.server) === 0) dnsRules.push({ domain: [server.server], server: 'dns-direct' });
    // All UDP (WebRTC/STUN, QUIC) through the client even with bypass on; bypass is TCP-only
    rules.push(...udpLeakGuardRules(bypassIran, irTags));
    if (bypassIran) {
      rules.push({ network: 'tcp', domain_suffix: IRAN_SUFFIXES, outbound: 'direct-out' });
      if (irTags.length > 0) rules.push({ network: 'tcp', rule_set: irTags, outbound: 'direct-out' });
      dnsRules.push({ domain_suffix: IRAN_SUFFIXES, server: 'dns-direct' });
      if (irTags.includes('geosite-ir')) dnsRules.push({ rule_set: ['geosite-ir'], server: 'dns-direct' });
    }

    const route = { auto_detect_interface: true, find_process: true, default_domain_resolver: 'dns-direct', rules, final: 'proxy-out' };
    if (ruleSets.length > 0) route.rule_set = ruleSets;

    return {
      log: { level: 'warn', timestamp: true },
      dns: {
        servers: [
          { tag: 'dns-remote', type: 'https', server: '1.1.1.1', server_port: 443, path: '/dns-query', detour: 'proxy-out' },
          { tag: 'dns-direct', type: 'local' }
        ],
        rules: dnsRules,
        final: 'dns-remote',
        strategy: 'ipv4_only'
      },
      inbounds: [
        {
          type: 'tun',
          tag: 'tun-in',
          ...(process.platform === 'win32' ? { interface_name: 'InfinixClient TUN' } : {}),
          address: ['172.19.0.1/30', 'fdfe:dcba:9876::1/126'],
          mtu: 1500,
          auto_route: true,
          strict_route: true,
          stack: 'gvisor',
          endpoint_independent_nat: true
        }
      ],
      outbounds: [
        { type: 'socks', tag: 'proxy-out', server: '127.0.0.1', server_port: socksPort, version: '5' },
        { type: 'direct', tag: 'direct-out' }
      ],
      route,
      experimental: { clash_api: { external_controller: `127.0.0.1:${clashApiPort}`, secret: this.apiSecret } }
    };
  }

  /** Resolve the client server's IPv4 addresses before the tunnel exists (avoids a DNS loop through TUN). */
  async resolveServerIps(host) {
    if (!host) return [];
    if (net.isIP(host)) return [host];
    try {
      const res = await dns.promises.lookup(host, { all: true, family: 4 });
      return [...new Set(res.map((r) => r.address))];
    } catch (e) {
      return [];
    }
  }

  /** Starts the sing-box TUN front-end that feeds Xray. Throws a user-facing error on failure. */
  async startTunFrontend(server, settings, serverIps) {
    if (!fs.existsSync(this.coreExe)) throw msgErr('coreBinaryMissing', { path: this.coreExe });
    const cfg = this.buildTunFrontendConfig(server, settings, serverIps);
    fs.writeFileSync(this.tunConfigPath, JSON.stringify(cfg, null, 2), { encoding: 'utf-8', mode: 0o600 });
    let wintunError = false;
    const proc = spawn(this.coreExe, ['run', '-c', this.tunConfigPath, '-D', this.coreDir], {
      cwd: this.coreDir,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    this.tunProcess = proc;
    const onData = (data) => {
      const text = data.toString('utf-8');
      if (text.includes('Access is denied') || text.includes('wintun')) wintunError = true;
      text.split('\n').forEach((l) => l.trim() && this.addLog(`[TUN] ${l.trim()}`));
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('close', (code) => {
      if (this.tunProcess !== proc) return; // we stopped it ourselves
      this.tunProcess = null;
      this.addLog(`[INFINIX Client] TUN adapter stopped (code ${code}).`);
      // Tunnel gone: take Xray down too so the normal exit path (kill switch / reconnect) runs once
      const x = this.process;
      if (x && x.exitCode === null) {
        try {
          x.kill('SIGTERM');
        } catch (e) {}
      }
    });

    const ready = await this.waitForPort(settings.clashApiPort || 20809, 5000, proc);
    if (!ready || proc.exitCode !== null) {
      this.tunProcess = null;
      try {
        proc.kill('SIGTERM');
      } catch (e) {}
      if (wintunError) {
        const conflicts = this.checkConflicts();
        if (conflicts.length > 0) {
          throw msgErr('wintunLocked', { apps: conflicts.join(', ') });
        }
      }
      if (!this.isElevated()) {
        throw msgErr('tunNeedsAdmin');
      }
      throw msgErr('tunStartFailed');
    }
    this.addLog('[INFINIX Client] ✅ TUN mode active for the Xray core: all TCP/UDP traffic (including WebRTC) goes through the client.');
  }

  /**
   * Non-blocking end-to-end check through the local proxy: tells the user in the log whether the server
   * actually carries traffic (an open local port only proves the core started).
   */
  probeTunnel(mixedPort) {
    const req = http.request(
      { host: '127.0.0.1', port: mixedPort, method: 'GET', path: 'http://cp.cloudflare.com/generate_204', headers: { Host: 'cp.cloudflare.com' }, timeout: 10000 },
      (res) => {
        res.resume();
        if (res.statusCode === 204 || res.statusCode === 200) this.addLog('[INFINIX Client] ✅ Connectivity test passed: the server forwards traffic.');
        else this.addLog(`[INFINIX Client] ⚠️ Connectivity test returned an unusual response (code ${res.statusCode}).`);
      }
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => this.addLog(`[INFINIX Client] ⚠️ The server did not answer the connectivity test (${e.message}). If the internet does not work, try another server.`));
    req.end();
  }

  async start(server, settings, { isReconnect = false } = {}) {
    await this.stop({ keepProxy: isReconnect });
    if (!isReconnect) {
      try {
        // one file across connections (so SSH and WireGuard attempts can be compared), capped at ~1 MB
        let big = false;
        try {
          big = fs.statSync(this.logFilePath).size > 1024 * 1024;
        } catch (e) {}
        const head = `\n=== ${new Date().toISOString()} ${server ? `${server.protocol} ${server.tag}` : ''} ===\n`;
        if (big) fs.writeFileSync(this.logFilePath, head, { mode: 0o600 });
        else fs.appendFileSync(this.logFilePath, head);
      } catch (e) {}
    }
    this.userStopping = false;

    if (!server) {
      throw msgErr('noServerSelected');
    }

    server = refreshFromLink(server);
    const proto = (server.protocol || 'vless').toLowerCase();
    const fullTunnel = proto === 'ssh' || proto === 'wireguard';
    if (fullTunnel) {
      // own protocol, own engine: sing-box TUN only (kill switch + Iran bypass still apply)
      settings = { ...settings, mode: 'tun', coreType: proto === 'wireguard' ? 'xray' : 'singbox' };
      delete settings._ssh;
    }
    this.lastSettings = settings;
    if (!isReconnect) this.reconnectAttempts = 0;
    const transportType = (server.transportType || '').toLowerCase();
    const isXhttp = transportType === 'xhttp' || transportType === 'splithttp';
    const isTcpHttp = transportType === 'tcp' && server.headerType === 'http';
    const isHttpUpgrade = transportType === 'httpupgrade';

    let hasValidMlKem = false;
    if (typeof server.encryption === 'string') {
      const enc = server.encryption.trim();
      if (enc.toLowerCase().startsWith('mlkem') && enc.includes('.')) {
        hasValidMlKem = true;
      }
    }

    const hasPcs = Boolean(server.pcs && String(server.pcs).trim());
    const unencryptedVless = proto === 'vless' && server.security === 'none' && !hasValidMlKem;
    let coreType = (settings.coreType || 'singbox').toLowerCase();
    // Protocols / transports only one core implements
    const singboxOnly = proto === 'ssh' || proto === 'hysteria2' || proto === 'tuic' || Boolean(server.ssPlugin) ||
      transportType === 'http' || transportType === 'h2' || transportType === 'quic';
    const isKcp = transportType === 'kcp' || transportType === 'mkcp';
    if (proto === 'wireguard') {
      // WireGuard runs in Xray behind the sing-box TUN front-end (see XrayConfigBuilder.buildOutbound)
      coreType = 'xray';
    } else if (singboxOnly) {
      coreType = 'singbox';
    } else if (isXhttp || isKcp || hasValidMlKem || hasPcs || ((isTcpHttp || isHttpUpgrade) && !unencryptedVless)) {
      coreType = 'xray';
      const feature = hasPcs ? 'TLS Cert Pinning' : (isKcp ? 'mKCP' : (isTcpHttp ? 'TCP-HTTP' : (isHttpUpgrade ? 'HTTPUpgrade' : (hasValidMlKem ? 'ML-KEM Post-Quantum' : 'xhttp'))));
      this.addLog(`[INFINIX Client] ⚡ Advanced protocol (${feature}) detected; using the Xray engine.`);
    } else if (coreType === 'xray' && unencryptedVless) {
      // Xray prohibits public unencrypted VLESS without TLS or encryption. Sing-box handles it cleanly.
      coreType = 'singbox';
      this.addLog('[INFINIX Client] VLESS without TLS: connecting with the sing-box engine to avoid the Xray restriction.');
    }
    this.activeCore = coreType;

    // === 1. XRAY CORE LAUNCH ===
    if (coreType === 'xray') {
      if (!fs.existsSync(this.xrayExe)) {
        throw msgErr('coreBinaryMissing', { path: this.xrayExe });
      }

      const mixedPort = settings.mixedPort || 20808;
      const wantTun = settings.mode === 'tun';
      let xrayServer = server;
      let serverIps = [];
      if (wantTun) {
        // Resolve before the tunnel exists and give Xray the IP, so its server connection needs no DNS through TUN.
        // The original domain stays in SNI / Host headers.
        serverIps = await this.resolveServerIps(server.server);
        if (serverIps.length > 0 && net.isIP(server.server) === 0) {
          const transport = String(server.transportType || '').toLowerCase();
          xrayServer = { ...server, server: serverIps[0], sni: server.sni || server.server };
          if ((transport === 'ws' || transport === 'httpupgrade') && !server.wsHost) xrayServer.wsHost = server.server;
          if ((transport === 'xhttp' || transport === 'splithttp') && !server.xhttpHost && !server.wsHost) xrayServer.xhttpHost = server.server;
        }
      }
      const xrayConfigObj = XrayConfigBuilder.build(xrayServer, settings, this.coreDir);
      fs.writeFileSync(this.xrayConfigPath, JSON.stringify(xrayConfigObj, null, 2), { encoding: 'utf-8', mode: 0o600 });

      this.addLog(`[INFINIX Client] Starting ${server.tag} (${server.protocol.toUpperCase()}) with [Xray-core]...`);

      this.process = spawn(this.xrayExe, ['run', '-config', this.xrayConfigPath], {
        cwd: this.coreDir,
        env: {
          ...process.env,
          XRAY_LOCATION_ASSET: this.coreDir
        },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });

      this.process.stdout.on('data', (data) => {
        const lines = data.toString('utf-8').split('\n');
        lines.forEach((l) => {
          if (l.trim()) this.addLog(l.trim());
        });
      });

      this.process.stderr.on('data', (data) => {
        const lines = data.toString('utf-8').split('\n');
        lines.forEach((l) => {
          if (l.trim()) this.addLog(`[ERR] ${l.trim()}`);
        });
      });

      const proc = this.process;
      proc.on('close', (code) => {
        if (this.process !== proc) return; // stale process from a previous session
        this.addLog(`[INFINIX Client] Xray core stopped (code ${code}).`);
        this.handleExit(code);
      });

      const ready = await this.waitForPort(mixedPort, 3500);
      if (!ready || (this.process && this.process.exitCode !== null)) {
        await this.stop({ keepProxy: true }); // kill a half-started core; proxy is not enabled yet
        if (!isReconnect) this.currentServer = null;
        throw msgErr('xrayStopped');
      }

      if (wantTun) {
        try {
          await this.startTunFrontend(server, settings, serverIps);
        } catch (err) {
          await this.stop({ keepProxy: true });
          if (!isReconnect) this.currentServer = null;
          this.addLog(`[INFINIX Client] ❌ ${err.message}`);
          throw err;
        }
      }

      this.isRunning = true;
      this.currentServer = server;
      this.currentMode = settings.mode || 'system';

      await systemProxy.enable('127.0.0.1', mixedPort, !!settings.bypassIran);
      if (settings.bypassIran) {
        this.addLog('[INFINIX Client] 🇮🇷 Bypass Iran is active with the Xray core.');
      } else {
        this.addLog('[INFINIX Client] 🌐 All traffic and domains (including Iran) go through Xray.');
      }

      let statusDesc = tr('statusConnectedVia', { mode: tr('modeXray') });
      if (this.currentMode === 'tun') {
        statusDesc = tr('statusConnectedVia', { mode: `${tr('modeTun')} · Xray` });
      } else if (this.currentMode === 'perApp') {
        const pApps = (settings.proxiedApps || []).map((a) => path.basename(a.trim())).filter((a) => a.length > 0);
        this.addLog(`[INFINIX Client] 🎯 Per-app mode active in Xray (${pApps.length} apps covered). Other apps connect directly.`);
        statusDesc = tr('statusConnectedVia', { mode: `${tr('modePerApp')} · Xray` });
      } else {
        this.addLog(`[INFINIX Client] Windows system proxy enabled (127.0.0.1:${mixedPort})`);
      }

      this.probeTunnel(mixedPort);
      if (this.onStateChangeCallback) {
        this.onStateChangeCallback(true, statusDesc);
      }

      return true;
    }

    // === 2. SING-BOX CORE LAUNCH ===
    if (!fs.existsSync(this.coreExe)) {
      throw msgErr('coreBinaryMissing', { path: this.coreExe });
    }

    if (proto === 'wireguard' && net.isIP(server.server) === 0) {
      const ips = await this.resolveServerIps(server.server);
      if (!ips.length) throw msgErr('wgHostNotFound', { host: server.server });
      server = { ...server, wgPeerAddress: ips[0] };
      this.addLog(`[INFINIX Client] WireGuard server: ${server.server} → ${ips[0]}`);
    }

    if (proto === 'ssh') {
      // resolve before the tunnel exists: the SSH client then connects by IP, which the TUN sends direct
      const serverIps = await this.resolveServerIps(server.server);
      if (!serverIps.length) throw msgErr('sshHostNotFound', { host: server.server });
      this.sshTunnel = new SshTunnel({
        host: serverIps[0],
        port: server.serverPort,
        username: server.sshUser,
        password: server.sshPassword,
        hostKey: server.sshHostKey || '',
        // first connection: remember the server's key (trust on first use); later a different key is refused
        onHostKey: (fp) => {
          if (!server.sshHostKey && this.onSshHostKey) this.onSshHostKey(server.id, fp);
          server.sshHostKey = fp;
        },
        log: (l) => this.addLog(l)
      });
      const socksPort = await this.sshTunnel.start();
      let bridgePort = 0;
      if (server.udpgwPort) {
        const tunnel = this.sshTunnel;
        this.udpgwBridge = new UdpgwBridge({ openStream: (h, p) => tunnel.openTcp(h, p), udpgwPort: server.udpgwPort, log: (l) => this.addLog(l) });
        bridgePort = await this.udpgwBridge.start();
        this.addLog(`[INFINIX Client] UDP goes through the server's UDPGW (port ${server.udpgwPort}).`);
      } else {
        this.addLog('[INFINIX Client] ⚠️ No UDPGW port set: UDP traffic (calls, games) is blocked so your IP cannot leak.');
      }
      settings = { ...settings, _ssh: { socksPort, bridgePort, serverIps } };
    }

    const tryLaunch = async (forceSystem) => {
      const configObj = this.buildConfig(server, settings, forceSystem);
      fs.writeFileSync(this.configPath, JSON.stringify(configObj, null, 2), { encoding: 'utf-8', mode: 0o600 });

      const serviceObj = {
        control_port: settings.clashApiPort || 20809,
        core_path: this.configPath,
        work_dir: this.coreDir
      };
      fs.writeFileSync(this.servicePath, JSON.stringify(serviceObj, null, 2), { encoding: 'utf-8', mode: 0o600 });

      const effectiveMode = forceSystem ? 'system' : settings.mode;
      this.addLog(`[INFINIX Client] Starting ${server.tag} (${server.protocol.toUpperCase()}) in [${effectiveMode}] mode...`);

      let hasWintunError = false;

      this.process = spawn(this.coreExe, ['run', '-c', this.configPath, '-D', this.coreDir], {
        cwd: this.coreDir,
        windowsHide: true,
        env: { ...process.env, ENABLE_DEPRECATED_MISSING_DOMAIN_RESOLVER: 'true' },
        stdio: ['ignore', 'pipe', 'pipe']
      });

      this.process.stdout.on('data', (data) => {
        const lines = data.toString('utf-8').split('\n');
        lines.forEach((l) => {
          if (l.trim()) this.addLog(l.trim());
        });
      });

      this.process.stderr.on('data', (data) => {
        const text = data.toString('utf-8');
        if (text.includes('Access is denied') || text.includes('wintun')) {
          hasWintunError = true;
        }
        const lines = text.split('\n');
        lines.forEach((l) => {
          if (l.trim()) this.addLog(l.trim());
        });
      });

      const proc = this.process;
      proc.on('close', (code) => {
        if (this.process !== proc) return; // stale process from a previous session
        this.addLog(`[INFINIX Client] Core stopped (code ${code}).`);
        this.handleExit(code);
      });

      const mixedPort = settings.mixedPort || 20808;
      const ready = await this.waitForPort(mixedPort, 3000);

      if (!ready || (this.process && this.process.exitCode !== null)) {
        await this.stop({ keepProxy: true }); // kill a half-started core; proxy is not enabled yet
        if (!isReconnect) this.currentServer = null;
        if (!forceSystem && settings.mode === 'tun' && hasWintunError) {
          const conflicts = this.checkConflicts();
          if (conflicts.length > 0) {
            const msg = tr('wintunLocked', { apps: conflicts.join(', ') });
            this.addLog(`[INFINIX Client] ❌ ${msg}`);
            throw new Error(msg);
          }
          if (!this.isElevated()) {
            const msg = tr('tunNeedsAdmin');
            this.addLog(`[INFINIX Client] ❌ ${msg}`);
            throw new Error(msg);
          }
          throw msgErr('tunStartFailed');
        }
        throw msgErr('coreStopped');
      }

      if (proto === 'ssh' && this.sshTunnel) {
        try {
          await this.sshTunnel.ensure();
        } catch (err) {
          await this.stop({ keepProxy: true });
          if (!isReconnect) this.currentServer = null;
          this.addLog(`[INFINIX Client] ❌ ${err.message}`);
          throw err;
        }
      }

      this.isRunning = true;
      this.currentServer = server;
      this.currentMode = effectiveMode;

      // Enable Windows System Proxy for both system and perApp modes
      await systemProxy.enable('127.0.0.1', mixedPort, !!settings.bypassIran);
      if (settings.bypassIran) {
        this.addLog('[INFINIX Client] 🇮🇷 Bypass Iran is active: .ir domains and Iranian services/banks open directly with the Iranian IP.');
      } else {
        this.addLog('[INFINIX Client] 🌐 All traffic and domains (including Iran) go through the client.');
      }
      let statusDesc = tr('statusConnected');
      if (effectiveMode === 'perApp') {
        this.addLog(`[INFINIX Client] Per-app mode active: only the selected apps are proxied. Local port: 127.0.0.1:${mixedPort}`);
        statusDesc = tr('statusConnectedVia', { mode: tr('modePerApp') });
      } else if (fullTunnel) {
        const label = proto === 'ssh' ? 'SSH Direct' : 'WireGuard';
        this.addLog(`[INFINIX Client] ✅ ${label} tunnel active through the virtual adapter; all apps go through the client.`);
        statusDesc = tr('statusConnectedVia', { mode: label });
      } else if (effectiveMode === 'tun') {
        this.addLog('[INFINIX Client] ✅ Wintun virtual adapter active. TUN mode (no IP / WebRTC leak) is on.');
        statusDesc = tr('statusConnectedVia', { mode: tr('modeTun') });
      } else {
        this.addLog(`[INFINIX Client] Windows system proxy enabled (127.0.0.1:${mixedPort})`);
        statusDesc = tr('statusConnectedVia', { mode: tr('modeSystem') });
      }

      this.probeTunnel(mixedPort);
      if (this.onStateChangeCallback) {
        this.onStateChangeCallback(true, statusDesc);
      }

      return true;
    };

    return await tryLaunch(false);
  }

  /**
   * Core exited. If we did not ask for it: optionally keep the OS proxy pointing at the dead
   * local port (kill switch: proxy-aware apps can't leak) and try to reconnect.
   */
  handleExit(code, failedReconnect = false) {
    const wasRunning = this.isRunning || failedReconnect;
    const server = this.currentServer || (failedReconnect ? this.reconnectServer : null);
    const settings = this.lastSettings || {};
    this.isRunning = false;
    this.process = null;

    const unexpected = !this.userStopping && wasRunning && server;
    if (!unexpected) {
      systemProxy.disable();
      if (this.onStateChangeCallback) this.onStateChangeCallback(false, tr('statusDisconnected'));
      return;
    }

    const effectiveKillSwitch = !!settings.killSwitch;

    if (!effectiveKillSwitch) systemProxy.disable();

    if (settings.autoReconnect !== false && this.reconnectAttempts < 3) {
      this.reconnectAttempts++;
      this.reconnectServer = server;
      const delay = 1000 * this.reconnectAttempts;
      this.addLog(`[INFINIX Client] ⚠️ Connection dropped unexpectedly (code ${code}). Retry ${this.reconnectAttempts}/3 in ${delay / 1000}s...`);
      if (this.onStateChangeCallback) this.onStateChangeCallback(false, tr('statusReconnecting'), { reconnecting: true });
      setTimeout(() => {
        if (this.userStopping) return;
        this.start(server, settings, { isReconnect: true }).catch(() => this.handleExit(-1, true));
      }, delay);
      return;
    }

    this.currentServer = null;
    const msg = effectiveKillSwitch
      ? tr('killSwitchHeld')
      : tr('connectionDropped');
    this.addLog(`[INFINIX Client] ❌ ${msg}`);
    if (this.onStateChangeCallback) this.onStateChangeCallback(false, msg, { error: msg, killSwitchEngaged: !!effectiveKillSwitch });
  }

  async stop({ keepProxy = false } = {}) {
    this.userStopping = !keepProxy;
    if (!keepProxy) {
      try {
        await systemProxy.disable();
      } catch (e) {}
    }

    // TUN front-end first (it routes into Xray), then the core
    const tun = this.tunProcess;
    this.tunProcess = null;
    await CoreManager.killAndWait(tun);
    const proc = this.process;
    this.process = null;
    // wait for the old core to release its ports before a new one starts
    await CoreManager.killAndWait(proc);
    if (this.udpgwBridge) {
      this.udpgwBridge.stop();
      this.udpgwBridge = null;
    }
    if (this.sshTunnel) {
      this.sshTunnel.stop();
      this.sshTunnel = null;
    }

    const wasRunning = this.isRunning;
    this.isRunning = false;
    if (!keepProxy) this.currentServer = null;

    if (wasRunning && !keepProxy && this.onStateChangeCallback) {
      this.onStateChangeCallback(false, tr('statusDisconnected'));
    }
  }

  static freePort() {
    return new Promise((resolve, reject) => {
      const srv = net.createServer();
      srv.unref();
      srv.on('error', reject);
      srv.listen(0, '127.0.0.1', () => {
        const { port } = srv.address();
        srv.close(() => resolve(port));
      });
    });
  }

  static killAndWait(proc, timeoutMs = 2500) {
    if (!proc || proc.exitCode !== null) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      proc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      try {
        proc.kill('SIGTERM');
      } catch (e) {
        clearTimeout(timer);
        resolve();
      }
    });
  }

  waitForPort(port, timeoutMs = 3000, watchProc = null) {
    return new Promise((resolve) => {
      const start = Date.now();
      const check = () => {
        const p = watchProc || this.process;
        if (p && p.exitCode !== null) {
          return resolve(false);
        }

        const socket = new net.Socket();
        socket.setTimeout(200);

        socket.connect(port, '127.0.0.1', () => {
          socket.destroy();
          resolve(true);
        });

        socket.on('error', () => {
          socket.destroy();
          if (Date.now() - start > timeoutMs) {
            resolve(false);
          } else {
            setTimeout(check, 200);
          }
        });

        socket.on('timeout', () => {
          socket.destroy();
          if (Date.now() - start > timeoutMs) {
            resolve(false);
          } else {
            setTimeout(check, 200);
          }
        });
      };

      check();
    });
  }
}

module.exports = CoreManager;
