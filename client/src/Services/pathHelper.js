const path = require('path');
const fs = require('fs');

const PROJECT_ROOT = path.join(__dirname, '..', '..');

function getElectronApp() {
  try {
    const { app } = require('electron');
    return app && app.getPath ? app : null;
  } catch (e) {
    return null;
  }
}

function isPackaged() {
  const app = getElectronApp();
  return !!(app && app.isPackaged);
}

function getAppDataDir() {
  // Used by tools/screenshots.js to run against throwaway demo data — dev only: an installed app must never let an
  // environment variable redirect where configs / secrets are read and written.
  if (process.env.INFINIX_DATA_DIR && !isPackaged()) return process.env.INFINIX_DATA_DIR;
  const app = getElectronApp();
  let appDataPath = app ? app.getPath('userData') : null;

  if (!appDataPath) {
    const base = process.env.APPDATA || process.env.LOCALAPPDATA || (process.platform === 'darwin' ? path.join(process.env.HOME || '', 'Library/Application Support') : path.join(process.env.HOME || '', '.config'));
    appDataPath = path.join(base, 'InfinixClient');
  }

  // Dev/portable checkout: keep data next to the project. Never for an installed (packaged) build:
  // writing inside Program Files / the .app bundle is unsafe and breaks code signing.
  if (!isPackaged() && !PROJECT_ROOT.toLowerCase().includes('program files')) {
    const localDataDir = path.join(PROJECT_ROOT, 'data');
    try {
      if (!fs.existsSync(localDataDir)) fs.mkdirSync(localDataDir, { recursive: true });
      fs.accessSync(localDataDir, fs.constants.W_OK);
      return PROJECT_ROOT;
    } catch (e) {}
  }

  if (!fs.existsSync(appDataPath)) {
    fs.mkdirSync(appDataPath, { recursive: true, mode: 0o700 });
  }
  return appDataPath;
}

function getDataDir() {
  const dataDir = path.join(getAppDataDir(), 'data');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  }
  return dataDir;
}

function getRuntimeDir() {
  const runDir = path.join(getAppDataDir(), 'run');
  if (!fs.existsSync(runDir)) {
    fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
  }
  return runDir;
}

// Core binaries: packaged builds ship them in resources/core (see package.json "build.extraResources").
// Dev: Windows uses ./core (x64) or ./core_x86, macOS uses ./core_darwin.
function getCoreDir() {
  if (isPackaged()) return path.join(process.resourcesPath, 'core');
  if (process.platform === 'darwin') return path.join(PROJECT_ROOT, 'core_darwin');
  if (process.arch === 'ia32') return path.join(PROJECT_ROOT, 'core_x86');
  return path.join(PROJECT_ROOT, 'core');
}

function exeName(base) {
  return process.platform === 'win32' ? `${base}.exe` : base;
}

module.exports = {
  getAppDataDir,
  getDataDir,
  getRuntimeDir,
  getCoreDir,
  exeName,
  isPackaged
};
