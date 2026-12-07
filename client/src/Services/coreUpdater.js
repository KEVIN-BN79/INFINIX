const https = require('https');
const { tr, err: msgErr } = require('./messages');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, execFileSync } = require('child_process');
const crypto = require('crypto');

// Only official release assets may be downloaded and executed.
const ALLOWED_DOWNLOAD_PREFIXES = [
  'https://github.com/SagerNet/sing-box/releases/',
  'https://github.com/XTLS/Xray-core/releases/'
];

function assertTrustedUrl(url) {
  if (typeof url !== 'string' || !ALLOWED_DOWNLOAD_PREFIXES.some((p) => url.startsWith(p)) || url.includes('..')) {
    throw msgErr('updBadUrl');
  }
}

class CoreUpdater {
  constructor(coreDir, coreManager) {
    this.coreDir = coreDir;
    this.coreManager = coreManager;
    this.expectedDigests = {}; // url -> sha256 hex, from GitHub API asset.digest
  }

  /**
   * Official SHA-256 of a release asset (GitHub API asset.digest). Updating is refused without it:
   * an unverified binary must never replace the client core.
   */
  async requireDigest(url) {
    if (!this.expectedDigests[url]) {
      try {
        await this.checkUpdates();
      } catch (e) {}
    }
    const sha = this.expectedDigests[url];
    if (!sha) throw msgErr('updNoSha');
    return sha;
  }

