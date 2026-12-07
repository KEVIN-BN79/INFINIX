// Regenerates every raster logo from build/icon.svg (the single source of truth).
// Requires rsvg-convert (brew install librsvg). Run: node tools/make_ico.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SVG = path.join(ROOT, 'build', 'icon.svg');
const ASSETS = path.join(ROOT, 'src', 'renderer', 'assets');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'infinix-ico-'));

function render(svg, size, out) {
  execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), svg, '-o', out]);
  return out;
}

// PNG-compressed multi-size ICO (supported since Windows Vista)
const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = sizes.map((s) => fs.readFileSync(render(SVG, s, path.join(tmp, `${s}.png`))));
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = 6 + 16 * sizes.length;
const dirs = sizes.map((s, i) => {
  const d = Buffer.alloc(16);
  d.writeUInt8(s >= 256 ? 0 : s, 0);
  d.writeUInt8(s >= 256 ? 0 : s, 1);
  d.writeUInt16LE(1, 4);
  d.writeUInt16LE(32, 6);
  d.writeUInt32LE(images[i].length, 8);
  d.writeUInt32LE(offset, 12);
  offset += images[i].length;
  return d;
});
fs.writeFileSync(path.join(ASSETS, 'icon.ico'), Buffer.concat([header, ...dirs, ...images]));

render(SVG, 1024, path.join(ROOT, 'build', 'icon.png'));
render(SVG, 512, path.join(ASSETS, 'app-icon.png'));
render(SVG, 1024, path.join(ASSETS, 'logo.png')); // legacy name kept so nothing shows the old logo
render(path.join(ROOT, 'build', 'trayTemplate.svg'), 16, path.join(ASSETS, 'trayTemplate.png'));
render(path.join(ROOT, 'build', 'trayTemplate.svg'), 32, path.join(ASSETS, 'trayTemplate@2x.png'));

fs.rmSync(tmp, { recursive: true, force: true });
console.log('logos regenerated from build/icon.svg');
