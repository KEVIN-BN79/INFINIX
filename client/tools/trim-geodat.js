#!/usr/bin/env node
// Trims Xray geoip.dat / geosite.dat to the categories the Android app really uses, so the APK does not carry
// ~27 MB of rule data it never reads. Both files are a protobuf list: field 1 (repeated) = entry, and every
// entry's field 1 is its country_code / category string. Entries are copied byte for byte (no re-encoding).
//
// usage: node tools/trim-geodat.js <in.dat> <out.dat> <code> [<code> ...]
// The Android build ships the result as android/app/src/main/assets/{geoip,geosite}.dat, which override the
// copies inside libv2ray.aar. "Update rules" in the app still downloads the full official files.
'use strict';
const fs = require('fs');

function readVarint(buf, pos) {
  let result = 0;
  let shift = 0;
  for (;;) {
    if (pos >= buf.length) throw new Error('truncated varint');
    const b = buf[pos++];
    result += (b & 0x7f) * 2 ** shift;
    if (!(b & 0x80)) return [result, pos];
    shift += 7;
    if (shift > 49) throw new Error('varint too long');
  }
}

function entryCode(entry) {
  let pos = 0;
  while (pos < entry.length) {
    let key;
    [key, pos] = readVarint(entry, pos);
    const field = Math.floor(key / 8);
    const wire = key & 7;
    if (wire === 2) {
      let len;
      [len, pos] = readVarint(entry, pos);
      if (field === 1) return entry.subarray(pos, pos + len).toString('utf8');
      pos += len;
    } else if (wire === 0) {
      [, pos] = readVarint(entry, pos);
    } else {
      throw new Error('unexpected wire type ' + wire);
    }
  }
  return '';
}

function trim(input, keep) {
  const want = new Set(keep.map((c) => c.toUpperCase()));
  const out = [];
  const found = [];
  let pos = 0;
  while (pos < input.length) {
    const start = pos;
    let key;
    [key, pos] = readVarint(input, pos);
    if ((key & 7) !== 2) throw new Error('unexpected top-level wire type');
    let len;
    [len, pos] = readVarint(input, pos);
    const entry = input.subarray(pos, pos + len);
    pos += len;
    const code = entryCode(entry).toUpperCase();
    if (want.has(code)) {
      out.push(input.subarray(start, pos));
      found.push(code);
    }
  }
  return { data: Buffer.concat(out), found };
}

if (require.main === module) {
  const [inFile, outFile, ...codes] = process.argv.slice(2);
  if (!inFile || !outFile || codes.length === 0) {
    console.error('usage: node tools/trim-geodat.js <in.dat> <out.dat> <code> [<code> ...]');
    process.exit(2);
  }
  const { data, found } = trim(fs.readFileSync(inFile), codes);
  const missing = codes.filter((c) => !found.includes(c.toUpperCase()));
  if (missing.length) {
    console.error('missing categories: ' + missing.join(', '));
    process.exit(1);
  }
  fs.writeFileSync(outFile, data);
  console.log(`${outFile}: kept ${found.join(', ')} (${(data.length / 1024).toFixed(1)} KB)`);
}

module.exports = { trim };
