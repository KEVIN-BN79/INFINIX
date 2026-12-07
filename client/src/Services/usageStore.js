const fs = require('fs');
const path = require('path');
const pathHelper = require('./pathHelper');

// Daily data usage (bytes through the client, all engines) & protected connection duration (seconds),
// kept for 90 days in data/usage.json (0600).
const KEEP_DAYS = 90;
let days = null; // { 'YYYY-MM-DD': { down, up, duration } }
let dirty = false;
let flushTimer = null;

function file() {
  return path.join(pathHelper.getDataDir(), 'usage.json');
}

function dayKey(d = new Date()) {
  // local calendar day, not UTC
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function load() {
  if (days) return days;
  try {
    const raw = JSON.parse(fs.readFileSync(file(), 'utf-8'));
    days = raw && typeof raw === 'object' ? raw : {};
  } catch (e) {
    days = {};
  }
  return days;
}

function flush() {
  if (!dirty || !days) return;
  const keys = Object.keys(days).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_DAYS))) delete days[k];
  try {
    fs.writeFileSync(file(), JSON.stringify(days), { mode: 0o600 });
    dirty = false;
  } catch (e) {}
}

function add(down, up, duration = 0) {
  if (!(down > 0) && !(up > 0) && !(duration > 0)) return;
  load();
  const k = dayKey();
  const d = days[k] || (days[k] = { down: 0, up: 0, duration: 0 });
  d.down += Math.max(0, down || 0);
  d.up += Math.max(0, up || 0);
  d.duration = (Number(d.duration) || 0) + Math.max(0, duration || 0);
  dirty = true;
  if (!flushTimer) {
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flush();
    }, 15000);
  }
}

function addDuration(durationSec) {
  if (!durationSec || durationSec <= 0) return;
  add(0, 0, durationSec);
}

/** Last n days (oldest first), including days without traffic. */
function getDays(n = 7) {
  load();
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const k = dayKey(d);
    out.push({
      date: k,
      down: (days[k] && days[k].down) || 0,
      up: (days[k] && days[k].up) || 0,
      duration: (days[k] && Number(days[k].duration)) || 0
    });
  }
  return out;
}

module.exports = { add, addDuration, getDays, flush, dayKey };
