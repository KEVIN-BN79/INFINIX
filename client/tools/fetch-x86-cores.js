// Downloads the 32-bit (x86) engines for the 32-bit edition into core_x86\ (run on Windows).
// Sources are the projects' official releases only:
//   sing-box  github.com/SagerNet/sing-box            (windows-386 zip)
//   Xray      github.com/XTLS/Xray-core               (Xray-windows-32.zip)
//   OpenVPN   swupdate.openvpn.org/community/releases (x86 MSI, Authenticode checked, extracted with msiexec /a)
//   TAP       github.com/OpenVPN/tap-windows6         (i386 driver)
//   WireGuard download.wireguard.com/windows-client   (x86 MSI, extracted with msiexec /a)
//   wintun    www.wintun.net                          (x86 dll)
// geoip.dat / geosite.dat / rules are architecture independent and copied from core\.
// Usage: node tools/fetch-x86-cores.js [--force]
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'core');
const DEST = path.join(ROOT, 'core_x86');
const TMP = path.join(os.tmpdir(), 'infinix-x86-' + Date.now());
const FORCE = process.argv.includes('--force');
// Pinned to the same versions as the 64-bit engines in core\ (one app version = one engine version on both editions)
const SINGBOX_TAG = 'v1.14.4';
const XRAY_TAG = 'v26.10.31';
const OPENVPN_MSI = 'OpenVPN-2.6.23-I002-x86.msi'; // same build as core\openvpn (2.6.23-I002 amd64)
const OPENVPN_URL = 'https://swupdate.openvpn.org/community/releases/' + OPENVPN_MSI;

/** Authenticode check (Windows): the file must carry a valid signature from the expected publisher. */
function checkSigned(file, publisherRe) {
  const out = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', '$s = Get-AuthenticodeSignature -LiteralPath $env:SIGFILE; "$($s.Status)|$($s.SignerCertificate.Subject)"'],
    { env: { ...process.env, SIGFILE: file } }
  )
    .toString()
    .trim();
  const [status, subject] = out.split('|');
  if (status !== 'Valid' || !publisherRe.test(subject || '')) throw new Error(`${path.basename(file)}: bad signature (${out})`);
  log(`  signature OK: ${subject}`);
}

function log(m) {
  console.log('[x86] ' + m);
}

function get(url, { json = false, redirects = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'InfinixClient-build', Accept: json ? 'application/vnd.github+json' : '*/*' }, timeout: 60000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 8) {
        res.resume();
        return resolve(get(new URL(res.headers.location, url).toString(), { json, redirects: redirects + 1 }));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        try {
          resolve(json ? JSON.parse(buf.toString('utf-8')) : buf);
        } catch (e) {
          reject(e);
        }
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout ' + url)));
    req.on('error', reject);
  });
}

async function download(url, file) {
  log('downloading ' + url);
  const buf = await get(url);
  fs.writeFileSync(file, buf);
  log(`  ${(buf.length / 1048576).toFixed(1)} MB`);
  return file;
}

async function githubAsset(repo, re, { allowPre = false } = {}) {
  const list = await get(`https://api.github.com/repos/${repo}/releases?per_page=15`, { json: true });
  for (const rel of list) {
    if (rel.draft || (rel.prerelease && !allowPre)) continue;
    const a = (rel.assets || []).find((x) => re.test(x.name));
    if (a) return { url: a.browser_download_url, name: a.name, tag: rel.tag_name };
  }
  throw new Error(`no asset matching ${re} in ${repo}`);
}

function githubPinned(repo, tag, name) {
  return { url: `https://github.com/${repo}/releases/download/${tag}/${name}`, name, tag };
}

function unzip(zip, dir) {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${dir}' -Force`], { stdio: 'inherit' });
}

function msiExtract(msi, dir) {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('msiexec.exe', ['/a', msi, '/qn', `TARGETDIR=${dir}`], { stdio: 'inherit' });
}

function findFile(dir, name) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      const f = findFile(full, name);
      if (f) return f;
    } else if (ent.name.toLowerCase() === name.toLowerCase()) return full;
  }
  return null;
}

function need(file, what) {
  if (!file || !fs.existsSync(file)) throw new Error(`${what} not found after extraction`);
  return file;
}

/** PE header machine type: 0x14c = x86, 0x8664 = x64 */
function peMachine(file) {
  const b = fs.readFileSync(file);
  const pe = b.readUInt32LE(0x3c);
  return b.readUInt16LE(pe + 4);
}

function check32(file) {
  const m = peMachine(file);
  if (m !== 0x14c) throw new Error(`${path.basename(file)} is not a 32-bit (x86) binary (machine 0x${m.toString(16)})`);
}

