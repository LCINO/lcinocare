'use strict';

// LcinoCare — Startup Guard: notices when an app adds itself to what starts
// with the Mac, says who it is, and can turn it off again.
// Watches the three launchd folders and, once macOS lets us read them, the
// login items. Helpers an app keeps inside its own bundle are not in these
// places; macOS announces those itself.

const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const startup = require('./startup');

const FILE = 'startup-guard.json';
const OWN = 'com.lcino.lcinocare-scan'; // our own Care Schedule; our own login item is left out too
const DAY = 86400000;
const EVERY = 10 * 60000;
const { USER_AGENTS, DISABLED_DIR } = startup;
const FOLDERS = [[USER_AGENTS, 'user'], [DISABLED_DIR, 'off'], ['/Library/LaunchAgents', 'system'], ['/Library/LaunchDaemons', 'daemon']];

const run = (cmd, args, timeout = 8000) => new Promise((resolve) => {
  execFile(cmd, args, { timeout, maxBuffer: 1 << 22 }, (err, out, errOut) => resolve({ ok: !err, out: String(out || ''), err: String(errOut || '') }));
});

// ── who is behind an item ────────────────────────────────────────────────

const SHELLS = /^(ba|z|da|k|c|tc|fi)?sh$|^(node|bun|deno|osascript|env|perl|ruby|php|caffeinate)$|^python[\d.]*$/i;

// What an item runs: the program, or the script when a shell or the like runs it.
function target(job) {
  const args = Array.isArray(job.ProgramArguments) ? job.ProgramArguments.map(String) : [];
  const program = String(job.Program || args[0] || '');
  if (!SHELLS.test(path.basename(program))) return { program, script: '' };
  let script = args.slice(1).find((a) => a.startsWith('/')) || '';
  // sh -c "/path/to/tool start": drop words until it is a file
  while (args.includes('-c') && script.includes(' ') && !fs.existsSync(script)) script = script.slice(0, script.lastIndexOf(' '));
  return { program, script };
}

const appOf = (file) => (file.match(/^(.*?\/([^/]+)\.app)(\/|$)/) || [])[2] || '';

// "Developer ID Application: Google LLC (EQHXZ8M8AV)" -> Google LLC
function signer(text) {
  const first = (text.match(/^Authority=(.+)$/m) || [])[1] || '';
  if (/^(macOS )?Software Signing$/.test(first)) return 'Apple';
  if (first === 'Apple Mac OS Application Signing') return 'the App Store';
  return (first.match(/^(?:Developer ID Application|Apple Development|Apple Distribution|3rd Party Mac Developer Application): (.+?)(?: \([A-Z0-9]+\))?$/) || [])[1] || '';
}

function whenText(job) {
  const every = Number(job.StartInterval);
  if (job.KeepAlive) return 'Always running';
  const hours = Math.round(every / 3600), mins = Math.max(1, Math.round(every / 60));
  const at = job.StartCalendarInterval ? 'at set times' : !(every > 0) ? '' : mins >= 60 ? (hours === 1 ? 'every hour' : hours === 24 ? 'once a day' : `every ${hours} hours`) : mins === 1 ? 'every minute' : `every ${mins} minutes`;
  if (job.RunAtLoad) return `Starts when you sign in${at ? ` and ${at}` : ''}`;
  return at ? `Runs ${at}` : 'Starts when an app asks for it';
}

const signers = new Map(); // path + mtime -> name
async function describe(file, scope) {
  const r = await run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file]);
  let job = {};
  try { job = JSON.parse(r.out) || {}; } catch { /* unreadable: shown by its file name */ }
  const label = typeof job.Label === 'string' && job.Label ? job.Label : path.basename(file, '.plist');
  const { program, script } = target(job);
  const runs = script || program;
  let missing = false, by = '';
  if (runs.startsWith('/')) {
    try {
      const st = fs.statSync(runs);
      if (!script) {
        const key = `${runs}:${st.mtimeMs}`;
        if (!signers.has(key)) signers.set(key, signer((await run('/usr/bin/codesign', ['-dvv', runs])).err));
        by = signers.get(key);
      }
    } catch (e) { missing = e.code === 'ENOENT'; }
  }
  const app = appOf(runs);
  return { key: file, kind: 'helper', scope, label, name: app || label, app, runs, script: !!script, by, missing, when: whenText(job), empty: !runs };
}

// ── what starts with the Mac now ─────────────────────────────────────────

// A folder that cannot be read (null) is not the same as an empty one.
function names(dir) {
  try { return fs.readdirSync(dir).filter((n) => n.endsWith('.plist') && n !== `${OWN}.plist`); }
  catch (e) { return e.code === 'ENOENT' ? [] : null; }
}

async function list({ login = false, folders = FOLDERS } = {}) {
  const items = [], unread = [];
  for (const [dir, scope] of folders) {
    const found = names(dir);
    if (!found) { unread.push(dir); continue; }
    items.push(...await Promise.all(found.map((n) => describe(path.join(dir, n), scope))));
  }
  const logins = login ? await startup.loginItems() : null;
  if (logins) items.push(...logins.filter((n) => n !== 'LcinoCare').map((n) => ({ key: `login:${n}`, kind: 'login', scope: 'login', label: n, name: n, app: n, runs: '', by: '', missing: false, when: 'Opens when you sign in' })));
  else unread.push('login:');
  return { items, unread, logins: !!logins };
}

// ── the notebook ─────────────────────────────────────────────────────────

