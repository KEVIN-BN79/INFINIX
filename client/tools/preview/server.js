// Browser preview of the live renderer with a mocked window.api (UI work only; no Client logic).
// Run: node tools/preview/server.js  → http://127.0.0.1:8765/index.html  (?theme=light&lang=fa&platform=darwin&fail=1)
const http = require('http');
const fs = require('fs');
const path = require('path');

const RENDERER = path.join(__dirname, '..', '..', 'src', 'renderer');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };

http
  .createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = urlPath === '/mock.js' ? path.join(__dirname, 'mock.js') : path.join(RENDERER, path.normalize(urlPath === '/' ? '/index.html' : urlPath));
    if (!file.startsWith(RENDERER) && !file.startsWith(__dirname)) return res.writeHead(403).end();
    fs.readFile(file, (err, buf) => {
      if (err) return res.writeHead(404).end('not found');
      let body = buf;
      if (file.endsWith('index.html')) body = buf.toString().replace(/<script src="/, '<script src="mock.js"></script><script src="');
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(body);
    });
  })
  .listen(8765, '127.0.0.1', () => console.log('preview: http://127.0.0.1:8765/index.html'));
