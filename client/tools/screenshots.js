// Captures UI screenshots with demo data (no real connection is made).
// Run: npx electron tools/screenshots.js [outDir]
const path = require('path');
const fs = require('fs');
const os = require('os');

const outDir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'docs', 'screenshots'));
const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'infinix-demo-'));
process.env.INFINIX_DATA_DIR = dataRoot;
fs.mkdirSync(path.join(dataRoot, 'data'), { recursive: true });
fs.mkdirSync(outDir, { recursive: true });

const demoServers = [
  ['Germany - Frankfurt', 'vless', 'de1.example.com', 41],
  ['Netherlands - Amsterdam', 'vless', 'nl1.example.com', 58],
  ['Finland - Helsinki', 'trojan', 'fi1.example.com', 92],
  ['United Kingdom - London', 'vless', 'uk1.example.com', 118],
  ['Türkiye - Istanbul', 'vmess', 'tr1.example.com', 210],
  ['United States - New York', 'shadowsocks', 'us1.example.com', 340],
  ['Japan - Tokyo', 'trojan', 'jp1.example.com', 520]
].map(([tag, protocol, server, latency], i) => ({
  id: 'demo' + i, tag, protocol, server, serverPort: 443, uuid: '00000000-0000-0000-0000-000000000000',
  security: 'tls', transportType: 'ws', group: 'Demo', latency, latencyText: latency + ' ms', latencyColor: '#10b981'
}));

function writeState(extra) {
  fs.writeFileSync(path.join(dataRoot, 'data', 'store.json'), JSON.stringify({ servers: demoServers, selectedServerId: 'demo0', subscriptions: [{ name: 'Demo', url: 'https://example.com/sub' }], ...extra }));
}
const ovpnProfile = { id: 'ovpn1', name: 'Office Client', config: 'client\nremote vpn.example.com 1194 udp\n', remote: 'vpn.example.com', port: 1194, proto: 'udp', needsAuth: true, username: 'demo', passwordEnc: '', createdAt: Date.now() };
writeState({ theme: 'dark', language: 'en', openvpnProfiles: [ovpnProfile], selectedOpenvpnId: 'ovpn1' });

const { app, BrowserWindow } = require('electron');
require('../src/main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.on('browser-window-created', (e, win) => {
  win.webContents.once('did-finish-load', async () => {
    const shot = async (name) => {
      await wait(900);
      const img = await win.webContents.capturePage();
      fs.writeFileSync(path.join(outDir, name + '.png'), img.toPNG());
      console.log('saved', name);
    };
    const js = (code) => win.webContents.executeJavaScript(code, true).catch((err) => console.error(err.message));
    try {
      await wait(800);
      for (const theme of ['dark', 'light']) {
        await js(`document.documentElement.setAttribute('data-theme','${theme}')`);
        for (const phase of ['disconnected', 'connecting', 'connected', 'disconnecting']) {
          await js(`window.__setPhaseForDemo && window.__setPhaseForDemo('${phase}')`);
          await shot(`${theme}-dashboard-${phase}`);
        }
        await js(`window.__setPhaseForDemo && window.__setPhaseForDemo('disconnected')`);
        for (const tab of ['tab-servers', 'tab-perapp', 'tab-subs', 'tab-settings']) {
          await js(`(document.querySelector('[data-tab="${tab}"]')||{click(){}}).click()`);
          await shot(`${theme}-${tab.replace('tab-', '')}`);
        }
        await js(`(document.querySelector('[data-tab="tab-dashboard"]')||{click(){}}).click()`);
      }
      // OpenVPN mode
      await js(`document.documentElement.setAttribute('data-theme','dark'); (document.querySelector('input[name="vpnType"][value="openvpn"]')||{click(){}}).click()`);
      await js(`window.__setPhaseForDemo && window.__setPhaseForDemo('disconnected')`);
      await shot('dark-openvpn-dashboard');
      await js(`(document.querySelector('[data-tab="tab-servers"]')||{click(){}}).click()`);
      await shot('dark-openvpn-profiles');
      await js(`(document.querySelector('[data-tab="tab-settings"]')||{click(){}}).click()`);
      await shot('dark-openvpn-settings');
      await js(`(document.querySelector('input[name="vpnType"][value="v2ray"]')||{click(){}}).click(); (document.querySelector('[data-tab="tab-dashboard"]')||{click(){}}).click()`);
      await js(`document.documentElement.setAttribute('data-theme','dark'); document.querySelector('#select-language').value='fa'; document.querySelector('#select-language').dispatchEvent(new Event('change'))`);
      await js(`window.__setPhaseForDemo && window.__setPhaseForDemo('connected')`);
      await shot('dark-dashboard-connected-fa');
    } finally {
      fs.rmSync(dataRoot, { recursive: true, force: true });
      app.exit(0);
    }
  });
});
