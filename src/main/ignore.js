'use strict';

// LcinoCare — Ignore List: files and folders the user never wants to see in a
// scan. Every finder skips them and the cleaner refuses them. Kept in
// ignore.json as [{ id, label, paths, at }], one entry per thing ignored.
// Nothing here depends on the other modules, so all of them can use it.

const fs = require('fs');
const os = require('os');
const path = require('path');

let file = null;
let entries = [];
let keys = [];

const key = (p) => path.resolve(p).normalize().toLowerCase(); // APFS ignores case
const inside = (a, b) => a === b || a.startsWith(b === '/' ? b : b + path.sep);

function index() {
  keys = [...new Set(entries.flatMap((e) => e.paths).flatMap((p) => {
    let real = p;
    try { real = fs.realpathSync.native(p); } catch { /* not there now */ }
    return [key(p), key(real)];
  }))];
}

function init(dir) {
  file = path.join(dir, 'ignore.json');
  entries = [];
  try {
    entries = JSON.parse(fs.readFileSync(file, 'utf8'))
      .filter((e) => e && typeof e.id === 'string' && Array.isArray(e.paths) && e.paths.length && e.paths.every((p) => typeof p === 'string' && path.isAbsolute(p)));
  } catch { /* first run */ }
  index();
}

function save(next) {
  if (!file) return false;
  try {
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 2));
    fs.renameSync(`${file}.tmp`, file);
  } catch { return false; }
  entries = next;
  index();
  return true;
}

// True for an ignored path, anything inside it, and any folder that holds it:
// removing that folder would take the ignored one along.
function touches(p) {
  if (!keys.length || typeof p !== 'string') return false;
  const k = key(p);
  return keys.some((i) => inside(k, i) || inside(i, k));
}

function add(paths, label) {
  const list = [...new Set((Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === 'string' && path.isAbsolute(p)).map((p) => path.resolve(p)))];
  if (!list.length) return { ok: false, reason: 'There is nothing to ignore here.' };
  if (list.some((p) => inside(key(os.homedir()), key(p)))) return { ok: false, reason: 'That would hide your whole home folder. Pick something inside it.' };
  const fresh = list.filter((p) => !keys.some((i) => inside(key(p), i)));
  if (!fresh.length) return { ok: true, already: true };
  const at = Date.now();
  const entry = { id: `${at.toString(36)}-${entries.length}`, label: String(label || path.basename(fresh[0])).slice(0, 120), paths: fresh, at };
  return save([entry, ...entries]) ? { ok: true } : { ok: false, reason: 'The Ignore List could not be saved.' };
}

function remove(id) {
  return save(entries.filter((e) => e.id !== id)) ? { ok: true } : { ok: false, reason: 'The Ignore List could not be saved.' };
}

const list = () => entries.map((e) => ({ ...e }));

module.exports = { init, add, remove, list, touches };
