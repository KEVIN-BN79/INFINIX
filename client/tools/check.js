// Security/logic self-check. Run: npm run check  (plain Node, no Electron needed)
const assert = require('assert');
const path = require('path');
const root = path.join(__dirname, '..', 'src', 'Services');

const storage = require(path.join(root, 'storage'));
const parser = require(path.join(root, 'v2rayParser'));
const CoreManager = require(path.join(root, 'coreManager'));
const XrayConfigBuilder = require(path.join(root, 'xrayConfigBuilder'));

// 1. Renderer state patches: whitelist + types, ports cannot be changed
const patch = storage.sanitizePatch({
  mixedPort: 80,
  clashApiPort: 1,
  theme: 'dark',
  mode: 'evil',
  killSwitch: 'yes',
  autoReconnect: false,
  proxiedApps: ['C:\\x\\Telegram.exe', 42, ''],
  servers: [
    { id: 'a', protocol: 'vless', server: 'example.com', serverPort: 443 },
    { id: 'b', protocol: 'vless', server: 'bad host"', serverPort: 443 },
    { id: 'c', protocol: 'http', server: 'x.com', serverPort: 443 },
    { id: 'd', protocol: 'trojan', server: 'x.com', serverPort: 70000 }
  ],
  subscriptions: [{ url: 'https://ok.example/sub' }, { url: 'file:///etc/passwd' }]
});
assert.deepStrictEqual(Object.keys(patch).sort(), ['autoReconnect', 'proxiedApps', 'servers', 'subscriptions', 'theme'].sort());
assert.deepStrictEqual(patch.proxiedApps, ['Telegram.exe']);
assert.deepStrictEqual(patch.servers.map((s) => s.id), ['a']);
assert.strictEqual(patch.subscriptions.length, 1);

// 2. TLS verification is ON unless the link explicitly asks for allowInsecure
const [secure, insecure] = parser.parseBatch(
  'vless://11111111-1111-1111-1111-111111111111@example.com:443?security=tls&type=ws#s\n' +
    'vless://11111111-1111-1111-1111-111111111111@example.com:443?security=tls&allowInsecure=1#i',
  't'
);
const cm = new CoreManager(path.join(__dirname, '..'));
assert.strictEqual(cm.buildOutbound(secure).tls.insecure, false);
assert.strictEqual(cm.buildOutbound(insecure).tls.insecure, true);
assert.strictEqual(XrayConfigBuilder.build(secure, {}, cm.coreDir).outbounds[0].streamSettings.tlsSettings.allowInsecure, false);

// 3. Local Clash API is protected by a random per-session secret, bound to loopback
const cfg = cm.buildConfig(secure, { mode: 'system', bypassIran: false });
assert.ok(/^[0-9a-f]{48}$/.test(cfg.experimental.clash_api.secret));
assert.ok(cfg.experimental.clash_api.external_controller.startsWith('127.0.0.1:'));
assert.ok(cfg.inbounds.every((i) => !i.listen || i.listen === '127.0.0.1'));

// 4. Per-app routing uses bundle-path regex on macOS, process names elsewhere
const perApp = cm.buildConfig(secure, { mode: 'perApp', proxiedApps: ['Google Chrome'] });
const appRule = perApp.route.rules.find((r) => r.process_name || r.process_path_regex);
if (process.platform === 'darwin') assert.deepStrictEqual(appRule.process_path_regex, ['/Google Chrome\\.app/']);
else assert.deepStrictEqual(appRule.process_name, ['Google Chrome']);

// 5. OpenVPN configs: code-execution directives stripped, external file refs rejected, our renderer view hides secrets
const ovpn = require(path.join(root, 'openvpnManager'));
const cleaned = ovpn.sanitizeConfig(
  'client\nremote vpn.example.com 443 tcp\nauth-user-pass creds.txt\nscript-security 2\nup /tmp/evil.sh\nplugin /tmp/x.so\n--route-up "/bin/sh -c x"\n<ca>\nup inside-block-is-cert-data\n</ca>\n'
);
assert.ok(!/^\s*(script-security|up|plugin|--route-up|auth-user-pass)\b/m.test(cleaned.config.replace(/<ca>[\s\S]*<\/ca>/, '')));
assert.ok(cleaned.config.includes('up inside-block-is-cert-data'));
{
  const { remote, port, proto, needsAuth } = cleaned.summary;
  assert.deepStrictEqual({ remote, port, proto, needsAuth }, { remote: 'vpn.example.com', port: 443, proto: 'tcp', needsAuth: true });
}
assert.ok(cleaned.warnings.includes('removed: up') && cleaned.warnings.includes('removed: plugin'));
assert.throws(() => ovpn.sanitizeConfig('client\nremote a.example 1194\nca ca.crt\n'), /inline/);
assert.throws(() => ovpn.sanitizeConfig('client\n'), /remote/);
const pub = ovpn.publicProfile({ id: 'x', name: 'n', config: 'SECRET', passwordEnc: 'ENC', username: 'u', remote: 'r', port: 1, proto: 'udp' });
assert.ok(!('config' in pub) && !('passwordEnc' in pub) && pub.hasPassword === true);
assert.ok(!('openvpnProfiles' in storage.sanitizePatch({ openvpnProfiles: [{ config: 'up /x' }] })));