const statePath = (dir) => path.join(dir, FILE);
function load(dir) {
  let s = {};
  try { s = JSON.parse(fs.readFileSync(statePath(dir), 'utf8')) || {}; } catch { /* first run */ }
  return { on: s.on !== false, since: s.since || null, login: !!s.login, known: s.known || null, log: Array.isArray(s.log) ? s.log : [] };
}
function save(dir, s) {
  try { fs.writeFileSync(statePath(dir), JSON.stringify(s)); } catch { /* best effort */ }
}

// Compare what is there with what we know; returns the additions. The very
// first look only learns. known: { key: last time seen, or 'off' }.
function compare(s, found, now) {
  const active = found.items.filter((i) => i.scope !== 'off');
  const first = !s.known;
  const learnLogin = found.logins && !s.login;
  s.known ||= {};
  s.since ||= now;
  const added = active.filter((i) => !first && !(i.kind === 'login' && learnLogin) && !(s.known[i.key] > 0));
  for (const i of added) i.back = s.known[i.key] === 'off';
  if (found.logins) s.login = true;
  for (const i of active) s.known[i.key] = now;
  // Updaters remove and rewrite their file, so forget only after a day.
  for (const [key, seen] of Object.entries(s.known)) {
    if (seen !== 'off' && now - seen > DAY && !found.unread.some((d) => key.startsWith(d))) delete s.known[key];
  }
  s.log = [...added.map((i) => ({ at: now, key: i.key, name: i.name, back: i.back })), ...s.log].slice(0, 100);
  return added;
}

let queue = Promise.resolve(); // one look at a time, or an item is reported twice
const inTurn = (fn) => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };

const check = (dir, now = Date.now(), folders = FOLDERS) => inTurn(async () => {
  const s = load(dir);
  const found = await list({ login: s.login, folders }); // never the cause of a permission question
  const added = compare(s, found, now);
  save(dir, s);
  return s.on ? added : [];
});

const status = (dir, now = Date.now()) => inTurn(async () => {
  const s = load(dir);
  const [found, disabled] = await Promise.all([list({ login: true }), run('/bin/launchctl', ['print-disabled', `gui/${process.getuid()}`])]);
  compare(s, found, now);
  save(dir, s);
  const offInMacos = new Set([...disabled.out.matchAll(/"([^"]+)" => (?:disabled|true)/g)].map((m) => m[1]));
  const fresh = new Map();
  for (const e of s.log) if (now - e.at < 30 * DAY && !fresh.has(e.key)) fresh.set(e.key, e);
  const items = found.items.map((i) => ({
    ...i,
    off: i.scope === 'off' || (i.kind === 'helper' && i.scope !== 'daemon' && offInMacos.has(i.label)),
    canToggle: i.scope === 'off' || (i.scope === 'user' && !offInMacos.has(i.label)),
    newAt: fresh.get(i.scope === 'off' ? path.join(USER_AGENTS, path.basename(i.key)) : i.key)?.at || null
  }));
  return { ok: true, on: s.on, since: s.since, logins: found.logins, items };
});

// The user is fine with a new item: stop calling it new.
const keep = (dir, key) => inTurn(async () => { const s = load(dir); s.log = s.log.filter((e) => e.key !== key); save(dir, s); return { ok: true }; });

const setOn = (dir, on) => inTurn(async () => { const s = load(dir); s.on = !!on; save(dir, s); return { ok: true, on: s.on }; });

// Turn a helper of this user off or on, now and for the next sign-in. The page
// for Background Items goes through here too, so the guard is not surprised.
const setOff = (dir, key, off, { live = true } = {}) => inTurn(async () => {
  const file = path.resolve(String(key));
  const home = path.join(USER_AGENTS, path.basename(file));
  const label = (await describe(file, 'user')).label;
  const r = await startup.setAgentDisabled(file, off);
  if (!r.ok) return r;
  const s = load(dir);
  if (s.known) { s.known[home] = off ? 'off' : Date.now(); save(dir, s); }
  if (!live) return r;
  const gui = `gui/${process.getuid()}`;
  const l = await run('/bin/launchctl', off ? ['bootout', `${gui}/${label}`] : ['bootstrap', gui, home], 15000);
  return { ok: true, live: l.ok };
});

// ── watching ─────────────────────────────────────────────────────────────

function start(dir, onAdded) {
  let timer = null;
  const look = () => check(dir).then((added) => { if (added.length) onAdded(added); }).catch((e) => console.warn('[startup guard]', String(e)));
  const soon = () => { clearTimeout(timer); timer = setTimeout(look, 3000); }; // let the installer finish
  for (const [folder, scope] of FOLDERS) {
    if (scope === 'off') continue;
    try { fs.watch(folder, soon).on('error', () => {}); } catch { /* not there yet: the regular look covers it */ }
  }
  look();
  setInterval(look, EVERY);
}

// The words of the notification.
function message(added) {
  const i = added[0];
  if (added.length > 1) return { title: `${added.length} new items start with your Mac`, body: `${added.slice(0, 3).map((x) => x.name).join(', ')}${added.length > 3 ? ' and more' : ''}. Click to look at them.` };
  const by = i.by && i.by !== i.name ? ` It comes from ${i.by.replace(/\.$/, '')}.` : '';
  return {
    title: i.back ? `${i.name} turned itself on again` : `${i.name} now starts with your Mac`,
    body: `${i.back ? 'You had turned it off.' : `${i.when}.`}${by} Click to keep it or turn it off.`
  };
}

module.exports = { start, check, status, keep, setOn, setOff, message, target, signer, whenText, compare, list };