  /** Stop only a core running from OUR core folder (never another client app's sing-box/xray). */
  killOwnCore(name) {
    if (process.platform !== 'win32') return;
    const dir = this.coreDir.replace(/'/g, "''");
    const ps = `Get-Process '${name}' -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith('${dir}', [StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue`;
    try {
      execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore', windowsHide: true, timeout: 10000 });
    } catch (e) {}
  }

  /**
   * Helper to fetch JSON via HTTPS/HTTP following redirects
   */
  fetchJson(url, redirectCount = 0) {
    return new Promise((resolve, reject) => {
      if (redirectCount > 6) return reject(msgErr('subTooManyRedirects'));
      const client = url.startsWith('https') ? https : http;
      const options = {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 InfinixClient/2.0',
          'Accept': 'application/vnd.github.v3+json,application/json'
        },
        timeout: 15000
      };

      const req = client.get(url, options, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          return resolve(this.fetchJson(res.headers.location, redirectCount + 1));
        }

        if (res.statusCode !== 200) {
          return reject(msgErr('updBadStatus', { code: res.statusCode }));
        }

        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(raw));
          } catch (e) {
            reject(msgErr('updParseError'));
          }
        });
      });

      req.on('error', (err) => reject(msgErr('updNetError', { msg: err.message })));
      req.on('timeout', () => {
        req.destroy();
        reject(msgErr('updTimeout'));
      });
    });
  }

  /**
   * Fallback: Resolve latest release tag directly from GitHub releases redirect (no GitHub API rate limit)
   */
  resolveLatestReleaseTag(repo) {
    return new Promise((resolve) => {
      const options = {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 InfinixClient/2.0'
        },
        timeout: 12000
      };

      const req = https.get(`https://github.com/${repo}/releases/latest`, options, (res) => {
        if (res.headers.location) {
          const match = res.headers.location.match(/\/tag\/(v?[\d\.]+)/);
          if (match) return resolve(match[1]);
        }
        resolve(null);
      });

      req.on('error', () => resolve(null));
      req.on('timeout', () => {
        req.destroy();
        resolve(null);
      });
    });
  }

  /**
   * Download a binary file following redirects with dynamic progress tracking
   */
  downloadFile(url, destPath, onProgress, redirectCount = 0) {
    return new Promise((resolve, reject) => {
      if (redirectCount > 8) return reject(msgErr('subTooManyRedirects'));
      if (!/^https:\/\//i.test(url)) return reject(msgErr('updHttpsOnly'));
      const client = https;
      const options = {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 InfinixClient/2.0',
          'Accept': '*/*'
        }
      };

      const req = client.get(url, options, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          return resolve(this.downloadFile(res.headers.location, destPath, onProgress, redirectCount + 1));
        }

        if (res.statusCode !== 200) {
          return reject(msgErr('updDownloadStatus', { code: res.statusCode }));
        }

        const totalBytes = parseInt(res.headers['content-length'] || '0', 10);
        let downloadedBytes = 0;
        const fileStream = fs.createWriteStream(destPath);
        const hash = crypto.createHash('sha256');

        // 120-second idle timeout that resets on data
        res.setTimeout(120000, () => {
          res.destroy(msgErr('updStalled'));
        });

        res.on('data', (chunk) => {
          downloadedBytes += chunk.length;
          hash.update(chunk);
          fileStream.write(chunk);
          if (onProgress && totalBytes > 0) {
            const percent = Math.min(100, Math.round((downloadedBytes / totalBytes) * 100));
            onProgress({
              percent,
              downloadedBytes,
              totalBytes,
              status: tr('updDownloading', { percent })
            });
          }
        });

        res.on('end', () => {
          fileStream.end(() => resolve(hash.digest('hex')));
        });

        res.on('error', (err) => {
          fileStream.destroy();
          reject(err);
        });
      });

      req.on('error', (err) => reject(msgErr('updDownloadError', { msg: err.message })));
      req.setTimeout(60000, () => {
        req.destroy(msgErr('updConnectTimeout'));
      });
    });
  }

  /**
   * Compare two versions like v1.14.4 vs v1.13.19
   */
  compareVersions(vA, vB) {
    if (!vA || !vB) return 0;
    const cleanA = vA.replace(/^v/i, '').trim();
    const cleanB = vB.replace(/^v/i, '').trim();
    if (cleanA === cleanB) return 0;

    const partsA = cleanA.split('.').map((p) => parseInt(p, 10) || 0);
    const partsB = cleanB.split('.').map((p) => parseInt(p, 10) || 0);
    const maxLen = Math.max(partsA.length, partsB.length);

    for (let i = 0; i < maxLen; i++) {
      const a = partsA[i] || 0;
      const b = partsB[i] || 0;
      if (a > b) return 1;
      if (a < b) return -1;
    }
    return 0;
  }

  getArchAssetInfo() {
    const is32 = process.arch === 'ia32';
    return {
      is32,
      singboxAssetSuffix: is32 ? 'windows-386.zip' : 'windows-amd64.zip',
      xrayAssetName: is32 ? 'Xray-windows-32.zip' : 'Xray-windows-64.zip'
    };
  }

  /**
   * Check for updates on GitHub for both Sing-box and Xray
   */
  async checkUpdates() {
    const archInfo = this.getArchAssetInfo();
    const currentVersions = this.coreManager.getCoreVersions();
    const result = {
      success: true,
      singbox: {
        current: currentVersions.singbox,
        latest: currentVersions.singbox,
        hasUpdate: false,
        downloadUrl: null,
        assetName: null
      },
      xray: {
        current: currentVersions.xray,
        latest: currentVersions.xray,
        hasUpdate: false,
        downloadUrl: null,
        assetName: null
      }
    };

    // 1. Check Sing-box
    let singboxResolved = false;
    try {
      const singboxData = await this.fetchJson('https://api.github.com/repos/SagerNet/sing-box/releases/latest');
      if (singboxData && singboxData.tag_name) {
        const latestTag = singboxData.tag_name;
        result.singbox.latest = latestTag;
        result.singbox.releaseName = singboxData.name || latestTag;

        if (singboxData.assets && Array.isArray(singboxData.assets)) {
          const asset = singboxData.assets.find(
            (a) => a.name.includes(archInfo.singboxAssetSuffix) && !a.name.includes('legacy')
          );
          if (asset) {
            result.singbox.assetName = asset.name;
            result.singbox.downloadUrl = asset.browser_download_url;
            if (asset.digest && /^sha256:/.test(asset.digest)) this.expectedDigests[asset.browser_download_url] = asset.digest.slice(7).toLowerCase();
            singboxResolved = true;
          }
        }

        if (this.compareVersions(latestTag, currentVersions.singbox) > 0) {
          result.singbox.hasUpdate = true;
        }
      }
    } catch (err) {
      // Fallback via web redirect if API fails
    }

    if (!singboxResolved) {
      try {
        const webTag = await this.resolveLatestReleaseTag('SagerNet/sing-box');
        if (webTag) {
          result.singbox.latest = webTag;
          const verClean = webTag.replace(/^v/, '');
          result.singbox.assetName = `sing-box-${verClean}-${archInfo.singboxAssetSuffix}`;
          result.singbox.downloadUrl = `https://github.com/SagerNet/sing-box/releases/download/${webTag}/sing-box-${verClean}-${archInfo.singboxAssetSuffix}`;
          if (this.compareVersions(webTag, currentVersions.singbox) > 0) {
            result.singbox.hasUpdate = true;
          }
        }
      } catch (e2) {}
    }

    // 2. Check Xray
    let xrayResolved = false;
    try {
      const xrayData = await this.fetchJson('https://api.github.com/repos/XTLS/Xray-core/releases/latest');
      if (xrayData && xrayData.tag_name) {
        const latestTag = xrayData.tag_name;
        result.xray.latest = latestTag;
        result.xray.releaseName = xrayData.name || latestTag;

        if (xrayData.assets && Array.isArray(xrayData.assets)) {
          const asset = xrayData.assets.find((a) => a.name === archInfo.xrayAssetName);
          if (asset) {
            result.xray.assetName = asset.name;
            result.xray.downloadUrl = asset.browser_download_url;
            if (asset.digest && /^sha256:/.test(asset.digest)) this.expectedDigests[asset.browser_download_url] = asset.digest.slice(7).toLowerCase();
            xrayResolved = true;
          }
        }

        if (this.compareVersions(latestTag, currentVersions.xray) > 0) {
          result.xray.hasUpdate = true;
        }
      }
    } catch (err) {
      // Fallback
    }

    if (!xrayResolved) {
      try {
        const webTag = await this.resolveLatestReleaseTag('XTLS/Xray-core');
        if (webTag) {
          result.xray.latest = webTag;
          result.xray.assetName = archInfo.xrayAssetName;
          result.xray.downloadUrl = `https://github.com/XTLS/Xray-core/releases/download/${webTag}/${archInfo.xrayAssetName}`;
          if (this.compareVersions(webTag, currentVersions.xray) > 0) {
            result.xray.hasUpdate = true;
          }
        } else {
          result.xray.downloadUrl = `https://github.com/XTLS/Xray-core/releases/latest/download/${archInfo.xrayAssetName}`;
        }
      } catch (e2) {}
    }

    return result;
  }

  /**
   * Update Sing-box core binary
   */
  async updateSingbox(downloadUrl, onProgress) {
    if (this.coreManager.isRunning) {
      throw msgErr('updDisconnectFirst');
    }

    let targetUrl = downloadUrl;
    if (!targetUrl) {
      const archInfo = this.getArchAssetInfo();
      const tag = await this.resolveLatestReleaseTag('SagerNet/sing-box');
      if (tag) {
        const ver = tag.replace(/^v/, '');
        targetUrl = `https://github.com/SagerNet/sing-box/releases/download/${tag}/sing-box-${ver}-${archInfo.singboxAssetSuffix}`;
      } else {
        throw msgErr('updNoAsset', { core: 'Sing-box' });
      }
    }

    // Force kill any lingering sing-box process so the file is not locked
    try {
      this.killOwnCore('sing-box');
    } catch (e) {}

    await new Promise((r) => setTimeout(r, 250));

    const tempZip = path.join(os.tmpdir(), `singbox_update_${Date.now()}.zip`);
    const extractDir = path.join(os.tmpdir(), `sb_ext_${Date.now()}_${Math.random().toString(36).substring(7)}`);
    fs.mkdirSync(extractDir, { recursive: true });

    try {
      if (onProgress) onProgress({ percent: 5, status: tr('updStarting', { core: 'Sing-box' }) });
      assertTrustedUrl(targetUrl);
      const actualSha = await this.downloadFile(targetUrl, tempZip, onProgress);
      const expectedSha = await this.requireDigest(targetUrl);
      if (expectedSha !== actualSha) {
        throw msgErr('updShaMismatch');
      }

      if (onProgress) onProgress({ percent: 90, status: tr('updExtracting') });
      await this.extractZip(tempZip, extractDir);

      const foundExe = this.findFileRecursive(extractDir, 'sing-box.exe');
      if (!foundExe) {
        throw msgErr('updExeMissing', { file: 'sing-box.exe' });
      }

      // Safe replace using rename to .bak first
      const destExe = path.join(this.coreDir, 'sing-box.exe');
      const bakExe = path.join(this.coreDir, 'sing-box.exe.bak');
      try {
        if (fs.existsSync(bakExe)) fs.unlinkSync(bakExe);
        if (fs.existsSync(destExe)) fs.renameSync(destExe, bakExe);
      } catch (e) {}

      fs.copyFileSync(foundExe, destExe);

      try {
        if (fs.existsSync(bakExe)) fs.unlinkSync(bakExe);
      } catch (e) {}

      if (onProgress) onProgress({ percent: 100, status: tr('updDone', { core: 'Sing-box' }) });

      try {
        if (fs.existsSync(tempZip)) fs.unlinkSync(tempZip);
        if (fs.existsSync(extractDir)) fs.rmSync(extractDir, { recursive: true, force: true });
      } catch (e) {}

      const newVersions = this.coreManager.getCoreVersions();
      return { success: true, version: newVersions.singbox };
    } catch (err) {
      try {
        if (fs.existsSync(tempZip)) fs.unlinkSync(tempZip);
        if (fs.existsSync(extractDir)) fs.rmSync(extractDir, { recursive: true, force: true });
      } catch (e) {}
      throw err;
    }
  }

  /**
   * Update Xray-core binary & dat files
   */
  async updateXray(downloadUrl, onProgress) {
    if (this.coreManager.isRunning) {
      throw msgErr('updDisconnectFirst');
    }

    let targetUrl = downloadUrl;
    if (!targetUrl) {
      const archInfo = this.getArchAssetInfo();
      const tag = await this.resolveLatestReleaseTag('XTLS/Xray-core');
      if (tag) {
        targetUrl = `https://github.com/XTLS/Xray-core/releases/download/${tag}/${archInfo.xrayAssetName}`;
      } else {
        targetUrl = `https://github.com/XTLS/Xray-core/releases/latest/download/${archInfo.xrayAssetName}`;
      }
    }

    try {
      this.killOwnCore('xray');
    } catch (e) {}

    await new Promise((r) => setTimeout(r, 250));

    const tempZip = path.join(os.tmpdir(), `xray_update_${Date.now()}.zip`);
    const extractDir = path.join(os.tmpdir(), `xray_ext_${Date.now()}_${Math.random().toString(36).substring(7)}`);
    fs.mkdirSync(extractDir, { recursive: true });

    try {
      if (onProgress) onProgress({ percent: 5, status: tr('updStarting', { core: 'Xray-core' }) });
      assertTrustedUrl(targetUrl);
      const actualSha = await this.downloadFile(targetUrl, tempZip, onProgress);
      const expectedSha = await this.requireDigest(targetUrl);
      if (expectedSha !== actualSha) {
        throw msgErr('updShaMismatch');
      }

      if (onProgress) onProgress({ percent: 90, status: tr('updExtracting') });
      await this.extractZip(tempZip, extractDir);

      const foundExe = this.findFileRecursive(extractDir, 'xray.exe');
      if (!foundExe) {
        throw msgErr('updExeMissing', { file: 'xray.exe' });
      }

      const destExe = path.join(this.coreDir, 'xray.exe');
      const bakExe = path.join(this.coreDir, 'xray.exe.bak');
      try {
        if (fs.existsSync(bakExe)) fs.unlinkSync(bakExe);
        if (fs.existsSync(destExe)) fs.renameSync(destExe, bakExe);
      } catch (e) {}

      fs.copyFileSync(foundExe, destExe);

      try {
        if (fs.existsSync(bakExe)) fs.unlinkSync(bakExe);
      } catch (e) {}

      const geoip = this.findFileRecursive(extractDir, 'geoip.dat');
      if (geoip) {
        fs.copyFileSync(geoip, path.join(this.coreDir, 'geoip.dat'));
      }
      const geosite = this.findFileRecursive(extractDir, 'geosite.dat');
      if (geosite) {
        fs.copyFileSync(geosite, path.join(this.coreDir, 'geosite.dat'));
      }

      if (onProgress) onProgress({ percent: 100, status: tr('updDone', { core: 'Xray-core' }) });

      try {
        if (fs.existsSync(tempZip)) fs.unlinkSync(tempZip);
        if (fs.existsSync(extractDir)) fs.rmSync(extractDir, { recursive: true, force: true });
      } catch (e) {}

      const newVersions = this.coreManager.getCoreVersions();
      return { success: true, version: newVersions.xray };
    } catch (err) {
      try {
        if (fs.existsSync(tempZip)) fs.unlinkSync(tempZip);
        if (fs.existsSync(extractDir)) fs.rmSync(extractDir, { recursive: true, force: true });
      } catch (e) {}
      throw err;
    }
  }

  /**
   * Unpack ZIP archive safely with multi-method fallbacks
   */
  extractZip(zipPath, targetDir) {
    return new Promise((resolve, reject) => {
      // Arg arrays only (no shell); paths reach PowerShell through env vars, never through the script text.
      const sys32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
      const ps = path.join(sys32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const opts = { timeout: 120000, windowsHide: true, env: { ...process.env, INFINIX_ZIP: zipPath, INFINIX_DEST: targetDir } };
      // 1. Try tar.exe (fastest native utility on Windows 10/11; refuses "../" entries)
      execFile(path.join(sys32, 'tar.exe'), ['-xf', zipPath, '-C', targetDir], opts, (errTar) => {
        if (!errTar && fs.existsSync(targetDir) && fs.readdirSync(targetDir).length > 0) {
          return resolve(true);
        }

        // 2. Try PowerShell .NET ZipFile
        const psScript = 'Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($env:INFINIX_ZIP, $env:INFINIX_DEST)';
        execFile(ps, ['-NoProfile', '-NonInteractive', '-Command', psScript], opts, (errNet) => {
          if (!errNet && fs.existsSync(targetDir) && fs.readdirSync(targetDir).length > 0) {
            return resolve(true);
          }

          // 3. Fallback to Expand-Archive
          execFile(
            ps,
            ['-NoProfile', '-NonInteractive', '-Command', 'Expand-Archive -LiteralPath $env:INFINIX_ZIP -DestinationPath $env:INFINIX_DEST -Force'],
            opts,
            (errExpand, stdout, stderr) => {
              if (!errExpand && fs.existsSync(targetDir) && fs.readdirSync(targetDir).length > 0) {
                return resolve(true);
              }
              reject(msgErr('updExtractFailed', { msg: stderr || (errNet && errNet.message) || '-' }));
            }
          );
        });
      });
    });
  }

  /**
   * Helper to find a file recursively in a directory
   */
  findFileRecursive(dir, fileName) {
    if (!fs.existsSync(dir)) return null;
    const items = fs.readdirSync(dir, { withFileTypes: true });
    for (const item of items) {
      const fullPath = path.join(dir, item.name);
      if (item.isDirectory()) {
        const found = this.findFileRecursive(fullPath, fileName);
        if (found) return found;
      } else if (item.name.toLowerCase() === fileName.toLowerCase()) {
        return fullPath;
      }
    }
    return null;
  }
}

module.exports = CoreUpdater;
