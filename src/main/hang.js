'use strict';

// LcinoCare — App Hang Alert: tells the user when an app stops responding, and
// closes it by force when the user says so. This is the only place where
// LcinoCare ever forces an app: a stuck app cannot answer a normal Quit.

const fs = require('fs');
const path = require('path');
const native = require('./native');

const FILE = 'hang-alert.json';
const EVERY = 10000;
const PATIENCE = 10000; // on top of the 15 seconds macOS waits, so a short pause is no alarm
const QUIET = 10 * 60000; // the same app is not announced again within this time
const DAY = 86400000;

// The programs that draw the desktop, the Dock and the login are not apps to close.
const SYSTEM = (p) => p.startsWith('/System/Library/') && p !== '/System/Library/CoreServices/Finder.app';

// null: macOS did not answer.
function parse(out) {
  const [first, ...lines] = String(out).split('\n');
  if (first !== 'ok') return null;
  return lines.map((l) => l.split('\t')).filter((c) => c.length === 4 && /^\d+$/.test(c[0]) && c[2]).map(([pid, id, name, file]) => ({ pid: +pid, id: id || file || name, name, path: file }))
    .filter((a) => a.pid > 1 && !SYSTEM(a.path));
}

function create({ dataDir, probe = async () => parse(await native('hang')), now = Date.now, kill = (pid, sig) => process.kill(pid, sig), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), onAlert = () => {}, onChange = () => {} }) {
  const file = path.join(dataDir, FILE);
  const live = new Map(); // pid → the app that is stuck now
  const told = new Map(); // app → when it was announced last
  let lastLook = 0;

  function load() {
    let s = {};
    try { s = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { /* first run */ }
    const rows = (l) => (Array.isArray(l) ? l.filter((e) => e && typeof e.id === 'string' && typeof e.name === 'string') : []);
    return { on: s.on !== false, muted: rows(s.muted), log: rows(s.log).filter((e) => now() - e.at < 30 * DAY) };
  }
  function save(s) {
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(s));
    fs.renameSync(`${file}.tmp`, file);
  }
  const alive = (pid) => { try { kill(pid, 0); return true; } catch { return false; } };

  let queue = Promise.resolve(); // one look at a time, or an app is announced twice
  const inTurn = (fn) => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };

  async function look() {
    const found = await probe();
    if (!found) return false;
    const s = load();
    const at = now();
    let changed = false;
    // After sleep the old times say nothing.
    if (at - lastLook > 6 * EVERY) live.clear();
    lastLook = at;
    for (const [pid, a] of live) {
      const same = found.find((f) => f.pid === pid && f.id === a.id);
      if (same) continue;
      live.delete(pid);
      changed = true;
      if (a.last - a.since < PATIENCE) continue; // only a pause
      s.log = [{ id: a.id, name: a.name, at: a.since, ms: at - a.since, end: a.forced ? 'forced' : alive(pid) ? 'recovered' : 'closed' }, ...s.log].slice(0, 100);
      save(s);
    }
    for (const f of found) {
      if (!live.has(f.pid)) { live.set(f.pid, { ...f, since: at, announced: false, forced: false }); changed = true; }
      const a = live.get(f.pid);
      a.last = at;
      if (a.announced || !s.on || at - a.since < PATIENCE || s.muted.some((m) => m.id === a.id)) continue;
      a.announced = true;
      if (at - (told.get(a.id) ?? -Infinity) < QUIET) continue;
      told.set(a.id, at);
      onAlert(a);
    }
    if (changed) onChange();
    return true;
  }

  const status = () => inTurn(async () => {
    const ok = await look();
    const s = load();
    return { ok, on: s.on, stuck: [...live.values()].map(({ pid, id, name, since }) => ({ pid, id, name, since, muted: s.muted.some((m) => m.id === id) })), muted: s.muted, log: s.log.slice(0, 30) };
  });

  const setOn = (on) => inTurn(async () => { const s = load(); s.on = !!on; save(s); return { ok: true, on: s.on }; });

  // An app that is often busy for minutes, such as while it renders.
  const mute = (id, off) => inTurn(async () => {
    const s = load();
    const known = [...live.values(), ...s.log, ...s.muted].find((a) => a.id === id);
    if (!known) return { ok: false };
    s.muted = s.muted.filter((m) => m.id !== id);
    if (off) s.muted.push({ id, name: known.name });
    save(s);
    return { ok: true };
  });

  // Only an app that is stuck at this very moment, whatever the page still shows.
  const forceQuit = (pid) => inTurn(async () => {
    const shown = live.get(pid);
    if (!shown || !await look()) return { ok: false, reason: 'macOS did not answer. Try again.' };
    const a = live.get(pid);
    if (!a || a.id !== shown.id) return { ok: false, recovered: true };
    a.forced = true;
    for (const [sig, wait] of [['SIGTERM', 3000], ['SIGKILL', 3000]]) {
      try { kill(pid, sig); } catch { /* it is gone, or not ours: see below */ }
      for (let t = 0; t < wait && alive(pid); t += 250) await sleep(250);
      if (!alive(pid)) { await look(); return { ok: true }; }
    }
    a.forced = false;
    return { ok: false, reason: 'macOS did not let LcinoCare close it.' };
  });

  // idle: seconds since the last key or click. Nobody waits for an app then,
  // so macOS marks none and there is nothing to look for.
  function start(idle = () => 0) {
    const tick = () => { if (load().on && (live.size || idle() < 120)) inTurn(look).catch((e) => console.warn('[app hang]', String(e))); else lastLook = now(); };
    return setInterval(tick, EVERY);
  }

  return { status, setOn, mute, forceQuit, look: () => inTurn(look), start };
}

const message = (a) => ({ title: `${a.name} is not responding`, body: 'It has been stuck for about half a minute. Click to wait or to force it to close.' });

module.exports = { create, parse, message, EVERY, PATIENCE, QUIET };
