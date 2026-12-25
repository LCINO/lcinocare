'use strict';

// LcinoCare — DMG Mover: disk images (.dmg) that were built on this Mac move
// to a folder on another drive, one folder per project, so they do not pile up
// on the built-in disk. Off until the user picks a folder and turns it on.
//
// A file is only removed here after its copy on the other drive was read back
// and has the same SHA-256. These are left alone: downloaded files (macOS marks
// them with a quarantine note), files that are open or mounted, files a Git
// project keeps, ignored files, and files that are too new.

const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const ignore = require('./ignore');

const FILE = 'dmg-mover.json';
const MINUTE = 60000;
const WAITS = [60, 1440, 10080]; // minutes: an hour, a day, a week
const EVERY = 30 * MINUTE;
const JUST_NOW = 2 * MINUTE; // may still be written: never moved, not even by hand

const run = (cmd, args, timeout = 60000) => new Promise((resolve) => {
  execFile(cmd, args, { timeout, maxBuffer: 1 << 24 }, (err, out, errOut) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, out: String(out || ''), err: String(errOut || '') }));
});

// ── which project a file belongs to ──────────────────────────────────────

const key = (s) => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
const TAIL = /[-_ .]+(arm64|aarch64|x64|x86[-_]64|amd64|intel|apple[-_ ]?silicon|universal|mac|macos|osx|darwin|setup|installer|latest|final|release|debug|signed|unsigned|notarized)$/i;
const VAGUE = new Set(['app', 'application', 'installer', 'setup', 'build', 'output', 'out', 'electron', 'main', 'release', 'debug', 'test', 'image', 'disk', 'untitled', 'mac', 'macos', 'latest', 'dist', 'desktop']);

// "LcinoCare-1.4.0-arm64.dmg" -> LcinoCare, "Lcino-Outreach-arm64.dmg" -> Lcino Outreach
function nameOf(file) {
  let s = path.basename(file).replace(/\.dmg$/i, '').replace(/ ?\(\d+\)$/, '').replace(/[-_ ]*v?\d+\.\d+.*$/i, '');
  for (let t; (t = s.replace(TAIL, '')) !== s;) s = t;
  s = s.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  return !key(s) || /^\d+$/.test(key(s)) || VAGUE.has(key(s)) ? '' : s;
}

// The nearest folder above the file that is a project.
function projectDir(file, home) {
  for (let d = path.dirname(file); d.startsWith(home + path.sep); d = path.dirname(d)) {
    if (['package.json', '.git', 'Cargo.toml', 'Package.swift', 'pyproject.toml'].some((n) => fs.existsSync(path.join(d, n)))) return d;
  }
  return '';
}

const projectOf = (file, home) => nameOf(file) || path.basename(projectDir(file, home) || path.dirname(file));

const sha256 = (file) => new Promise((resolve, reject) => {
  const h = crypto.createHash('sha256');
  fs.createReadStream(file).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')));
});

