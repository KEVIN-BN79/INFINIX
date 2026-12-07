// Build script for the Windows 10 & 11 installer (one Setup.exe).
// Default: x64 only. `node tools/build-win.js --with-x86` also packs the 32-bit edition into the same installer;
// its engines (core_x86\) are downloaded from the official releases by tools/fetch-x86-cores.js on first use.
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));
const VERSION = PKG.version || '1.0.0';
const WITH_X86 = process.argv.includes('--with-x86');
const ELECTRON_IA32 = '43.8.12';

console.log(`[BUILD] Starting Windows Dual-Architecture Build v${VERSION}...`);

// 1. Build 64-bit unpacked directory if not present or rebuild requested
console.log('[BUILD] Packaging 64-bit Electron app (win-unpacked)...');
const electronBuilderCli = path.join(ROOT, 'node_modules', 'electron-builder', 'out', 'cli', 'cli.js');
const ebRun = spawnSync(process.execPath, [electronBuilderCli, '--win', '--x64', '--dir'], {
  cwd: ROOT,
  stdio: 'inherit'
});
if (ebRun.status !== 0) {
  console.error('[BUILD] Error: electron-builder failed.');
  process.exit(1);
}

const winUnpacked = path.join(ROOT, 'dist', 'win-unpacked');
if (!fs.existsSync(winUnpacked)) {
  console.error('[BUILD] Error: dist/win-unpacked was not created!');
  process.exit(1);
}
// Guard: a 0-byte app.asar (e.g. disk full during packaging) would ship an installer that cannot start
const asarFile = path.join(winUnpacked, 'resources', 'app.asar');
if (!fs.existsSync(asarFile) || fs.statSync(asarFile).size < 100 * 1024) {
  console.error('[BUILD] Error: dist/win-unpacked/resources/app.asar is missing or empty. Free disk space and rebuild.');
  process.exit(1);
}

// 2. 32-bit edition (win-ia32-unpacked): same app, ia32 Electron (icon/version set by electron-builder),
//    with the 32-bit engines from core_x86\ instead of the 64-bit ones.
const winIa32Unpacked = path.join(ROOT, 'dist', 'win-ia32-unpacked');
const coreX86 = path.join(ROOT, 'core_x86');
if (WITH_X86) {
  if (!fs.existsSync(path.join(coreX86, 'sing-box.exe'))) {
    console.log('[BUILD] Downloading 32-bit engines (tools/fetch-x86-cores.js)...');
    const f = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'fetch-x86-cores.js')], { cwd: ROOT, stdio: 'inherit' });
    if (f.status !== 0) {
      console.error('[BUILD] Error: could not download the 32-bit engines.');
      process.exit(1);
    }
  }
  console.log('[BUILD] Packaging 32-bit Electron app (win-ia32-unpacked)...');
  // Electron 44+ no longer ships win32-ia32 builds: the 32-bit edition uses the newest supported line that does
  // (43.x, still security-patched). Bump this to the latest 43.x patch before each release.
  const ia = spawnSync(process.execPath, [electronBuilderCli, '--win', '--ia32', '--dir', `-c.electronVersion=${ELECTRON_IA32}`], { cwd: ROOT, stdio: 'inherit' });
  if (ia.status !== 0 || !fs.existsSync(path.join(winIa32Unpacked, 'resources', 'app.asar'))) {
    console.error('[BUILD] Error: electron-builder (ia32) failed.');
    process.exit(1);
  }
  const coreDest = path.join(winIa32Unpacked, 'resources', 'core');
  fs.rmSync(coreDest, { recursive: true, force: true });
  fs.cpSync(coreX86, coreDest, { recursive: true });
  console.log('[BUILD] 32-bit edition prepared.');
} else {
  console.log('[BUILD] Building 64-bit only (use --with-x86 for one installer with the 32-bit edition too).');
}