// 6. Hysteria 2 link parsing
const [hy2Server] = parser.parseBatch(
  'hy2://mypassword@hy2.example.com:443?sni=hy2.example.com&alpn=h3#MyHy2',
  't'
);
assert.strictEqual(hy2Server.protocol, 'hysteria2');
assert.strictEqual(hy2Server.password, 'mypassword');
assert.strictEqual(hy2Server.server, 'hy2.example.com');
assert.strictEqual(hy2Server.sni, 'hy2.example.com');

// 7. CoreManager outbound for Hysteria 2
const hy2Ob = cm.buildOutbound(hy2Server);
assert.strictEqual(hy2Ob.type, 'hysteria2');
assert.strictEqual(hy2Ob.password, 'mypassword');
assert.strictEqual(hy2Ob.tls.server_name, 'hy2.example.com');

// 8. Xray config builder SplitHTTP / xhttp transport support
const xhttpServer = {
  id: 'xhttp-1',
  protocol: 'vless',
  server: 'cdn.example.com',
  serverPort: 443,
  uuid: '11111111-1111-1111-1111-111111111111',
  security: 'tls',
  sni: 'cdn.example.com',
  transportType: 'xhttp',
  xhttpPath: '/stream',
  xhttpHost: 'cdn.example.com',
  xhttpMode: 'auto'
};
const xrayCfg = XrayConfigBuilder.build(xhttpServer, {}, cm.coreDir);
const mixedIn = xrayCfg.inbounds.find((i) => i.tag === 'mixed-in');
assert.strictEqual(mixedIn.protocol, 'mixed');
const mainOut = xrayCfg.outbounds[0];
assert.strictEqual(mainOut.streamSettings.network, 'xhttp');
assert.deepStrictEqual(mainOut.streamSettings.xhttpSettings, {
  path: '/stream',
  host: 'cdn.example.com',
  mode: 'auto'
});

// 9. Xray ML-KEM encryption passthrough & mixed protocol
const mlkemServer = {
  id: 'mlkem-1',
  protocol: 'vless',
  server: 'example.com',
  serverPort: 443,
  uuid: '11111111-1111-1111-1111-111111111111',
  security: 'none',
  encryption: 'mlkem768x25519plus.native.0rtt.44mgaMUJA4ot-e1iSXAwew5dKnl3qLVZnF44_KuC4kM',
  transportType: 'tcp',
  headerType: 'http',
  wsHost: 'dynu.com'
};
const mlkemCfg = XrayConfigBuilder.build(mlkemServer, {}, cm.coreDir);
assert.strictEqual(mlkemCfg.outbounds[0].settings.vnext[0].users[0].encryption, mlkemServer.encryption);

