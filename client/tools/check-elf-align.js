#!/usr/bin/env node
// Google Play 16 KB page-size check: every 64-bit native library in an APK/AAB must have all PT_LOAD segments
// aligned to >= 16384. usage: node tools/check-elf-align.js <file.apk|file.aab>
'use strict';
const fs = require('fs');
const zlib = require('zlib');

function zipEntries(buf) {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('not a zip');
  let count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const out = [];
  while (count-- > 0) {
    const method = buf.readUInt16LE(off + 10);
    const csize = buf.readUInt32LE(off + 20);
    const nlen = buf.readUInt16LE(off + 28);
    const elen = buf.readUInt16LE(off + 30);
    const clen = buf.readUInt16LE(off + 32);
    const local = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nlen);
    out.push({ name, method, csize, local });
    off += 46 + nlen + elen + clen;
  }
  return out;
}

function entryData(buf, e) {
  const nlen = buf.readUInt16LE(e.local + 26);
  const elen = buf.readUInt16LE(e.local + 28);
  const raw = buf.subarray(e.local + 30 + nlen + elen, e.local + 30 + nlen + elen + e.csize);
  return e.method === 8 ? zlib.inflateRawSync(raw) : raw;
}

function minLoadAlign(elf) {
  if (elf.readUInt32BE(0) !== 0x7f454c46) return null;
  if (elf[4] !== 2) return 'elf32';
  const phoff = Number(elf.readBigUInt64LE(0x20));
  const phentsize = elf.readUInt16LE(0x36);
  const phnum = elf.readUInt16LE(0x38);
  let min = Infinity;
  for (let i = 0; i < phnum; i++) {
    const p = phoff + i * phentsize;
    if (elf.readUInt32LE(p) === 1) min = Math.min(min, Number(elf.readBigUInt64LE(p + 48)));
  }
  return min;
}

const file = process.argv[2];
if (!file) { console.error('usage: node tools/check-elf-align.js <apk|aab>'); process.exit(2); }
const buf = fs.readFileSync(file);
let bad = 0;
for (const e of zipEntries(buf)) {
  if (!/\.so$/.test(e.name) || !/(arm64-v8a|x86_64)\//.test(e.name)) continue;
  const a = minLoadAlign(entryData(buf, e));
  const ok = typeof a === 'number' && a >= 16384;
  if (!ok) bad++;
  console.log(`${ok ? 'OK  ' : 'BAD '} ${e.name}  align=${a}`);
}
process.exit(bad ? 1 : 0);
