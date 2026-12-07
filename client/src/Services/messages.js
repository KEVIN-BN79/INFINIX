/**
 * User-facing messages of the main process in the app's UI language (same catalog as Android: src/renderer/messages.json).
 * Errors, connection statuses, update progress and ping labels go through tr(); developer logs stay English.
 */
const CATALOG = require('../renderer/messages.json');

const LANGS = ['en', 'fa', 'ru', 'ar', 'zh', 'tr'];
let lang = 'en';

function setLanguage(l) {
  if (LANGS.includes(l)) lang = l;
}

function getLanguage() {
  return lang;
}

/** tr('subBadStatus', { code: 404 }) → message in the current language (falls back to English, then the key). */
function tr(key, params) {
  const entry = CATALOG[key];
  let s = (entry && (entry[lang] || entry.en)) || key;
  if (params) {
    for (const k of Object.keys(params)) s = s.split(`{${k}}`).join(String(params[k]));
  }
  return s;
}

/** new Error in the current language: throw err('noServerSelected') */
function err(key, params) {
  const e = new Error(tr(key, params));
  e.msgKey = key;
  return e;
}

module.exports = { tr, err, setLanguage, getLanguage, LANGS };