// 10. TLS certificate pinning (pcs) parsing & Xray pinnedPeerCertSha256
const [pcsServer] = parser.parseBatch(
  'vless://11111111-1111-1111-1111-111111111111@203.0.113.10:443?encryption=none&type=ws&security=tls&sni=203.0.113.10&pcs=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef#pinned',
  't'
);
assert.strictEqual(pcsServer.pcs, '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
const pcsCfg = XrayConfigBuilder.build(pcsServer, {}, cm.coreDir);
assert.strictEqual(pcsCfg.outbounds[0].streamSettings.tlsSettings.pinnedPeerCertSha256, pcsServer.pcs);
assert.strictEqual(pcsCfg.outbounds[0].streamSettings.tlsSettings.allowInsecure, false);


// --- 3.0.1 / 3.0.2 regressions ---------------------------------------------------------------
// A. TUN for Xray-only configs: sing-box front-end must exclude Xray (no loop), force all UDP (WebRTC/STUN)
//    through the client before any bypass rule, and reject IPv6 (no WebRTC/IPv6 leak of the real IP).
{
  const [mlkem] = parser.parseBatch(
    'vless://11111111-1111-1111-1111-111111111111@srv.example.ir:49684?encryption=mlkem768x25519plus.native.0rtt.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&security=none&type=tcp&headerType=http&path=%2F&host=example.com#m',
    't'
  );
  const xo = XrayConfigBuilder.buildOutbound(mlkem);
  assert.ok(xo.settings.vnext[0].users[0].encryption.startsWith('mlkem768x25519plus.native.0rtt.'));
  assert.strictEqual(xo.streamSettings.tcpSettings.header.type, 'http');
  const tun = cm.buildTunFrontendConfig(mlkem, { mode: 'tun', bypassIran: true }, ['203.0.113.7']);
  const rules = tun.route.rules;
  const idx = (pred) => rules.findIndex(pred);
  const xrayDirect = idx((r) => Array.isArray(r.process_name) && r.outbound === 'direct-out');
  const ipDirect = idx((r) => Array.isArray(r.ip_cidr) && r.ip_cidr.includes('203.0.113.7/32'));
  const v6Block = idx((r) => r.ip_version === 6 && r.action === 'reject');
  const udpProxy = idx((r) => r.network === 'udp' && r.outbound === 'proxy-out' && !r.port && !r.rule_set && !r.domain_suffix);
  const bypass = idx((r) => (r.rule_set || r.domain_suffix) && r.outbound === 'direct-out');
  assert.ok(xrayDirect >= 0 && ipDirect >= 0 && v6Block >= 0 && udpProxy >= 0 && bypass >= 0);
  assert.ok(udpProxy < bypass, 'all UDP must be proxied before bypass rules');
  assert.ok(rules.filter((r) => (r.rule_set || r.domain_suffix) && r.outbound === 'direct-out').every((r) => r.network === 'tcp'));
  assert.strictEqual(tun.route.final, 'proxy-out');
  assert.strictEqual(tun.inbounds[0].strict_route, true);
  assert.strictEqual(tun.outbounds[0].type, 'socks');
}

// B. Storage: an unreadable store is never overwritten with defaults; the backup is restored
{
  const fs = require('fs');
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'infx-check-'));
  const prev = process.env.INFINIX_DATA_DIR;
  process.env.INFINIX_DATA_DIR = dir;
  const st = storage.loadState();
  st.servers = [{ id: 'keep', protocol: 'vless', server: 'example.com', serverPort: 443 }];
  storage.saveState(st);
  storage.saveState(st);
  fs.writeFileSync(path.join(dir, 'data', 'store.json'), '{broken');
  assert.strictEqual(storage.loadState().servers[0].id, 'keep');
  if (prev === undefined) delete process.env.INFINIX_DATA_DIR;
  else process.env.INFINIX_DATA_DIR = prev;
  fs.rmSync(dir, { recursive: true, force: true });
}

// C. Zero leak with Iran bypass ON (TUN + system, both cores): UDP/WebRTC always via Client, bypass is TCP-only,
//    IPv6 rejected, no legacy block outbound (removed in newer sing-box).
{
  for (const mode of ['tun', 'system']) {
    const c = cm.buildConfig(secure, { mode, bypassIran: true });
    const r = c.route.rules;
    const lan = r.findIndex((x) => x.ip_is_private);
    const udp = r.findIndex((x) => x.network === 'udp' && x.outbound === 'proxy-out' && !x.port);
    const firstBypass = r.findIndex((x) => (x.rule_set || x.domain_suffix) && x.outbound === 'direct-out');
    assert.ok(lan >= 0 && udp > lan && firstBypass > udp, mode + ': UDP guard must sit between LAN and bypass');
    assert.ok(r.filter((x) => x.outbound === 'direct-out' && (x.rule_set || x.domain_suffix)).every((x) => x.network === 'tcp'));
    assert.ok(r.some((x) => x.ip_version === 6 && x.action === 'reject'));
    assert.ok(!JSON.stringify(c).includes('block-out'));
    assert.strictEqual(r[r.length - 1].outbound, 'proxy-out');
  }
  const xc = XrayConfigBuilder.build(secure, { mode: 'tun', bypassIran: true }, cm.coreDir);
  const xr = xc.routing.rules;
  const xUdp = xr.findIndex((x) => x.network === 'udp' && x.outboundTag === 'proxy');
  const xBypass = xr.findIndex((x) => x.outboundTag === 'direct' && (x.domain || (x.ip && !x.ip.includes('geoip:private'))));
  assert.ok(xUdp >= 0 && (xBypass < 0 || xUdp < xBypass));
  assert.ok(xr.filter((x) => x.outboundTag === 'direct' && (x.domain || (x.ip && !x.ip.includes('geoip:private')))).every((x) => x.network === 'tcp'));
}

