const P = new URLSearchParams(location.search);
const servers = [
 {id:'a',tag:'🇩🇪 Germany — Frankfurt VIP #1',protocol:'vless',security:'reality',server:'de1.example.net',serverPort:443,latency:84,latencyText:'84 ms',group:'VIP Sub',favorite:true},
 {id:'b',tag:'Netherlands <b>xss</b>',protocol:'vmess',server:'nl.example.net',serverPort:8443,latency:512,latencyText:'512 ms',group:'VIP Sub'},
 {id:'e',tag:'[US] New York 2',protocol:'vless',security:'tls',server:'us.example.net',serverPort:443,latency:41,latencyText:'41 ms',group:'VIP Sub'},
 {id:'c',tag:'ترکیه - استانبول',protocol:'trojan',server:'tr.example.net',serverPort:443,latency:-1,latencyText:'timeout'},
 {id:'d',tag:'Finland',protocol:'ss',server:'fi.example.net',serverPort:8388,latency:0,latencyText:'-'},
 {id:'f',tag:'My custom node',protocol:'vless',server:'1.2.3.4',serverPort:2083,latency:230,latencyText:'230 ms'}];
let openvpnProfiles = [
 {id:'o1',name:'Office (Amsterdam)',remote:'vpn.office.example',port:1194,proto:'udp',username:'ali',hasPassword:true,createdAt:Date.now()},
 {id:'o2',name:'Home router',remote:'203.0.113.7',port:443,proto:'tcp',username:'',hasPassword:false,createdAt:Date.now()}];
window.__mockGen = 0;
window.api = {
  platform: P.get('platform') || 'win32',
  getInitialState: async () => ({ theme: P.get('theme')||'dark', language: P.get('lang')||'en', servers, selectedServerId:'a', subscriptions:[{id:'s',name:'VIP Sub',url:'https://example.com/sub/abc',serverCount:3,lastUpdated:'12:00',traffic:'12 GB / 50 GB'}], proxiedApps:['chrome.exe'], vpnType: P.get('vpn')||'v2ray', selectedOpenvpnId:'o1', openvpnKillSwitch:false, openvpnProfiles }),
  saveState: async (s) => { console.log('saveState', JSON.stringify(Object.keys(s))); return true; },
  // like the real app: a Disconnect while connecting makes the pending connect resolve {canceled:true}
  connect: async () => { const gen = ++window.__mockGen; await new Promise(r=>setTimeout(r, Number(P.get('connectMs')) || 2500)); if (gen !== window.__mockGen) return {success:false,canceled:true}; return P.get('fail') ? {success:false,error:'core exited'} : {success:true}; },
  disconnect: async () => { window.__mockGen++; return true; }, testPing: async () => ({latency:120,text:'120 ms'}), testAllPings: async()=>{},
  getRunningApps: async () => [{exeName:'chrome.exe',title:'Google Chrome',isRunning:true},{exeName:'telegram.exe',title:'Telegram'}],
  parseLinks: async () => [], fetchSubscription: async () => ({success:false,error:'x'}), getLogs: async () => ['log line 1'],
  isAdmin: async () => P.get('admin') === '1', relaunchAsAdmin: async () => {}, getCoreVersions: async () => ({singbox:'1.10.1',xray:'25.1.1'}),
  checkCoreUpdates: async () => ({success:false}), updateCore: async () => ({success:false}), setCoreType: async () => {},
  openvpnImport: async ({ name, configText } = {}) => { const p = {id:'o'+Date.now(),name:name||'Imported profile',remote:'imported.example',port:1194,proto:'udp',username:'',hasPassword:false,createdAt:Date.now()}; openvpnProfiles.push(p); return {success:true,profile:p,warnings: configText && configText.includes('up ') ? ['removed unsafe directive: up'] : []}; },
  openvpnUpdate: async ({ id, name, username, password }) => { const p = openvpnProfiles.find(x=>x.id===id); if (!p) return {success:false,error:'not found'}; if (name) p.name=name; if (username!==undefined) p.username=username; if (password===null) p.hasPassword=false; else if (password) p.hasPassword=true; return {success:true,profile:{...p}}; },
  openvpnDelete: async (id) => { openvpnProfiles = openvpnProfiles.filter(x=>x.id!==id); return {success:true}; },
  onStateChange: (cb) => { window.__emit = cb; }, onLogReceived: () => {}, onPingUpdated: () => {}, onTrafficUpdated: (cb) => { window.__traffic = cb; }, onCoreUpdateProgress: () => {}
};
