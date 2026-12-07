const path = require('path');
const fs = require('fs');

class XrayConfigBuilder {
  static build(server, settings, coreDir) {
    const mixedPort = settings.mixedPort || 20808;
    const socksPort = mixedPort - 1; // 20807 for SOCKS5
    const bypassIran = !!settings.bypassIran;

    const statsPort = (settings.clashApiPort || 20809) + 1; // 20810
    const inbounds = [
      {
        tag: 'api-in',
        port: statsPort,
        listen: '127.0.0.1',
        protocol: 'dokodemo-door',
        settings: {
          address: '127.0.0.1'
        }
      },
      {
        tag: 'mixed-in',
        port: mixedPort,
        listen: '127.0.0.1',
        protocol: 'mixed',
        sniffing: {
          enabled: true,
          destOverride: ['http', 'tls', 'quic'],
          routeOnly: true
        },
        settings: {
          auth: 'noauth',
          udp: true
        }
      },
      {
        tag: 'socks-in',
        port: socksPort,
        listen: '127.0.0.1',
        protocol: 'socks',
        sniffing: {
          enabled: true,
          destOverride: ['http', 'tls', 'quic'],
          routeOnly: true
        },
        settings: {
          auth: 'noauth',
          udp: true
        }
      }
    ];

    const proxyOutbound = this.buildOutbound(server);
    const outbounds = [
      proxyOutbound,
      { tag: 'direct', protocol: 'freedom' },
      { tag: 'block', protocol: 'blackhole' }
    ];

    const rules = [
      {
        type: 'field',
        inboundTag: ['api-in'],
        outboundTag: 'api'
      },
      // Block QUIC (UDP 443) so browsers (Chrome, Edge, Firefox) immediately fall back to TCP HTTPS without stalling
      {
        type: 'field',
        port: 443,
        network: 'udp',
        outboundTag: 'block'
      },
      {
        type: 'field',
        ip: ['geoip:private'],
        outboundTag: 'direct'
      }
    ];

    // Zero-leak: in TUN/system mode every UDP flow (WebRTC/STUN, VoIP, games) goes through the client,
    // even to Iranian IPs. The Iran bypass below then only affects TCP, so WebRTC / IP-leak tests
    // always show the client IP. (In TUN mode sing-box forwards UDP here, so this rule must exist on both sides.)
    if ((settings.mode || 'system') !== 'perApp') {
      rules.push({
        type: 'field',
        network: 'udp',
        outboundTag: 'proxy'
      });
    }

    if (bypassIran) {
      const iranDomains = [
        'domain:ir',
        'regexp:.*\\.ir$',
        'domain:digikala.com',
        'domain:aparat.com',
        'domain:filimo.com',
        'domain:varzesh3.com',
        'domain:telewebion.com',
        'domain:sheypoor.com',
        'domain:torob.com',
        'domain:eitaa.com',
        'domain:bale.ai',
        'domain:divar.ir',
        'domain:snapp.ir',
        'domain:snapp.supply',
        'domain:snapptrip.com',
        'domain:snappmarket.com',
        'domain:tapsi.ir',
        'domain:tapsi.cab',
        'domain:rubika.ir',
        'domain:cafebazaar.ir',
        'domain:neshan.org',
        'domain:balad.ir',
        'domain:alibaba.ir',
        'domain:mci.ir',
        'domain:irancell.ir',
        'domain:rightel.ir',
        'domain:shatel.ir',
        'domain:asiatech.ir',
        'domain:parsonline.com',
        'domain:hiweb.ir',
        'domain:mobinnet.ir',
        'domain:bmi.ir',
        'domain:bankmellat.ir',
        'domain:tejaratbank.ir',
        'domain:samanepay.com',
        'domain:shaparak.ir',
        'domain:asanpardakht.ir',
        'domain:sadadpsp.ir'
      ];

      // Safely check geosite.dat for valid tags to prevent Xray EOF startup crashes
      try {
        const geositePath = path.join(coreDir || '', 'geosite.dat');
        if (fs.existsSync(geositePath)) {
          const buf = fs.readFileSync(geositePath);
          if (buf.includes(Buffer.from('CATEGORY-IR'))) {
            iranDomains.unshift('geosite:category-ir');
          } else if (buf.includes(Buffer.from('\x0a\x02IR'))) {
            iranDomains.unshift('geosite:ir');
          }
        }
      } catch (e) {}

      rules.push({
        type: 'field',
        network: 'tcp',
        domain: iranDomains,
        outboundTag: 'direct'
      });

      // Safely check geoip.dat for ir
      try {
        const geoipPath = path.join(coreDir || '', 'geoip.dat');
        if (fs.existsSync(geoipPath)) {
          rules.push({
            type: 'field',
            network: 'tcp',
            ip: ['geoip:ir'],
            outboundTag: 'direct'
          });
        }
      } catch (e) {}
    }

    const mode = settings.mode || 'system';

    if (mode === 'perApp') {
      const proxiedApps = (settings.proxiedApps || [])
        .map((a) => path.basename(a.trim()))
        .filter((a) => a.length > 0);

      if (proxiedApps.length > 0) {
        // Collect exact process names and common case variants for Windows
        const processList = [];
        for (const app of proxiedApps) {
          if (!processList.includes(app)) processList.push(app);
          const lower = app.toLowerCase();
          if (!processList.includes(lower)) processList.push(lower);
        }

        rules.push({
          type: 'field',
          process: processList,
          outboundTag: 'proxy'
        });
      }

      // In perApp mode, any process not matched above goes direct
      rules.push({
        type: 'field',
        network: 'tcp,udp',
        outboundTag: 'direct'
      });
    } else {
      // Normal System mode: All other TCP/UDP traffic goes to proxy
      rules.push({
        type: 'field',
        network: 'tcp,udp',
        outboundTag: 'proxy'
      });
    }

    const routing = {
      domainStrategy: 'AsIs',
      rules
    };

    const dns = {
      servers: [
        '8.8.8.8',
        '1.1.1.1'
      ]
    };

    return {
      log: {
        loglevel: 'warning'
      },
      stats: {},
      api: {
        tag: 'api',
        services: ['StatsService']
      },
      policy: {
        system: {
          statsInboundUplink: true,
          statsInboundDownlink: true
        }
      },
      dns,
      inbounds,
      outbounds,
      routing
    };
  }

