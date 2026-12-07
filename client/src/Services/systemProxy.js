const { execFile, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const pathHelper = require('./pathHelper');

// Marker file: written when we turn the OS proxy on, removed when we turn it off.
// On startup we only reset the proxy if the marker exists (i.e. we crashed while connected),
// so we never clobber a proxy the user configured themselves.
function markerPath() {
  return path.join(pathHelper.getRuntimeDir(), 'proxy_enabled.marker');
}

function run(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 15000 }, (err, stdout) => resolve(err ? null : String(stdout || '')));
  });
}

const IRAN_BYPASS = ['*.ir', '*.digikala.com', '*.aparat.com', '*.filimo.com', '*.varzesh3.com', '*.telewebion.com', '*.sheypoor.com', '*.torob.com', '*.eitaa.com', '*.bale.ai', '*.divar.ir', '*.snapp.ir', '*.tapsi.ir', '*.rubika.ir', '*.cafebazaar.ir'];

// ---------------- Windows ----------------
const WIN_REG = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
const WININET_REFRESH = `$c=@'
using System;
using System.Runtime.InteropServices;
public class PRef {
  [DllImport("wininet.dll", SetLastError = true)]
  public static extern bool InternetSetOption(IntPtr h, int o, IntPtr b, int l);
  public static void Go() { InternetSetOption(IntPtr.Zero, 39, IntPtr.Zero, 0); InternetSetOption(IntPtr.Zero, 37, IntPtr.Zero, 0); }
}
'@; try { Add-Type -TypeDefinition $c; [PRef]::Go() } catch {}`;
const WEBRTC_KEYS = ['HKCU\\Software\\Policies\\Google\\Chrome', 'HKCU\\Software\\Policies\\Microsoft\\Edge'];

async function winEnable(host, port, bypassIran) {
  let override = ['<-loopback>', '<local>', 'localhost', '127.*', '10.*', '172.16.*', '172.17.*', '172.18.*', '172.19.*', '172.2*.*', '172.30.*', '172.31.*', '192.168.*'];
  if (bypassIran) override = override.concat(IRAN_BYPASS);

  // Single host:port tells Windows/Chromium to use HTTP CONNECT for web/WS traffic without treating socks= as SOCKS4
  const proxyVal = `${host}:${port}`;
  await run('reg.exe', ['add', WIN_REG, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '1', '/f']);
  await run('reg.exe', ['add', WIN_REG, '/v', 'ProxyServer', '/t', 'REG_SZ', '/d', proxyVal, '/f']);
  await run('reg.exe', ['add', WIN_REG, '/v', 'ProxyOverride', '/t', 'REG_SZ', '/d', override.join(';'), '/f']);
  await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WININET_REFRESH]);
  // WebRTC leak prevention (per-user policy only; HKLM is never touched)
  for (const key of WEBRTC_KEYS) {
    await run('reg.exe', ['add', key, '/v', 'WebRtcIPHandlingPolicy', '/t', 'REG_SZ', '/d', 'disable_non_proxied_udp', '/f']);
  }
}

async function winDisable() {
  await run('reg.exe', ['add', WIN_REG, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '0', '/f']);
  await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WININET_REFRESH]);
  for (const key of WEBRTC_KEYS) {
    await run('reg.exe', ['delete', key, '/v', 'WebRtcIPHandlingPolicy', '/f']);
  }
}

// ---------------- macOS ----------------
const NETWORKSETUP = '/usr/sbin/networksetup';

async function macServices() {
  const out = await run(NETWORKSETUP, ['-listallnetworkservices']);
  if (!out) return [];
  return out
    .split('\n')
    .slice(1) // header line
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('*')); // '*' = disabled service
}

// All network services in parallel (sequential calls took ~7s with 8 services and made quitting slow)
async function macEnable(host, port, bypassIran) {
  let bypass = ['localhost', '127.0.0.1', '*.local', '169.254/16', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'];
  if (bypassIran) bypass = bypass.concat(IRAN_BYPASS);
  await Promise.all(
    (await macServices()).map((svc) =>
      Promise.all([
        run(NETWORKSETUP, ['-setwebproxy', svc, host, String(port)]),
        run(NETWORKSETUP, ['-setsecurewebproxy', svc, host, String(port)]),
        run(NETWORKSETUP, ['-setsocksfirewallproxy', svc, host, String(port)]),
        run(NETWORKSETUP, ['-setproxybypassdomains', svc, ...bypass])
      ])
    )
  );
}

async function macDisable() {
  await Promise.all(
    (await macServices()).map((svc) =>
      Promise.all([
        run(NETWORKSETUP, ['-setwebproxystate', svc, 'off']),
        run(NETWORKSETUP, ['-setsecurewebproxystate', svc, 'off']),
        run(NETWORKSETUP, ['-setsocksfirewallproxystate', svc, 'off'])
      ])
    )
  );
}

// ---------------- Public API ----------------
async function enable(host = '127.0.0.1', port = 20808, bypassIran = false) {
  try {
    fs.writeFileSync(markerPath(), String(Date.now()));
  } catch (e) {}
  if (process.platform === 'win32') await winEnable(host, port, bypassIran);
  else if (process.platform === 'darwin') await macEnable(host, port, bypassIran);
  return true;
}

async function disable() {
  // Only undo what we did: without the marker we never turned the proxy on (and must not touch the user's own proxy)
  if (!fs.existsSync(markerPath())) return true;
  if (process.platform === 'win32') await winDisable();
  else if (process.platform === 'darwin') await macDisable();
  try {
    fs.unlinkSync(markerPath());
  } catch (e) {}
  return true;
}

/**
 * Windows logoff / shutdown: there is no time for the async path, so just switch the per-user proxy off
 * synchronously (fast reg.exe call). The marker stays, so the next start also clears the WebRTC policy.
 */
function disableSyncForShutdown() {
  if (process.platform !== 'win32' || !fs.existsSync(markerPath())) return;
  try {
    execFileSync('reg.exe', ['add', WIN_REG, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '0', '/f'], { windowsHide: true, timeout: 3000, stdio: 'ignore' });
  } catch (e) {}
}

/** Called on app start: undo a proxy left behind by a crash, never the user's own proxy. */
async function recoverIfStale() {
  if (fs.existsSync(markerPath())) await disable();
}

module.exports = {
  enable,
  disable,
  disableSyncForShutdown,
  recoverIfStale
};