const day = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function create({ dataDir, home = os.homedir(), volumesDir = '/Volumes', now = Date.now, deviceOf = async (p) => (await fsp.stat(p)).dev, exec = run, copy = null }) {
  const file = path.join(dataDir, FILE);
  let queue = Promise.resolve(); // one job at a time
  const inTurn = (fn) => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };

  function load() {
    let s = {};
    try { s = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { /* first run */ }
    return { on: s.on === true && typeof s.dest === 'string', dest: typeof s.dest === 'string' ? s.dest : null, wait: WAITS.includes(s.wait) ? s.wait : 1440, log: Array.isArray(s.log) ? s.log : [], half: Array.isArray(s.half) ? s.half.filter((p) => typeof p === 'string') : [] };
  }
  function save(s) {
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(s));
    fs.renameSync(`${file}.tmp`, file);
  }

  // ── the other drive ────────────────────────────────────────────────────

  const driveOf = (p) => path.join(volumesDir, path.relative(volumesDir, p).split(path.sep)[0]);
  const onDrive = (p) => p.startsWith(volumesDir + path.sep);

  // An unplugged drive can leave an empty folder behind in /Volumes. Writing
  // there would fill the built-in disk, so the device has to be another one.
  async function connected(dest) {
    if (!dest || !onDrive(dest)) return false;
    try { return await deviceOf(driveOf(dest)) !== await deviceOf(home); } catch { return false; }
  }

  async function setDest(p) {
    const dest = path.resolve(String(p));
    if (!onDrive(dest) || !await connected(dest)) return { ok: false, reason: 'Pick a folder on another drive. Inside this Mac it would free no space.' };
    try { await fsp.access(dest, fs.constants.W_OK); } catch { return { ok: false, reason: 'LcinoCare cannot write to that folder.' }; }
    const s = load(); // read last, so nothing saved meanwhile is lost
    s.dest = dest;
    save(s);
    return { ok: true };
  }

  // ── what is on this Mac ────────────────────────────────────────────────

  async function files() {
    const r = await exec('/usr/bin/find', ['-x', home, '-maxdepth', '10', '(', '-path', `${home}/Library`, '-o', '-path', `${home}/.*`, '-o', '-name', 'node_modules', '-o', '-name', '.git', '-o', '-name', '*.app', '-o', '-name', '*.photoslibrary', ')', '-prune', '-o', '-type', 'f', '-iname', '*.dmg', '-print0']);
    return r.out.split('\0').filter((f) => f && !path.basename(f).startsWith('.') && !ignore.touches(f));
  }

  const downloaded = async (f) => (await exec('/usr/bin/xattr', ['-p', 'com.apple.quarantine', f])).code === 0;

  // Moving a file that Git keeps would show up as a deletion in the project.
  // When Git cannot answer, the file stays.
  async function keptByGit(f) {
    for (let d = path.dirname(f); d.startsWith(home + path.sep); d = path.dirname(d)) {
      if (!fs.existsSync(path.join(d, '.git'))) continue;
      const r = await exec('/usr/bin/git', ['-C', path.dirname(f), 'ls-files', '--', path.basename(f)]);
      return r.code !== 0 || r.out.trim() !== '';
    }
    return false;
  }

  async function mounted() {
    const r = await exec('/usr/bin/hdiutil', ['info']);
    return r.code === 0 ? new Set([...r.out.matchAll(/^image-path\s*:\s*(.+)$/gm)].map((m) => m[1].normalize())) : null;
  }

  const open = async (f) => (await exec('/usr/sbin/lsof', ['-t', '--', f])).out.trim() !== '';

  async function find(s = load()) {
    const list = await files();
    const images = list.length ? await mounted() : null;
    const out = [];
    for (const f of list) {
      let st;
      try { st = await fsp.lstat(f); } catch { continue; }
      if (!st.isFile() || !st.size || await downloaded(f) || await keptByGit(f)) continue;
      const age = now() - Math.max(st.mtimeMs, st.birthtimeMs);
      const why = age < JUST_NOW ? 'new' : !images || images.has(f.normalize()) || await open(f) ? 'open' : '';
      out.push({ path: f, name: path.basename(f), project: projectOf(f, home), sizeBytes: st.size, madeAt: st.mtimeMs, moveAt: now() - age + s.wait * MINUTE, why });
    }
    return out.sort((a, b) => b.sizeBytes - a.sizeBytes);
  }

  // ── moving ─────────────────────────────────────────────────────────────

  // The project's folder: one that is there already, however it is spelled.
  async function folderFor(dest, project) {
    await fsp.mkdir(dest, { recursive: true });
    const there = (await fsp.readdir(dest, { withFileTypes: true })).find((e) => e.isDirectory() && key(e.name) === key(project));
    const dir = path.join(dest, there ? there.name : project.replace(/[/:]/g, ' '));
    await fsp.mkdir(dir, { recursive: true });
    return dir;
  }

  const plainCopy = copy || (async (from, to) => { const r = await exec('/bin/cp', ['-p', from, to], 30 * MINUTE); if (r.code) throw new Error(r.err.trim().split(': ').pop() || 'It could not be copied.'); });

  // Copies that were cut off, as by a drive that was unplugged. They are written
  // down before they start, so what is left of one can go when the drive is back.
  const noteHalf = (p) => { const s = load(); s.half = [...s.half, p]; save(s); };
  const dropHalf = (p) => { const s = load(); s.half = s.half.filter((x) => x !== p); save(s); };
  async function clearHalf(dest) {
    for (const p of load().half) {
      if (!/^\.lcinocare-[\w-]+\.partial$/.test(path.basename(p))) { dropHalf(p); continue; }
      if (driveOf(p) !== driveOf(dest) && !await connected(p)) continue;
      const err = await fsp.unlink(p).then(() => null, (e) => e);
      if (!err || err.code === 'ENOENT') dropHalf(p);
    }
  }

  async function moveOne(item, dest) {
    const st = await fsp.lstat(item.path);
    const dir = await folderFor(dest, item.project);
    const want = await sha256(item.path);
    const stem = item.name.slice(0, -4), ext = item.name.slice(-4);
    // The same name is common: builds often have no version in it. A copy that
    // is already there is enough, another file gets the date in its name.
    let to = null, have = false;
    for (let i = 0; i < 1000 && !to; i++) {
      const p = path.join(dir, i === 0 ? item.name : `${stem} ${day(st.mtimeMs)}${i === 1 ? '' : ` ${i}`}${ext}`);
      const other = await fsp.stat(p).catch(() => null);
      if (!other) to = p;
      else if (other.size === st.size && await sha256(p) === want) { to = p; have = true; }
    }
    if (!to) throw new Error('Too many files share this name.');
    if (!have) {
      const free = await fsp.statfs(dir);
      if (free.bavail * free.bsize < st.size + 50 * 1048576) throw new Error('The other drive is full.');
      const tmp = path.join(dir, `.lcinocare-${crypto.randomUUID()}.partial`);
      noteHalf(tmp);
      try {
        await plainCopy(item.path, tmp);
        const h = await fsp.open(tmp, 'r+');
        try { await h.sync(); } finally { await h.close(); }
        if (await sha256(tmp) !== want) throw new Error('The copy did not match, so the file stayed here.');
        await fsp.rename(tmp, to);
      } catch (err) {
        if (await connected(dest) && await fsp.unlink(tmp).then(() => true, (e) => e.code === 'ENOENT')) dropHalf(tmp);
        throw err;
      }
      dropHalf(tmp);
    }
    const after = await fsp.lstat(item.path);
    if (after.size !== st.size || after.mtimeMs !== st.mtimeMs || after.ino !== st.ino) throw new Error('It changed while it was being copied, so it stayed here.');
    await fsp.unlink(item.path);
    return { at: now(), name: item.name, project: path.basename(dir), from: item.path, to, bytes: st.size };
  }

  // paths: what the user picked by hand. Without it, everything that waited
  // long enough goes, and only while the mover is on.
  const move = (paths = null) => inTurn(async () => {
    const s = load();
    const none = { ok: true, moved: [], failed: [], bytes: 0 };
    if (!paths && !s.on) return none;
    if (!s.dest) return { ...none, ok: false, reason: 'Pick a folder on another drive first.' };
    if (!await connected(s.dest)) return { ...none, ok: false, away: true, reason: 'The other drive is not connected.' };
    await clearHalf(s.dest);
    const picked = (await find(s)).filter((i) => !i.why && (paths ? paths.includes(i.path) : i.moveAt <= now()));
    const moved = [], failed = [];
    for (const i of picked) {
      try { moved.push(await moveOne(i, s.dest)); }
      catch (err) {
        const away = !await connected(s.dest);
        failed.push({ name: i.name, reason: away ? 'The other drive was unplugged while it was being copied. The file is still on your Mac.' : String(err.message || err) });
        if (away) break;
      }
    }
    if (moved.length) { const t = load(); t.log = [...[...moved].reverse(), ...t.log].slice(0, 50); save(t); }
    return { ok: true, moved, failed, bytes: moved.reduce((n, m) => n + m.bytes, 0) };
  });

  const status = async () => {
    const s = load();
    const [there, found] = await Promise.all([connected(s.dest), find(s)]);
    return { ok: true, on: s.on, dest: s.dest, drive: s.dest ? path.basename(driveOf(s.dest)) : null, connected: there, wait: s.wait, found, log: s.log.slice(0, 10) };
  };

  const set = (change) => {
    const s = load();
    if (typeof change?.on === 'boolean') {
      if (change.on && !s.dest) return { ok: false, reason: 'Pick a folder on another drive first.' };
      s.on = change.on;
    }
    if (WAITS.includes(change?.wait)) s.wait = change.wait;
    save(s);
    return { ok: true };
  };

  // Looks every half hour, and when a drive is plugged in.
  function start(onMoved) {
    let timer = null;
    const look = () => move().then((r) => { if (r.moved.length || r.failed.length) onMoved(r); }).catch((e) => console.warn('[dmg mover]', String(e)));
    try { fs.watch(volumesDir, () => { clearTimeout(timer); timer = setTimeout(look, 10000); }).on('error', () => {}); } catch { /* the regular look covers it */ }
    setTimeout(look, MINUTE);
    setInterval(look, EVERY);
  }

  return { status, setDest, set, move, start, find };
}

const size = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
function message(r) {
  if (!r.moved.length) return { title: `${r.failed[0].name} could not be moved`, body: r.failed[0].reason };
  const n = r.moved.length;
  return { title: n === 1 ? `${r.moved[0].name} moved` : `${n} DMGs moved`, body: `${size(r.bytes)} is free again on your Mac. Click to see where ${n === 1 ? 'it is' : 'they are'}.` };
}

module.exports = { create, nameOf, projectOf, message, WAITS };