  static buildOutbound(server) {
    const proto = (server.protocol || 'vless').toLowerCase();
    if (proto === 'wireguard') {
      // Xray's WireGuard dials the peer with a plain connected IPv4 UDP socket (sing-box's dual-stack bind
      // fails on Windows networks without IPv6). server.server is already the resolved peer IP in TUN mode.
      const peer = {
        endpoint: `${server.wgPeerAddress || server.server}:${server.serverPort || 51820}`,
        publicKey: server.wgPublicKey,
        allowedIPs: ['0.0.0.0/0', '::/0']
      };
      if (server.wgPreSharedKey) peer.preSharedKey = server.wgPreSharedKey;
      if (server.wgKeepalive) peer.keepAlive = server.wgKeepalive;
      const settings = {
        secretKey: server.wgPrivateKey,
        address: server.wgAddresses,
        peers: [peer],
        mtu: server.wgMtu || 1280,
        noKernelTun: true
      };
      if (Array.isArray(server.wgReserved) && server.wgReserved.length === 3) settings.reserved = server.wgReserved;
      return { tag: 'proxy', protocol: 'wireguard', settings };
    }
    const isTls = server.security === 'tls';
    const isReality = server.security === 'reality';

    const transportType = (server.transportType || 'tcp').toLowerCase();
    const isXhttp = transportType === 'xhttp' || transportType === 'splithttp';

    const streamSettings = {
      network: isXhttp ? 'xhttp' : (transportType === 'httpupgrade' ? 'httpupgrade' : transportType),
      security: isReality ? 'reality' : (isTls ? 'tls' : 'none')
    };

    if (isReality) {
      streamSettings.realitySettings = {
        serverName: server.sni || server.server,
        fingerprint: server.fp || 'chrome',
        show: false,
        publicKey: server.pbk || '',
        shortId: server.sid || '',
        spiderX: server.spx || ''
      };
    } else if (isTls) {
      streamSettings.tlsSettings = {
        serverName: server.sni || server.server,
        allowInsecure: server.pcs ? false : !!server.allowInsecure
      };
      if (server.pcs) {
        streamSettings.tlsSettings.pinnedPeerCertSha256 = String(server.pcs).trim();
      }
      if (server.fp) {
        if (server.fp !== 'none') streamSettings.tlsSettings.fingerprint = server.fp;
      }
      if (server.alpn) {
        const alpnList = Array.isArray(server.alpn)
          ? server.alpn
          : String(server.alpn).split(',').map((s) => s.trim()).filter(Boolean);
        if (alpnList.length > 0) {
          streamSettings.tlsSettings.alpn = alpnList;
        }
      }
    }

    if (transportType === 'ws') {
      streamSettings.wsSettings = { path: server.wsPath || '/' };
      if (server.wsHost) streamSettings.wsSettings.host = server.wsHost;
    } else if (transportType === 'kcp' || transportType === 'mkcp') {
      streamSettings.network = 'kcp';
      streamSettings.kcpSettings = { header: { type: server.headerType || 'none' } };
      if (server.kcpSeed) streamSettings.kcpSettings.seed = server.kcpSeed;
    } else if (transportType === 'grpc') {
      streamSettings.grpcSettings = {
        serviceName: server.grpcServiceName || '',
        multiMode: !!server.grpcMultiMode
      };
      if (server.grpcAuthority) streamSettings.grpcSettings.authority = server.grpcAuthority;
    } else if (isXhttp) {
      streamSettings.xhttpSettings = {
        path: server.xhttpPath || server.wsPath || '/',
        host: server.xhttpHost || server.wsHost || '',
        mode: server.xhttpMode || 'auto'
      };
      if (server.xhttpExtra) {
        try {
          const extra = JSON.parse(server.xhttpExtra);
          if (extra && typeof extra === 'object' && !Array.isArray(extra)) {
            streamSettings.xhttpSettings.extra = extra;
          }
        } catch (e) {}
      }
    } else if (transportType === 'httpupgrade') {
      streamSettings.httpupgradeSettings = {
        path: server.wsPath || server.xhttpPath || '/',
        host: server.wsHost || server.xhttpHost || ''
      };
    } else if (transportType === 'tcp' && server.headerType === 'http') {
      const reqHeaders = {};
      if (server.wsHost) {
        reqHeaders.Host = [server.wsHost];
      }
      streamSettings.tcpSettings = {
        header: {
          type: 'http',
          request: {
            version: '1.1',
            method: 'GET',
            path: [server.wsPath || '/'],
            headers: reqHeaders
          }
        }
      };
    }

    if (proto === 'vless') {
      let encryption = 'none';
      if (typeof server.encryption === 'string' && server.encryption.trim()) {
        const enc = server.encryption.trim();
        if (enc.toLowerCase().startsWith('mlkem')) {
          const parts = enc.split('.');
          const key = parts[parts.length - 1] || '';
          if (parts.length >= 2 && key.length >= 32) {
            encryption = enc;
          }
        } else if (enc.toLowerCase() === 'none') {
          encryption = 'none';
        }
      }

      const vnextUser = {
        id: server.uuid,
        encryption
      };
      if (server.flow && streamSettings.network === 'tcp' && streamSettings.security !== 'none') vnextUser.flow = server.flow;

      return {
        tag: 'proxy',
        protocol: 'vless',
        settings: {
          vnext: [
            {
              address: server.server,
              port: server.serverPort || 443,
              users: [vnextUser]
            }
          ]
        },
        streamSettings
      };
    }

    if (proto === 'vmess') {
      return {
        tag: 'proxy',
        protocol: 'vmess',
        settings: {
          vnext: [
            {
              address: server.server,
              port: server.serverPort || 443,
              users: [
                {
                  id: server.uuid,
                  alterId: server.alterId || 0,
                  security: server.vmessCipher || 'auto'
                }
              ]
            }
          ]
        },
        streamSettings
      };
    }

    if (proto === 'trojan') {
      return {
        tag: 'proxy',
        protocol: 'trojan',
        settings: {
          servers: [
            {
              address: server.server,
              port: server.serverPort || 443,
              password: server.password || server.uuid
            }
          ]
        },
        streamSettings
      };
    }

    if (proto === 'shadowsocks') {
      return {
        tag: 'proxy',
        protocol: 'shadowsocks',
        settings: {
          servers: [
            {
              address: server.server,
              port: server.serverPort || 443,
              method: server.ssMethod || 'aes-256-gcm',
              password: server.password
            }
          ]
        }
      };
    }

    // Default fallback to vless
    return {
      tag: 'proxy',
      protocol: 'vless',
      settings: {
        vnext: [
          {
            address: server.server,
            port: server.serverPort || 443,
            users: [{ id: server.uuid, encryption: 'none' }]
          }
        ]
      },
      streamSettings
    };
  }
}

module.exports = XrayConfigBuilder;