// D. Share-link coverage: gRPC service names, early data, SS plugins/2022, Hysteria2 hopping, TUIC, IPv6 hosts
{
  const vm = (o) => 'vmess://' + Buffer.from(JSON.stringify(o)).toString('base64');
  const one = (l) => { const s = parser.parseLink(l, 'g'); assert.ok(s, 'parse failed: ' + l.slice(0, 40)); return s; };
  const r = one('vless://u@[2001:db8::1]:8443?security=reality&sni=a.com&pbk=K&sid=ab&type=grpc&serviceName=svc#r');
  assert.strictEqual(r.server, '2001:db8::1');
  assert.strictEqual(r.serverPort, 8443);
  assert.strictEqual(cm.buildOutbound(r).transport.service_name, 'svc');
  assert.strictEqual(cm.buildOutbound(r).tls.reality.public_key, 'K');
  const ws = cm.buildOutbound(one('vless://u@ex.com:443?security=tls&type=ws&path=%2Fws%3Fed%3D2048&host=h.com#w'));
  assert.strictEqual(ws.transport.path, '/ws');
  assert.strictEqual(ws.transport.max_early_data, 2048);
  const vg = one(vm({ add: 'ex.com', port: '443', id: 'u', net: 'grpc', path: 'gs', tls: 'tls' }));
  assert.strictEqual(cm.buildOutbound(vg).transport.service_name, 'gs');
  assert.strictEqual(XrayConfigBuilder.buildOutbound(vg).streamSettings.grpcSettings.serviceName, 'gs');
  const tg = one('trojan://p%40ss@ex.com:443?type=grpc&serviceName=tg#t');
  assert.strictEqual(tg.password, 'p@ss');
  assert.strictEqual(cm.buildOutbound(tg).transport.service_name, 'tg');
  const ssp = one('ss://YWVzLTI1Ni1nY206cGFzcw@1.2.3.4:8388/?plugin=obfs-local%3Bobfs%3Dhttp#p');
  assert.strictEqual(cm.buildOutbound(ssp).plugin, 'obfs-local');
  assert.strictEqual(one('ss://2022-blake3-aes-128-gcm:abc%2Bdef%3D%3D@1.2.3.4:443#s').password, 'abc+def==');
  const hy = cm.buildOutbound(one('hy2://pw@ex.com:443,20000-30000/?obfs=salamander&obfs-password=o#h'));
  assert.deepStrictEqual(hy.server_ports, ['443:443', '20000:30000']);
  assert.strictEqual(cm.buildOutbound(one('tuic://id:pw@ex.com:443?alpn=h3#t')).type, 'tuic');
}

// E. OpenVPN 2.6 compatibility: obsolete options dropped/mapped, <connection> blocks sanitized, proxy auth files removed
{
  const r = ovpn.sanitizeConfig('client\ndev tap\nkeysize 256\nns-cert-type server\nhttp-proxy 1.2.3.4 8080 C:\\c.txt basic\n<connection>\nremote a.example.com 1194 udp\nup /evil\n</connection>\n<ca>\nX\n</ca>\n');
  assert.ok(!/keysize|ns-cert-type|c\.txt|\bup \/evil/.test(r.config));
  assert.ok(r.config.includes('remote-cert-tls server'));
  assert.strictEqual(r.summary.remote, 'a.example.com');
  assert.strictEqual(r.summary.devType, 'tap');
  assert.throws(() => ovpn.sanitizeConfig('remote a.example 1\n<script>\nx\n</script>\n'));
  assert.ok(!/providers/.test(ovpn.sanitizeConfig('remote a.example 1\nproviders evil\n').config));
  const m = new ovpn.OpenVPNManager();
  const a = m.compatArgs({ cipher: 'AES-256-CBC', dataCiphers: '' }, {});
  assert.ok(a.includes('--data-ciphers-fallback') && a[a.indexOf('--data-ciphers') + 1].includes('AES-256-CBC'));
  assert.ok(m.compatArgs({}, { compat: true }).includes('--tls-cert-profile'));
  assert.ok(!m.compatArgs({}, { compat: true, dropArgs: ['tls-cert-profile'] }).includes('--tls-cert-profile'));
  m.earlyLines = ['Options error: Unrecognized option or missing or extra parameter(s) in C:\\x.ovpn:12: route-delay2 (2.6.14)'];
  assert.strictEqual(m.classifyEarlyExit(1).dropOption, 'route-delay2');
}