// 3. Locate makensis executable
function findMakensis() {
  // Check PATH first
  try {
    const res = spawnSync('makensis', ['-VERSION']);
    if (res.status === 0) return 'makensis';
  } catch (e) {}

  // Check electron-builder cache
  const localAppData = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Local');
  const ebCache = path.join(localAppData, 'electron-builder', 'Cache');
  if (fs.existsSync(ebCache)) {
    const findInDir = (dir) => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const ent of entries) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          const found = findInDir(full);
          if (found) return found;
        } else if (ent.name.toLowerCase() === 'makensis.exe') {
          return full;
        }
      }
      return null;
    };
    const found = findInDir(ebCache);
    if (found) return found;
  }

  // Common installation paths
  const commonPaths = [
    'C:\\Program Files (x86)\\NSIS\\makensis.exe',
    'C:\\Program Files\\NSIS\\makensis.exe'
  ];
  for (const p of commonPaths) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

// No NSIS on this PC: fetch the same NSIS build electron-builder uses and unpack it with its bundled 7-Zip
function fetchNsis() {
  const dir = path.join(ROOT, 'build', '.nsis');
  const find = (d) => {
    if (!fs.existsSync(d)) return null;
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) {
        const f = find(full);
        if (f) return f;
      } else if (ent.name.toLowerCase() === 'makensis.exe') return full;
    }
    return null;
  };
  const have = find(dir);
  if (have) return have;
  // NSIS 3.13 bundle from electron-builder-binaries (.tar.gz, unpacked with Windows' built-in tar.exe)
  fs.mkdirSync(dir, { recursive: true });
  const archive = path.join(dir, 'nsis.tar.gz');
  const url = 'https://github.com/electron-userland/electron-builder-binaries/releases/download/nsis%402.0.4/nsis-bundle-3.13.tar.gz';
  console.log('[BUILD] Downloading NSIS ' + url);
  const dl = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -UseBasicParsing -Uri $env:NSIS_URL -OutFile $env:NSIS_OUT"], {
    stdio: 'inherit',
    env: { ...process.env, NSIS_URL: url, NSIS_OUT: archive }
  });
  if (dl.status !== 0 || !fs.existsSync(archive)) return null;
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  spawnSync(tar, ['-xzf', archive, '-C', dir], { stdio: 'inherit' });
  return find(dir);
}

const makensis = findMakensis() || fetchNsis();
if (!makensis) {
  console.error('[BUILD] Error: makensis was not found and could not be downloaded. Install NSIS (nsis.sourceforge.io) and run again.');
  process.exit(1);
}
console.log(`[BUILD] Using makensis: ${makensis}`);

// 4. Compile NSIS installer
console.log('[BUILD] Compiling NSIS installer with solid LZMA compression...');
const nsiScript = path.join(ROOT, 'build', 'windows-installer.nsi');
const includeX86 = WITH_X86 && fs.existsSync(path.join(winIa32Unpacked, 'resources', 'app.asar'));
const args = [
  `-DVERSION=${VERSION}`,
  ...(includeX86 ? ['-DINCLUDE_X86'] : []),
  `-DSRC_X64=${winUnpacked}`,
  `-DSRC_X86=${winIa32Unpacked}`,
  `-DOUT_DIR=${path.join(ROOT, 'dist')}`,
  `-DICON_FILE=${path.join(ROOT, 'src', 'renderer', 'assets', 'icon.ico')}`,
  nsiScript
];

// Bundled NSIS (nsis-bundle) finds its Stubs/Include/Plugins through NSISDIR = the folder of makensis.exe
const nsisEnv = path.isAbsolute(makensis) ? { ...process.env, NSISDIR: path.dirname(makensis) } : process.env;
const nsisRun = spawnSync(makensis, args, { cwd: ROOT, stdio: 'inherit', env: nsisEnv });
if (nsisRun.status !== 0) {
  console.error('[BUILD] Error: NSIS compilation failed.');
  process.exit(1);
}

const outputFile = path.join(ROOT, 'dist', `InfinixClient-Setup-${VERSION}.exe`);
if (fs.existsSync(outputFile)) {
  const sizeMb = (fs.statSync(outputFile).size / (1024 * 1024)).toFixed(2);
  console.log(`[BUILD] SUCCESS: Installer created at ${outputFile} (${sizeMb} MB)`);
} else {
  console.log('[BUILD] Installer compilation finished.');
}