async function main() {
  if (process.platform !== 'win32') throw new Error('run this on Windows');
  if (fs.existsSync(path.join(DEST, 'sing-box.exe')) && !FORCE) {
    log('core_x86 already present (use --force to refresh)');
    return;
  }
  fs.mkdirSync(TMP, { recursive: true });
  fs.mkdirSync(DEST, { recursive: true });

  // shared data files
  for (const f of ['geoip.dat', 'geosite.dat']) fs.copyFileSync(path.join(SRC, f), path.join(DEST, f));
  if (fs.existsSync(path.join(SRC, 'rules'))) fs.cpSync(path.join(SRC, 'rules'), path.join(DEST, 'rules'), { recursive: true });

  // sing-box
  {
    const a = githubPinned('SagerNet/sing-box', SINGBOX_TAG, `sing-box-${SINGBOX_TAG.slice(1)}-windows-386.zip`);
    log(`sing-box ${a.tag}`);
    const z = await download(a.url, path.join(TMP, a.name));
    unzip(z, path.join(TMP, 'sb'));
    const exe = need(findFile(path.join(TMP, 'sb'), 'sing-box.exe'), 'sing-box.exe');
    check32(exe);
    fs.copyFileSync(exe, path.join(DEST, 'sing-box.exe'));
  }

  // Xray
  {
    const a = githubPinned('XTLS/Xray-core', XRAY_TAG, 'Xray-windows-32.zip');
    log(`Xray ${a.tag}`);
    const z = await download(a.url, path.join(TMP, a.name));
    unzip(z, path.join(TMP, 'xray'));
    const exe = need(findFile(path.join(TMP, 'xray'), 'xray.exe'), 'xray.exe');
    check32(exe);
    fs.copyFileSync(exe, path.join(DEST, 'xray.exe'));
  }

  // wintun (x86)
  {
    const z = await download('https://www.wintun.net/builds/wintun-0.14.1.zip', path.join(TMP, 'wintun.zip'));
    unzip(z, path.join(TMP, 'wintun'));
    const dll = need(path.join(TMP, 'wintun', 'wintun', 'bin', 'x86', 'wintun.dll'), 'wintun x86');
    fs.copyFileSync(dll, path.join(DEST, 'wintun.dll'));
  }

  // WireGuard for Windows (x86)
  {
    const index = (await get('https://download.wireguard.com/windows-client/')).toString('utf-8');
    const versions = [...index.matchAll(/wireguard-x86-([\d.]+)\.msi/g)].map((m) => m[1]);
    if (!versions.length) throw new Error('no WireGuard x86 MSI listed');
    const cmp = (a, b) => a.split('.').map(Number).reduce((r, x, i) => r || x - (Number(b.split('.')[i]) || 0), 0);
    const ver = versions.sort(cmp).pop();
    log(`WireGuard ${ver}`);
    const msi = await download(`https://download.wireguard.com/windows-client/wireguard-x86-${ver}.msi`, path.join(TMP, 'wireguard-x86.msi'));
    checkSigned(msi, /WireGuard/i);
    msiExtract(msi, path.join(TMP, 'wg'));
    const wgDest = path.join(DEST, 'wireguard');
    fs.mkdirSync(wgDest, { recursive: true });
    for (const f of ['wireguard.exe', 'wg.exe']) {
      const src = need(findFile(path.join(TMP, 'wg'), f), f);
      check32(src);
      fs.copyFileSync(src, path.join(wgDest, f));
    }
  }

  // OpenVPN 2.6 (x86) + tap-windows6 i386 driver
  {
    // openvpn-build has no GitHub releases; the official MSIs are on swupdate.openvpn.org (Authenticode signed)
    log(`OpenVPN ${OPENVPN_MSI}`);
    const msi = await download(OPENVPN_URL, path.join(TMP, OPENVPN_MSI));
    checkSigned(msi, /OpenVPN/i);
    msiExtract(msi, path.join(TMP, 'ovpn'));
    const ovDest = path.join(DEST, 'openvpn');
    fs.mkdirSync(ovDest, { recursive: true });
    const exe = need(findFile(path.join(TMP, 'ovpn'), 'openvpn.exe'), 'openvpn.exe');
    check32(exe);
    const bin = path.dirname(exe);
    for (const f of fs.readdirSync(bin)) {
      if (/\.(exe|dll)$/i.test(f) && !/^openvpn-gui|^openvpnserv|^openssl\.exe$|^libopenvpn_plap/i.test(f)) fs.copyFileSync(path.join(bin, f), path.join(ovDest, f));
    }
    const legacy = findFile(path.join(TMP, 'ovpn'), 'legacy.dll');
    if (legacy) {
      fs.mkdirSync(path.join(ovDest, 'ssl', 'modules'), { recursive: true });
      fs.copyFileSync(legacy, path.join(ovDest, 'ssl', 'modules', 'legacy.dll'));
    }
    if (fs.existsSync(path.join(SRC, 'openvpn', 'LICENSE-openvpn.txt'))) fs.copyFileSync(path.join(SRC, 'openvpn', 'LICENSE-openvpn.txt'), path.join(ovDest, 'LICENSE-openvpn.txt'));

    try {
      const t = await githubAsset('OpenVPN/tap-windows6', /^dist\.win10\.zip$/);
      const z = await download(t.url, path.join(TMP, 'tap.zip'));
      unzip(z, path.join(TMP, 'tap'));
      const inf = findFile(path.join(TMP, 'tap'), 'OemVista.inf');
      // the zip has one folder per CPU; take the i386 one
      const i386 = [path.join(path.dirname(path.dirname(inf)), 'i386'), path.join(TMP, 'tap', 'dist.win10', 'i386')].find((d) => fs.existsSync(path.join(d, 'OemVista.inf')));
      if (i386) fs.cpSync(i386, path.join(ovDest, 'drivers', 'tap-windows6'), { recursive: true });
      else log('⚠ tap-windows6 i386 folder not found; OpenVPN on 32-bit needs the TAP driver installed separately');
    } catch (e) {
      log('⚠ tap-windows6: ' + e.message);
    }
  }

  fs.rmSync(TMP, { recursive: true, force: true });
  log('core_x86 ready: ' + DEST);
}

main().catch((e) => {
  console.error('[x86] ERROR: ' + e.message);
  process.exit(1);
});