// F. SSH Direct + WireGuard: always TUN/sing-box, UDP via UDPGW (or rejected), secrets never in public views
{
  const T = require('../src/Services/tunnelProfiles');
  const ssh = { id: 's', tag: 'x', protocol: 'ssh', server: 'ssh.example.com', serverPort: 22, sshUser: 'u', sshPassword: 'p', udpgwPort: 7300 };
  const c = cm.buildConfig(ssh, { mode: 'system', bypassIran: true, _ssh: { socksPort: 4000, bridgePort: 4001, serverIps: ['203.0.113.9'] } });
  assert.ok(c.inbounds.some((i) => i.type === 'tun'), 'SSH must use TUN');
  assert.deepStrictEqual(c.outbounds[0], { type: 'socks', tag: 'proxy-out', server: '127.0.0.1', server_port: 4000, version: '5', network: 'tcp' });
  assert.deepStrictEqual(c.route.rules[0], { ip_cidr: ['203.0.113.9/32'], port: 22, network: 'tcp', outbound: 'direct-out' });
  assert.ok(c.route.rules.some((r) => r.network === 'udp' && r.outbound === 'udpgw-out'));
  const noGw = cm.buildConfig({ ...ssh, udpgwPort: 0 }, { _ssh: { socksPort: 4000, bridgePort: 0, serverIps: ['203.0.113.9'] } });
  assert.ok(noGw.route.rules.some((r) => r.network === 'udp' && r.action === 'reject' && !r.port));
  assert.ok(!noGw.route.rules.some((r) => r.network === 'udp' && r.outbound));
  const conf = '[Interface]\nPrivateKey = yAnz5TF+lXXJte14tji3zlMNq+hd2rYUIgJBgB3fBmk=\nAddress = 10.0.0.2/32\n[Peer]\nPublicKey = xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=\nEndpoint = wg.example.com:51820\nAllowedIPs = 0.0.0.0/0\n';
  assert.strictEqual(T.detectKind(conf, 'a.conf'), 'wireguard');
  assert.strictEqual(T.detectKind('client\ndev tun\nremote a.example 1194\n', 'x.conf'), 'openvpn');
  assert.strictEqual(T.detectKind('ssh://u:p@h.example:22?udpgw=7300'), 'ssh');
  const wg = T.makeWgProfile(T.validateWg(T.parseWgConf(conf)), 'w');
  assert.ok(!JSON.stringify(T.publicWg(wg)).includes('yAnz5'));
  const wc = cm.buildConfig(T.wgServer(wg), { mode: 'system' });
  assert.strictEqual(wc.endpoints[0].type, 'wireguard');
  assert.ok(wc.inbounds.some((i) => i.type === 'tun'));
  assert.ok(!wc.outbounds.some((o) => o.tag === 'proxy-out'));
  assert.strictEqual(T.parseWgUri('wireguard://yAnz5TF+lXXJte14tji3zlMNq+hd2rYUIgJBgB3fBmk=@1.2.3.4:51820?publickey=xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=&address=10.0.0.2').publicKey, 'xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=');
  const sp = T.makeSshProfile({ host: 'h.example', port: '22', udpgwPort: '7300', username: 'u', password: 'secret' });
  assert.ok(!JSON.stringify(T.publicSsh(sp)).includes('secret'));
  assert.strictEqual(T.sshServer(sp).sshPassword, 'secret');
  assert.throws(() => T.makeSshProfile({ host: 'h', port: '99999', username: 'u', password: 'x' }));
}

// G. WireGuard (official engine): conf has kill-switch AllowedIPs without bypass; bypass excludes LAN/Iran ranges
{
  const W = require('../src/Services/wireguardManager');
  const m = new W.WireGuardManager(cm.coreDir);
  const srv = { server: 'wg.example.com', serverPort: 908, wgPrivateKey: 'P', wgPublicKey: 'K', wgAddresses: ['10.0.0.2/32'], wgKeepalive: 11 };
  const plain = m.buildConf(srv, { bypassIran: false });
  assert.ok(/AllowedIPs = 0\.0\.0\.0\/0, ::\/0/.test(plain) && /DNS = /.test(plain) && /Endpoint = wg\.example\.com:908/.test(plain));
  const cmp = W.complementCidrs(W.LAN_V4.map(W.cidrToRange));
  assert.ok(!cmp.includes('0.0.0.0/0') && !cmp.some((c) => c.startsWith('10.') || c.startsWith('192.168.')));
  assert.deepStrictEqual(W.complementCidrs([]), ['0.0.0.0/0']);
}

console.log('check: all assertions passed');
