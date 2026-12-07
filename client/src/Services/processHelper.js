const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');

const RECOMMENDED_APPS_MAC = [
  { name: 'Telegram', title: 'Telegram' },
  { name: 'Google Chrome', title: 'Google Chrome' },
  { name: 'Safari', title: 'Safari' },
  { name: 'Firefox', title: 'Mozilla Firefox' },
  { name: 'Discord', title: 'Discord' },
  { name: 'Spotify', title: 'Spotify' }
];

const RECOMMENDED_APPS = [
  { name: 'Telegram.exe', title: 'Telegram Desktop' },
  { name: 'chrome.exe', title: 'Google Chrome' },
  { name: 'msedge.exe', title: 'Microsoft Edge' },
  { name: 'firefox.exe', title: 'Mozilla Firefox' },
  { name: 'Discord.exe', title: 'Discord' },
  { name: 'Spotify.exe', title: 'Spotify' },
  { name: 'Steam.exe', title: 'Steam' },
  { name: 'IDMan.exe', title: 'Internet Download Manager' }
];

// macOS: GUI apps are processes whose executable lives in *.app/Contents/MacOS/ (no extra permissions needed)
function getRunningAppsMac() {
  return new Promise((resolve) => {
    execFile('/bin/ps', ['-axo', 'comm='], { maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      const appMap = new Map();
      RECOMMENDED_APPS_MAC.forEach((a) => {
        const bundle = `/Applications/${a.name}.app`;
        appMap.set(a.name.toLowerCase(), { exeName: a.name, title: a.title, isRunning: false, iconPath: fs.existsSync(bundle) ? bundle : '' });
      });
      if (!err) {
        String(stdout).split('\n').forEach((line) => {
          if (!/\/Applications\//.test(line) || line.startsWith('/System/')) return;
          // top-level bundle only; helpers inside it are matched by bundle path at routing time
          const m = line.trim().match(/^(.*\/Applications\/(?:.*\/)?([^/]+)\.app)\/Contents\/MacOS\/[^/]+$/);
          if (!m || (line.match(/\.app\//g) || []).length !== 1) return;
          const exeName = m[2];
          if (exeName === 'INFINIX Client') return; // our own app
          const key = exeName.toLowerCase();
          if (appMap.has(key)) Object.assign(appMap.get(key), { isRunning: true, iconPath: m[1] });
          else appMap.set(key, { exeName, title: exeName, isRunning: true, iconPath: m[1] });
        });
      }
      const results = Array.from(appMap.values());
      results.sort((a, b) => (a.isRunning !== b.isRunning ? (a.isRunning ? -1 : 1) : a.exeName.localeCompare(b.exeName)));
      resolve(results);
    });
  });
}

function getRunningApps() {
  if (process.platform === 'darwin') return getRunningAppsMac();
  return new Promise((resolve) => {
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const script = "Get-Process | Where-Object { $_.MainWindowTitle -ne '' } | Select-Object -Unique ProcessName, MainWindowTitle, Path | ConvertTo-Json -Compress";

    execFile(ps, ['-NoProfile', '-NonInteractive', '-Command', script], { maxBuffer: 4 * 1024 * 1024, timeout: 15000, windowsHide: true }, (err, stdout) => {
      const appMap = new Map();

      // First add recommended apps
      RECOMMENDED_APPS.forEach((app) => {
        appMap.set(app.name.toLowerCase(), {
          exeName: app.name,
          title: app.title,
          isRunning: false
        });
      });

      if (!err && stdout.trim()) {
        try {
          let list = JSON.parse(stdout.trim());
          if (!Array.isArray(list)) list = [list];

          list.forEach((item) => {
            if (item && item.ProcessName) {
              const exeName = item.ProcessName + '.exe';
              const key = exeName.toLowerCase();
              const title = item.MainWindowTitle || '';
              const iconPath = typeof item.Path === 'string' && /\.exe$/i.test(item.Path) ? item.Path : '';

              if (appMap.has(key)) {
                const existing = appMap.get(key);
                existing.isRunning = true;
                if (iconPath) existing.iconPath = iconPath;
                if (title && !existing.title.includes(title)) {
                  existing.title = `${existing.title} - ${title}`;
                }
              } else {
                appMap.set(key, {
                  exeName,
                  title: title || exeName,
                  isRunning: true,
                  iconPath
                });
              }
            }
          });
        } catch (e) {}
      }

      const results = Array.from(appMap.values());
      // Sort running apps first, then alphabetically
      results.sort((a, b) => {
        if (a.isRunning !== b.isRunning) return a.isRunning ? -1 : 1;
        return a.exeName.localeCompare(b.exeName);
      });

      resolve(results);
    });
  });
}

module.exports = {
  RECOMMENDED_APPS,
  getRunningApps
};
