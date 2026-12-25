'use strict';

// LcinoCare — File Therapy.
// Sorts loose files into folders by type, gives unnamed files a real name,
// shrinks big pictures, takes MP3s out of videos, removes extra copies of the
// same file, and can put everything back.
//
// Safety rules, all enforced here rather than in the UI:
//   • Only files lying loose in Downloads, Desktop or Documents are touched.
//     Folders (and so projects, app bundles, libraries) are never entered.
//   • Callers name items by the ids of the last preview, never by path.
//   • A file that changed since the preview is left alone.
//   • Nothing is ever overwritten: a taken name becomes "name 2".
//   • Between drives, the copy is checksummed before the original goes.
//   • Extra copies go to the Trash, only after a fresh byte-for-byte match
//     with a copy that stays.
//   • A shrunk picture's original is kept in File Therapy/Originals until the
//     user sends it to the Trash. Videos are never changed.
//   • Every change is journaled, so a batch can be undone.

const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { isProtected, isProtectedLocation } = require('./cleaner');
const ignore = require('./ignore');
const media = require('./media');
const namer = require('./namer');
const { disk } = require('./space');

const FOLDER = 'File Therapy';
const ORIGINALS = 'Originals'; // inside FOLDER; never scanned

const SOURCES = [
  { id: 'downloads', label: 'Downloads', dir: 'Downloads' },
  { id: 'desktop', label: 'Desktop', dir: 'Desktop' },
  { id: 'documents', label: 'Documents', dir: 'Documents' }
];

const CATEGORIES = [
  { id: 'images', folder: 'Images', exts: 'jpg jpeg png gif heic heif webp tif tiff bmp svg avif psd ai raw cr2 cr3 nef arw dng' },
  { id: 'videos', folder: 'Videos', exts: 'mp4 mov m4v mkv avi webm mpg mpeg wmv flv 3gp' },
  { id: 'audio', folder: 'Audio', exts: 'mp3 m4a wav aac flac ogg opus aiff aif wma' },
  { id: 'pdfs', folder: 'PDFs', exts: 'pdf' },
  { id: 'text', folder: 'Text', exts: 'txt md rtf log srt vtt' },
  { id: 'documents', folder: 'Documents', exts: 'doc docx xls xlsx csv ppt pptx pages numbers key odt ods odp epub' },
  { id: 'archives', folder: 'Archives & Installers', exts: 'zip rar 7z tar gz tgz bz2 xz dmg pkg iso' }
];
const CATEGORY_BY_EXT = new Map(CATEGORIES.flatMap((c) => c.exts.split(' ').map((e) => [e, c])));

// Downloads still in progress, by browser and download manager.
const PARTIAL = /\.(crdownload|download|part|partial|opdownload|aria2|tmp|!ut|bc!)$/i;
const FRESH_MS = 15000; // written to this recently: may still be saving
// "photo (1)", "photo copy", "photo copy 2" — the name of a second copy.
const COPY_NAME = /( \(\d+\)| copy( \d+)?|-copy|_copy)$/i;

const extOf = (name) => path.extname(name).slice(1).toLowerCase();
const realOr = (p) => { try { return fs.realpathSync.native(p); } catch { return null; } };
const inside = (p, dir) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
const message = (err) => String((err && err.message) || err);

class Stopped extends Error {}

function create({ dataDir, trash, home = os.homedir(), volumesDir = '/Volumes', now = Date.now, readNames = namer.read }) {
  const settingsFile = path.join(dataDir, 'file-therapy.json');
  const journalDir = path.join(dataDir, 'file-therapy');
  let busy = false;
  let abort = false;
  let lastBatch = 0;
  let copying = null; // the running helper (cp, sips, name reader), so Stop doesn't wait for it
  let plan = new Map(); // id -> item of the last Organize preview
  let names = new Map(); // id -> item of the last Rename preview
  let shrinks = new Map(); // id -> item of the last Shrink Images preview
  let videos = new Map(); // id -> item of the last Video to MP3 preview
  let groups = new Map(); // id -> group of the last Duplicates preview

  // ── settings ────────────────────────────────────────────────────────────

  const defaultRoot = () => path.join(home, 'Documents', FOLDER);

  function settings() {
    let raw = {};
    try { raw = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) || {}; } catch { /* first run */ }
    const sources = {};
    for (const s of SOURCES) sources[s.id] = !raw.sources || raw.sources[s.id] !== false;
    return { destRoot: typeof raw.destRoot === 'string' ? raw.destRoot : defaultRoot(), sources };
  }

  function save(next) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(settingsFile, JSON.stringify(next, null, 2));
    forget();
  }

  // Files have moved or settings changed: every earlier preview is void.
  function forget() {
    plan = new Map();
    names = new Map();
    shrinks = new Map();
    videos = new Map();
    groups = new Map();
  }

  function setSources(sources) {
    const cur = settings();
    for (const s of SOURCES) if (sources && typeof sources[s.id] === 'boolean') cur.sources[s.id] = sources[s.id];
    save(cur);
  }

  // The drive a path lives on if it is an external one, else null.
  function volumeOf(p) {
    if (!inside(p, volumesDir) || p === volumesDir) return null;
    return path.join(volumesDir, path.relative(volumesDir, p).split(path.sep)[0]);
  }

  // An unplugged drive leaves no folder, or an empty one on the startup disk.
  // Writing there would quietly fill the Mac instead of the drive.
  function volumeMounted(vol) {
    try { return fs.statSync(vol).dev !== fs.statSync(volumesDir).dev; } catch { return false; }
  }

  // Turn a picked folder into the root we sort into, or explain why not.
  function rootFor(picked) {
    const real = realOr(picked);
    if (!real) return { ok: false, reason: 'That folder does not exist.' };
    const vol = volumeOf(real);
    if (vol) {
      if (!volumeMounted(vol)) return { ok: false, reason: 'That drive is not connected.' };
    } else if (real !== realOr(home) && isProtectedLocation(real)) {
      return { ok: false, reason: 'Choose a folder inside your home folder or on another drive.' };
    }
    try { fs.accessSync(real, fs.constants.W_OK); } catch { return { ok: false, reason: 'LcinoCare cannot write to that folder.' }; }
    return { ok: true, destRoot: path.basename(real) === FOLDER ? real : path.join(real, FOLDER) };
  }

  function setDest(picked) {
    const r = rootFor(picked);
    if (r.ok) save({ ...settings(), destRoot: r.destRoot });
    return r;
  }

  async function freeBytes(p) {
    for (let d = p; ; d = path.dirname(d)) {
      try { const s = await fsp.statfs(d); return s.bavail * s.bsize; } catch { if (path.dirname(d) === d) return null; }
    }
  }

  // What we show counts like System Settings; the checks before a copy use only
  // what is empty right now.
  async function shownFree(p) {
    const plain = await freeBytes(p);
    return plain === null ? null : (await disk(p)).freeBytes || plain;
  }

  // Places offered in the "Move to" menu.
  async function locations() {
    const out = [{ id: 'documents', label: 'Documents', path: path.join(home, 'Documents') }];
    let names = [];
    try { names = fs.readdirSync(volumesDir); } catch { /* none */ }
    for (const n of names) {
      const p = path.join(volumesDir, n);
      if (n.startsWith('.') || /^(Recovery|com\.apple\.TimeMachine.*)$/.test(n)) continue;
      if (realOr(p) !== p || !volumeMounted(p) || fs.existsSync(path.join(p, 'Backups.backupdb'))) continue;
      try { fs.accessSync(p, fs.constants.W_OK); } catch { continue; }
      out.push({ id: `vol:${n}`, label: n, path: p, external: true });
    }
    for (const l of out) l.freeBytes = await shownFree(l.path);
    return out;
  }

  async function overview() {
    const s = settings();
    const vol = volumeOf(s.destRoot);
    return {
      sources: SOURCES.map((x) => ({ id: x.id, label: x.label, on: s.sources[x.id] })),
      destRoot: s.destRoot,
      destLabel: vol ? path.basename(vol) : inside(s.destRoot, home) ? path.relative(home, path.dirname(s.destRoot)) || 'Home' : s.destRoot,
      destReady: !vol || volumeMounted(vol),
      locations: await locations()
    };
  }

  // ── looking at files ────────────────────────────────────────────────────

  // Why a file must be left alone, or null if it may be handled.
  function skipReason(p, st, siblings) {
    const name = path.basename(p);
    if (PARTIAL.test(name) || siblings.some((s) => s !== name && s.startsWith(`${name}.`) && PARTIAL.test(s))) return 'downloading';
    if (st.size === 0) return 'empty';
    if (now() - st.mtimeMs < FRESH_MS) return 'downloading';
    if (st.blocks === 0) return 'icloud'; // not on this Mac; reading it would download it
    if (isProtected(p)) return 'protected';
    if (ignore.touches(p)) return 'ignored';
    return null;
  }

  // Loose regular files directly inside one folder.
  async function looseFiles(dir) {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    const names = entries.map((e) => e.name);
    const files = [];
    const skipped = [];
    // A code project's own files are not clutter.
    if (names.some((n) => ['.git', 'package.json', '.env'].includes(n))) return { files, skipped };
    for (const e of entries) {
      if (e.name.startsWith('.') || !e.isFile()) continue;
      const p = path.join(dir, e.name);
      let st;
      try { st = await fsp.lstat(p); } catch { continue; }
      const reason = skipReason(p, st, names);
      if (reason) skipped.push({ name: e.name, reason });
      else files.push({ path: p, name: e.name, sizeBytes: st.size, mtimeMs: st.mtimeMs, birthMs: st.birthtimeMs, dev: st.dev, ino: st.ino });
    }
    return { files, skipped };
  }

  async function sourceFiles() {
    const s = settings();
    const files = [];
    const skipped = [];
    const blocked = [];
    for (const src of SOURCES) {
      if (!s.sources[src.id]) continue;
      try {
        const r = await looseFiles(path.join(home, src.dir));
        files.push(...r.files.map((f) => ({ ...f, source: src.label })));
        skipped.push(...r.skipped);
      } catch (err) {
        if (err.code !== 'ENOENT') blocked.push(src.label);
      }
    }
    return { files, skipped, blocked };
  }

  function sha256(p) {
    return new Promise((resolve, reject) => {
      const h = crypto.createHash('sha256');
      const stream = fs.createReadStream(p, { highWaterMark: 1024 * 1024 });
      stream.on('data', (d) => { if (abort) stream.destroy(new Stopped('Stopped.')); else h.update(d); });
      stream.on('error', reject);
      stream.on('end', () => resolve(h.digest('hex')));
    });
  }

  async function unchanged(f) {
    let st;
    try { st = await fsp.lstat(f.path); } catch { throw new Error('No longer there.'); }
    if (!st.isFile() || st.size !== f.sizeBytes || st.mtimeMs !== f.mtimeMs) throw new Error('Changed since the preview.');
    return st;
  }

  // ── moving ──────────────────────────────────────────────────────────────

  // Put `from` at dir/name without ever replacing a file. An exclusive empty
  // placeholder claims the name; renaming over our own placeholder is atomic.
  async function claimAndRename(from, dir, name) {
    const ext = path.extname(name);
    const stem = name.slice(0, name.length - ext.length);
    for (let i = 1; i < 10000; i++) {
      const to = path.join(dir, i === 1 ? name : `${stem} ${i}${ext}`);
      try {
        await (await fsp.open(to, 'wx')).close();
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
        // The name is "taken" by the file itself when only its case changes.
        if (to !== from && to.normalize().toLowerCase() === from.normalize().toLowerCase() && await sameFile(from, to)) {
          await fsp.rename(from, to);
          return to;
        }
        continue;
      }
      try {
        await fsp.rename(from, to);
        return to;
      } catch (err) {
        await fsp.unlink(to).catch(() => {});
        throw err;
      }
    }
    throw new Error('Too many files share this name.');
  }

  // cp -p keeps dates, Finder tags and other metadata; Node's copyFile does not.
  function copyWithMetadata(from, to) {
    return new Promise((resolve, reject) => {
      copying = execFile('/bin/cp', ['-p', from, to], (err, _out, stderr) => {
        copying = null;
        if (abort) reject(new Stopped('Stopped.'));
        else if (err) reject(new Error(String(stderr || err.message).trim().split(': ').pop()));
        else resolve();
      });
    });
  }

  async function sameFile(a, b) {
    const [x, y] = await Promise.all([fsp.lstat(a), fsp.lstat(b)]);
    return x.dev === y.dev && x.ino === y.ino && x.nlink === 1;
  }

  // Copy with metadata, prove the copy is identical, then give it its name.
  async function verifiedCopy(from, st, dir, name, expectedSha = null) {
    const free = await freeBytes(dir);
    if (free !== null && free < st.size + 50 * 1024 * 1024) throw new Error('Not enough free space on that drive.');
    const tmp = path.join(dir, `.lcinocare-${crypto.randomUUID()}.partial`);
    try {
      await copyWithMetadata(from, tmp);
      const h = await fsp.open(tmp, 'r+');
      try { await h.sync(); } finally { await h.close(); }
      const want = await sha256(from);
      if ((expectedSha && want !== expectedSha) || await sha256(tmp) !== want) throw new Error('The copy did not match the original.');
      return await claimAndRename(tmp, dir, name);
    } catch (err) {
      await fsp.unlink(tmp).catch(() => {});
      throw err;
    }
  }

  async function move(from, st, dir, name) {
    await fsp.mkdir(dir, { recursive: true });
    if ((await fsp.stat(dir)).dev === st.dev) return claimAndRename(from, dir, name);
    const to = await verifiedCopy(from, st, dir, name);
    try {
      const after = await fsp.lstat(from);
      if (after.size !== st.size || after.mtimeMs !== st.mtimeMs) throw new Error('Changed while it was being copied.');
      await fsp.unlink(from);
    } catch (err) {
      await fsp.unlink(to).catch(() => {}); // the original stays, so drop the copy
      throw err;
    }
    return to;
  }

  // ── journal ─────────────────────────────────────────────────────────────

  const journalPath = (id) => path.join(journalDir, `${id}.jsonl`);
  const append = (id, line) => fs.appendFileSync(journalPath(id), `${JSON.stringify(line)}\n`);

  function startBatch(kind, extra = {}) {
    fs.mkdirSync(journalDir, { recursive: true });
    lastBatch = Math.max(now(), lastBatch + 1); // undo relies on a strict order
    const id = `${lastBatch}-${crypto.randomBytes(3).toString('hex')}`;
    append(id, { batch: id, kind, at: new Date(lastBatch).toISOString(), ...extra });
    return id;
  }

  function readBatch(id) {
    if (!/^\d+-[0-9a-f]+$/.test(String(id))) return null;
    let text;
    try { text = fs.readFileSync(journalPath(id), 'utf8'); } catch { return null; }
    const lines = [];
    for (const l of text.split('\n')) { try { if (l) lines.push(JSON.parse(l)); } catch { /* cut off by a crash */ } }
    if (!lines.length || !lines[0].batch) return null;
    const undone = new Set(lines.filter((l) => l.undone !== undefined).map((l) => l.undone));
    const gone = new Set(lines.filter((l) => l.gone !== undefined).map((l) => l.gone)); // original sent to the Trash
    const entries = lines.filter((l) => l.from).map((e, i) => ({ ...e, i, undone: undone.has(i), gone: gone.has(i) }));
    return { ...lines[0], id, entries };
  }

  function batches() {
    let names = [];
    try { names = fs.readdirSync(journalDir); } catch { return []; }
    return names.filter((n) => n.endsWith('.jsonl')).map((n) => readBatch(n.slice(0, -6))).filter((b) => b && b.entries.length)
      .sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
  }

  function history() {
    return batches().slice(0, 50).map((b) => ({
      id: b.id,
      kind: b.kind,
      at: b.at,
      count: b.entries.length,
      left: b.entries.filter((e) => !e.undone && !e.gone).length,
      originals: b.kind === 'shrink' ? b.entries.filter((e) => !e.undone && !e.gone).length : 0,
      gone: b.entries.filter((e) => e.gone).length,
      bytes: b.entries.reduce((s, e) => s + (b.kind === 'shrink' ? e.size - e.madeSize : b.kind === 'mp3' ? e.madeSize : e.size || 0), 0),
      destRoot: b.destRoot || null,
      sample: b.entries.slice(0, 3).map((e) => (b.kind === 'rename' ? `${path.basename(e.from)} → ${path.basename(e.to)}` : path.basename(e.from)))
    }));
  }

  // ── one job at a time ───────────────────────────────────────────────────

  async function job(work) {
    if (busy) return { ok: false, reason: 'File Therapy is already working. Try again in a moment.' };
    busy = true;
    abort = false;
    try {
      return await work();
    } catch (err) {
      return err instanceof Stopped ? { ok: false, stopped: true, reason: 'Stopped.' } : { ok: false, reason: message(err) };
    } finally {
      busy = false;
      abort = false;
    }
  }

  // The file behind a preview id, for thumbnails.
  function pathOf(id) {
    if (plan.has(id)) return plan.get(id).path;
    for (const m of [names, shrinks, videos]) if (m.has(id)) return m.get(id).path;
    for (const files of groups.values()) for (const f of files) if (f.id === id) return f.path;
    return null;
  }

  function cancel() {
    if (busy) {
      abort = true;
      if (copying) copying.kill();
    }
    return busy;
  }

  // ── organize ────────────────────────────────────────────────────────────

  const preview = () => job(async () => {
    const { destRoot } = settings();
    const { files, skipped, blocked } = await sourceFiles();
    plan = new Map();
    const items = [];
    for (const f of files) {
      const cat = CATEGORY_BY_EXT.get(extOf(f.name));
      if (!cat) { skipped.push({ name: f.name, reason: 'unknown' }); continue; }
      const id = crypto.randomUUID();
      plan.set(id, { ...f, category: cat, destRoot });
      items.push({ id, name: f.name, path: f.path, source: f.source, sizeBytes: f.sizeBytes, mtimeMs: f.mtimeMs, category: cat.id });
    }
    items.sort((a, b) => a.name.localeCompare(b.name));
    return { ok: true, items, skipped, blocked, categories: CATEGORIES.map(({ id, folder }) => ({ id, folder })) };
  });

  const organize = (ids, onProgress = () => {}) => job(async () => {
    const items = [...new Set(Array.isArray(ids) ? ids : [])].map((id) => plan.get(id)).filter(Boolean);
    if (!items.length) return { ok: false, reason: 'Nothing to organize. Refresh the list and try again.' };
    const { destRoot } = settings();
    const vol = volumeOf(destRoot);
    if (vol && !volumeMounted(vol)) return { ok: false, reason: `${path.basename(vol)} is not connected. Plug it in or choose another place.` };
    const batchId = startBatch('organize', { destRoot });
    const failed = [];
    let moved = 0;
    let bytes = 0;
    let stopped = false;
    for (let i = 0; i < items.length; i++) {
      const f = items[i];
      if (abort) { stopped = true; break; }
      onProgress({ done: i, total: items.length, name: f.name });
      try {
        const st = await unchanged(f);
        const to = await move(f.path, st, path.join(destRoot, f.category.folder), f.name);
        try {
          append(batchId, { from: f.path, to, size: f.sizeBytes });
        } catch (err) { // no record means no Undo, so don't leave it moved
          await move(to, await fsp.lstat(to), path.dirname(f.path), f.name);
          throw err;
        }
        moved += 1;
        bytes += f.sizeBytes;
      } catch (err) {
        if (err instanceof Stopped) { stopped = true; break; }
        failed.push({ name: f.name, reason: message(err) });
      }
    }
    onProgress({ done: items.length, total: items.length, name: '' });
    forget();
    if (!moved) fs.rmSync(journalPath(batchId), { force: true });
    return { ok: true, batchId: moved ? batchId : null, moved, bytes, failed, stopped, destRoot };
  });

  // ── duplicates ──────────────────────────────────────────────────────────

  // Loose files plus everything File Therapy has already sorted.
  async function looseAndSorted() {
    const { files, blocked } = await sourceFiles();
    const { destRoot } = settings();
    for (const c of CATEGORIES) {
      try {
        const r = await looseFiles(path.join(destRoot, c.folder));
        files.push(...r.files.map((f) => ({ ...f, source: `${FOLDER} / ${c.folder}`, sorted: true })));
      } catch { /* not created yet */ }
    }
    // Two names for one file on disk (hard links) are not two copies.
    const seen = new Set();
    return { blocked, files: files.filter((f) => { const k = `${f.dev}:${f.ino}`; return !seen.has(k) && seen.add(k); }) };
  }

  // Best copy first: already sorted, then without a "copy" name, then oldest.
  const rank = (f) => (f.sorted ? 0 : 2) + (COPY_NAME.test(path.parse(f.name).name) ? 1 : 0);

  const findDuplicates = (onProgress = () => {}) => job(async () => {
    const { files, blocked } = await looseAndSorted();
    groups = new Map();
    const bySize = new Map();
    for (const f of files) bySize.set(f.sizeBytes, [...(bySize.get(f.sizeBytes) || []), f]);
    const toHash = [...bySize.values()].filter((g) => g.length > 1).flat();
    const byHash = new Map();
    for (let i = 0; i < toHash.length; i++) {
      if (abort) throw new Stopped('Stopped.');
      onProgress({ done: i, total: toHash.length, name: toHash[i].name });
      let sha;
      try { sha = await sha256(toHash[i].path); } catch (err) { if (err instanceof Stopped) throw err; continue; }
      const key = `${toHash[i].sizeBytes}:${sha}`;
      byHash.set(key, [...(byHash.get(key) || []), { ...toHash[i], id: crypto.randomUUID(), sha }]);
    }
    const out = [];
    for (const same of byHash.values()) {
      if (same.length < 2) continue;
      same.sort((a, b) => rank(a) - rank(b) || a.birthMs - b.birthMs || a.path.localeCompare(b.path));
      const id = crypto.randomUUID();
      groups.set(id, same);
      out.push({
        id,
        sizeBytes: same[0].sizeBytes,
        files: same.map((f) => ({ id: f.id, name: f.name, path: f.path, source: f.source, mtimeMs: f.mtimeMs }))
      });
    }
    out.sort((a, b) => b.sizeBytes * (b.files.length - 1) - a.sizeBytes * (a.files.length - 1));
    return { ok: true, groups: out, checked: files.length, blocked };
  });

  const removeDuplicates = (ids, onProgress = () => {}) => job(async () => {
    const wanted = new Set(Array.isArray(ids) ? ids : []);
    const work = [];
    for (const files of groups.values()) {
      const remove = files.filter((f) => wanted.has(f.id));
      if (!remove.length) continue;
      if (remove.length === files.length) return { ok: false, reason: `Keep at least one copy of ${files[0].name}.` };
      work.push({ keep: files.find((f) => !wanted.has(f.id)), remove });
    }
    if (!work.length) return { ok: false, reason: 'Nothing selected. Refresh the list and try again.' };
    const total = work.reduce((s, w) => s + w.remove.length, 0);
    const batchId = startBatch('duplicates');
    const failed = [];
    let removed = 0;
    let bytes = 0;
    let done = 0;
    let stopped = false;
    for (const { keep, remove } of work) {
      if (abort) { stopped = true; break; }
      let keepError = null;
      try {
        await unchanged(keep);
        if (await sha256(keep.path) !== keep.sha) keepError = 'The copy to keep has changed.';
      } catch (err) {
        if (err instanceof Stopped) { stopped = true; break; }
        keepError = 'The copy to keep has changed or is gone.';
      }
      for (const f of remove) {
        if (abort) { stopped = true; break; }
        onProgress({ done: done++, total, name: f.name });
        if (keepError) { failed.push({ name: f.name, reason: keepError }); continue; }
        try {
          await unchanged(f);
          if (await sha256(f.path) !== keep.sha) throw new Error('Changed since the preview.');
          await trash(f.path);
          append(batchId, { from: f.path, keep: keep.path, sha: f.sha, size: f.sizeBytes, mtimeMs: f.mtimeMs });
          removed += 1;
          bytes += f.sizeBytes;
        } catch (err) {
          if (err instanceof Stopped) { stopped = true; break; }
          failed.push({ name: f.name, reason: message(err) });
        }
      }
      if (stopped) break;
    }
    onProgress({ done: total, total, name: '' });
    forget();
    if (!removed) fs.rmSync(journalPath(batchId), { force: true });
    return { ok: true, batchId: removed ? batchId : null, removed, bytes, failed, stopped };
  });

  // ── rename ──────────────────────────────────────────────────────────────

  // Suggest names for files whose current name says nothing. Changes nothing.
  const suggestNames = (onProgress = () => {}) => job(async () => {
    const { files, blocked } = await looseAndSorted();
    names = new Map();
    const work = files.map((f) => ({ ...f, category: (CATEGORY_BY_EXT.get(extOf(f.name)) || {}).id }))
      .filter((f) => f.category && namer.isVague(path.parse(f.name).name));
    onProgress({ done: 0, total: work.length, name: work.length ? work[0].name : '' });
    const found = await readNames(work, {
      isStopped: () => abort,
      onChild: (c) => { copying = c; },
      onResult: (i) => onProgress({ done: i + 1, total: work.length, name: work[i + 1] ? work[i + 1].name : '' })
    });
    if (abort) throw new Stopped('Stopped.');
    // Show the name each file will really get: taken names are numbered here.
    const taken = new Map();
    const free = (dir, stem, ext) => {
      if (!taken.has(dir)) taken.set(dir, new Set(fs.readdirSync(dir).map((n) => n.normalize().toLowerCase())));
      for (let i = 1; ; i++) {
        const s = i === 1 ? stem : `${stem} ${i}`;
        const key = `${s}${ext}`.normalize().toLowerCase();
        if (!taken.get(dir).has(key)) { taken.get(dir).add(key); return s; }
      }
    };
    const items = work.map((f, i) => {
      const id = crypto.randomUUID();
      const ext = path.extname(f.name);
      const s = namer.suggest(found[i], { category: f.category, dateMs: Math.min(f.birthMs || f.mtimeMs, f.mtimeMs) });
      names.set(id, f);
      return { id, name: f.name, ext, suggested: free(path.dirname(f.path), s.name, ext), why: s.why, category: f.category, source: f.source, sizeBytes: f.sizeBytes };
    });
    return { ok: true, items, checked: files.length, blocked };
  });

  // picks: [{ id, name }] where name is what the user approved, without the
  // extension. The extension and the folder never change.
  const rename = (picks, onProgress = () => {}) => job(async () => {
    const work = [];
    const seen = new Set();
    for (const p of Array.isArray(picks) ? picks : []) {
      const f = p && names.get(p.id);
      if (!f || seen.has(p.id)) continue;
      seen.add(p.id);
      work.push({ f, stem: namer.cleanName(p.name, 120) });
    }
    if (!work.length) return { ok: false, reason: 'Nothing to rename. Refresh the list and try again.' };
    const batchId = startBatch('rename');
    const failed = [];
    let done = 0;
    let stopped = false;
    for (let i = 0; i < work.length; i++) {
      const { f, stem } = work[i];
      if (abort) { stopped = true; break; }
      onProgress({ done: i, total: work.length, name: f.name });
      try {
        if (!stem) throw new Error('The new name is empty.');
        const name = `${stem}${path.extname(f.name)}`;
        await unchanged(f);
        if (name === f.name) continue;
        const to = await claimAndRename(f.path, path.dirname(f.path), name);
        try {
          append(batchId, { from: f.path, to, size: f.sizeBytes });
        } catch (err) { // no record means no Undo, so put the name back
          await claimAndRename(to, path.dirname(f.path), f.name);
          throw err;
        }
        done += 1;
      } catch (err) {
        failed.push({ name: f.name, reason: message(err) });
      }
    }
    onProgress({ done: work.length, total: work.length, name: '' });
    forget();
    if (!done) fs.rmSync(journalPath(batchId), { force: true });
    return { ok: true, batchId: done ? batchId : null, renamed: done, failed, stopped };
  });

  // ── shrink images ───────────────────────────────────────────────────────

  const onChild = (c) => { copying = c; if (c && abort) c.kill(); };
  // A helper that Stop killed reports a failure; tell the two apart.
  const failure = (err) => (abort ? new Stopped('Stopped.') : err);

  async function withTemp(work) {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'lcinocare-'));
    try { return await work(tmp); } finally { await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {}); }
  }

  function destProblem() {
    const { destRoot } = settings();
    const vol = volumeOf(destRoot);
    return vol && !volumeMounted(vol) ? `${path.basename(vol)} is not connected. Plug it in or choose another place in Organize.` : null;
  }

  const SHRINK_MIN = 300 * 1024; // smaller pictures are not worth it
  const WORTH = 0.85; // keep only results at least this much smaller

  // Make each smaller copy for real in a temporary folder, so the sizes shown
  // are the sizes the user gets. Changes nothing.
  const findLarge = (onProgress = () => {}) => job(() => withTemp(async (tmp) => {
    const { files, blocked } = await looseAndSorted();
    shrinks = new Map();
    const work = files.filter((f) => ['jpg', 'jpeg', 'png'].includes(extOf(f.name)) && f.sizeBytes >= SHRINK_MIN);
    const items = [];
    for (let i = 0; i < work.length; i++) {
      const f = work[i];
      if (abort) throw new Stopped('Stopped.');
      onProgress({ done: i, total: work.length, name: f.name });
      const out = path.join(tmp, `${i}.jpg`);
      try {
        if (!await media.canShrink(f.path, onChild)) continue;
        const newSize = await media.shrink(f.path, out, onChild);
        if (newSize > f.sizeBytes * WORTH) continue;
        const id = crypto.randomUUID();
        shrinks.set(id, f);
        items.push({ id, name: f.name, source: f.source, sizeBytes: f.sizeBytes, newSize, toJpg: extOf(f.name) === 'png' });
      } catch (err) {
        if (abort) throw failure(err); // otherwise unreadable: leave it out
      } finally {
        await fsp.unlink(out).catch(() => {});
      }
    }
    onProgress({ done: work.length, total: work.length, name: '' });
    items.sort((a, b) => (b.sizeBytes - b.newSize) - (a.sizeBytes - a.newSize));
    return { ok: true, items, checked: work.length, blocked };
  }));

  // Finder tags, comments and download source, which sips drops.
  async function copyTags(from, to) {
    const x = (args) => new Promise((resolve) => { execFile('/usr/bin/xattr', args, { maxBuffer: 4e6 }, (err, out) => resolve(err ? '' : out)); });
    for (const name of (await x([from])).split('\n')) {
      if (!/^com\.apple\.(metadata:|FinderInfo)/.test(name)) continue;
      const hex = (await x(['-px', name, from])).replace(/\s/g, '');
      if (hex) await x(['-wx', name, hex, to]);
    }
  }

  async function shrinkOne(f, destRoot, batchId) {
    const dir = path.dirname(f.path);
    const tmp = path.join(dir, `.lcinocare-${crypto.randomUUID()}.jpg`);
    try {
      const free = await freeBytes(dir);
      if (free !== null && free < f.sizeBytes + 50 * 1024 * 1024) throw new Error('Not enough free space.');
      await unchanged(f);
      const madeSize = await media.shrink(f.path, tmp, onChild);
      if (madeSize > f.sizeBytes * WORTH) throw new Error('It would not get much smaller.');
      await copyTags(f.path, tmp);
      const st = await unchanged(f);
      await fsp.utimes(tmp, st.atime, st.mtime);
      const to = await move(f.path, st, path.join(destRoot, ORIGINALS), f.name);
      let made = null;
      try {
        const ext = path.extname(f.name);
        made = await claimAndRename(tmp, dir, extOf(f.name) === 'png' ? `${f.name.slice(0, -ext.length)}.jpg` : f.name);
        append(batchId, { from: f.path, to, made, size: f.sizeBytes, madeSize, madeMs: (await fsp.stat(made)).mtimeMs });
      } catch (err) {
        if (made) await fsp.unlink(made).catch(() => {}); // ours, made a moment ago
        await move(to, await fsp.lstat(to), dir, f.name);
        throw err;
      }
      return madeSize;
    } finally {
      await fsp.unlink(tmp).catch(() => {});
    }
  }

  // Runs `each` over the chosen preview items and reports like the other jobs.
  async function convert(kind, ids, found, onProgress, each) {
    const items = [...new Set(Array.isArray(ids) ? ids : [])].map((id) => found.get(id)).filter(Boolean);
    if (!items.length) return { ok: false, reason: 'Nothing selected. Refresh the list and try again.' };
    const problem = destProblem();
    if (problem) return { ok: false, reason: problem };
    const { destRoot } = settings();
    const batchId = startBatch(kind, { destRoot });
    const failed = [];
    let done = 0;
    let before = 0;
    let after = 0;
    let stopped = false;
    for (let i = 0; i < items.length; i++) {
      const f = items[i];
      if (abort) { stopped = true; break; }
      const report = (part) => onProgress({ done: i + part, total: items.length, name: f.name });
      report(0);
      try {
        after += await each(f, destRoot, batchId, report);
        before += f.sizeBytes;
        done += 1;
      } catch (err) {
        if (failure(err) instanceof Stopped) { stopped = true; break; }
        failed.push({ name: f.name, reason: message(err) });
      }
    }
    onProgress({ done: items.length, total: items.length, name: '' });
    forget();
    if (!done) fs.rmSync(journalPath(batchId), { force: true });
    return { ok: true, batchId: done ? batchId : null, done, before, after, failed, stopped, destRoot };
  }

  const shrink = (ids, onProgress = () => {}) => job(() => convert('shrink', ids, shrinks, onProgress, shrinkOne));

  // The user is happy with the smaller pictures: free the space.
  const trashOriginals = (id) => job(async () => {
    const batch = readBatch(id);
    const todo = batch && batch.kind === 'shrink' ? batch.entries.filter((e) => !e.undone && !e.gone) : [];
    if (!todo.length) return { ok: false, reason: 'There are no originals left to remove.' };
    const failed = [];
    let removed = 0;
    let bytes = 0;
    for (const e of todo) {
      if (abort) break;
      try {
        // Never drop the original unless the smaller picture still exists.
        const later = trail(e.made, id);
        const st = await fsp.lstat(later.length ? later[later.length - 1].to : e.made).catch(() => null);
        if (!st || !st.isFile() || !st.size) throw new Error('The smaller picture is gone, so the original was kept.');
        await trash(e.to);
        append(id, { gone: e.i });
        removed += 1;
        bytes += e.size;
      } catch (err) {
        failed.push({ name: path.basename(e.from), reason: message(err) });
      }
    }
    await fsp.rmdir(path.join(batch.destRoot, ORIGINALS)).catch(() => {});
    return { ok: true, removed, bytes, failed };
  });

  // ── video to MP3 ────────────────────────────────────────────────────────

  const findVideos = (onProgress = () => {}) => job(async () => {
    const { files, blocked } = await looseAndSorted();
    videos = new Map();
    const work = files.filter((f) => (CATEGORY_BY_EXT.get(extOf(f.name)) || {}).id === 'videos');
    const audioDir = path.join(settings().destRoot, 'Audio');
    const items = [];
    const skipped = [];
    for (let i = 0; i < work.length; i++) {
      const f = work[i];
      if (abort) throw new Stopped('Stopped.');
      onProgress({ done: i, total: work.length, name: f.name });
      if (!media.VIDEO_EXTS.has(extOf(f.name))) { skipped.push({ name: f.name, reason: 'format' }); continue; }
      const sound = await media.soundInfo(f.path, onChild);
      if (abort) throw new Stopped('Stopped.');
      if (!sound) { skipped.push({ name: f.name, reason: 'silent' }); continue; }
      const id = crypto.randomUUID();
      videos.set(id, { ...f, seconds: sound.seconds });
      items.push({ id, name: f.name, source: f.source, sizeBytes: f.sizeBytes, seconds: sound.seconds, newSize: media.mp3Size(sound.seconds), exists: fs.existsSync(path.join(audioDir, `${path.parse(f.name).name}.mp3`)) });
    }
    onProgress({ done: work.length, total: work.length, name: '' });
    items.sort((a, b) => a.name.localeCompare(b.name));
    return { ok: true, items, skipped, blocked };
  });

  const toMp3 = (ids, onProgress = () => {}) => job(() => convert('mp3', ids, videos, onProgress, (f, destRoot, batchId, report) => withTemp(async (tmp) => {
    const dir = path.join(destRoot, 'Audio');
    await fsp.mkdir(dir, { recursive: true });
    const room = async (p, need) => { const free = await freeBytes(p); if (free !== null && free < need + 100 * 1024 * 1024) throw new Error('Not enough free space.'); };
    await room(tmp, media.wavSize(f.seconds));
    await room(dir, media.mp3Size(f.seconds));
    await unchanged(f);
    const part = path.join(dir, `.lcinocare-${crypto.randomUUID()}.mp3`);
    try {
      const madeSize = await media.toMp3(f.path, part, path.join(tmp, 'sound.wav'), { onChild, onProgress: report });
      const made = await claimAndRename(part, dir, `${path.parse(f.name).name}.mp3`);
      try {
        append(batchId, { from: f.path, made, size: f.sizeBytes, madeSize, madeMs: (await fsp.stat(made)).mtimeMs });
      } catch (err) {
        await fsp.unlink(made).catch(() => {});
        throw err;
      }
      return madeSize;
    } finally {
      await fsp.unlink(part).catch(() => {});
    }
  })));

  // ── undo ────────────────────────────────────────────────────────────────

  // The later moves and renames of the file that a batch left at p.
  function trail(p, sinceId) {
    const out = [];
    const later = batches().reverse();
    const start = later.findIndex((b) => b.id === sinceId);
    for (const b of later.slice(start + 1)) {
      for (const e of b.entries) {
        if (!e.to || e.undone || e.from !== p) continue;
        p = e.gone ? e.made : e.to; // a shrunk picture stands in once its original is in the Trash
        out.push({ ...e, batch: b.id, to: p });
      }
    }
    return out;
  }

  // Take away a file we made (a smaller picture, an MP3), wherever it was moved
  // since. If the user has edited it, it is theirs now and stays.
  async function removeMade(e, batchId) {
    const later = trail(e.made, batchId);
    const at = later.length ? later[later.length - 1].to : e.made;
    let st;
    try { st = await fsp.lstat(at); } catch { return; }
    if (!st.isFile() || st.size !== e.madeSize || Math.abs(st.mtimeMs - e.madeMs) > 2000) return;
    await trash(at);
    for (const l of later) append(l.batch, { undone: l.i });
  }

  const undo = (id, onProgress = () => {}) => job(async () => {
    const batch = readBatch(id);
    if (!batch) return { ok: false, reason: 'This change is no longer in the history.' };
    const todo = batch.entries.filter((e) => !e.undone && !e.gone).reverse();
    if (!todo.length && batch.entries.some((e) => e.gone)) return { ok: false, reason: 'The originals are in the Trash. Use Put Back there.' };
    if (!todo.length) return { ok: false, reason: 'Already undone.' };
    if (batch.destRoot) {
      const vol = volumeOf(batch.destRoot);
      if (vol && !volumeMounted(vol)) return { ok: false, reason: `${path.basename(vol)} is not connected. Plug it in to undo this.` };
    }
    const failed = [];
    const renamed = [];
    let restored = 0;
    let stopped = false;
    for (let i = 0; i < todo.length; i++) {
      if (abort) { stopped = true; break; }
      const e = todo[i];
      const name = path.basename(e.from);
      onProgress({ done: i, total: todo.length, name });
      try {
        let back;
        if (e.to) {
          // It may have been renamed or organized since. Going back to before
          // this change undoes those later ones for this file too.
          const later = trail(e.to, id);
          const at = later.length ? later[later.length - 1].to : e.to;
          let st;
          try { st = await fsp.lstat(at); } catch { throw new Error('It is no longer where File Therapy put it.'); }
          if (!st.isFile()) throw new Error('It is no longer where File Therapy put it.');
          if (e.made) await removeMade(e, id);
          for (const l of later) if (l.made && !l.gone) await removeMade(l, l.batch);
          back = await move(at, st, path.dirname(e.from), name);
          for (const l of later) if (!l.gone) append(l.batch, { undone: l.i });
        } else if (e.made) {
          await removeMade(e, id); // an MP3; its video was never touched
          back = e.from;
        } else {
          // The removed copy was identical to the one kept, so rebuild it from
          // that. This needs no access to the Trash.
          const moves = trail(e.keep, id);
          const keep = moves.length ? moves[moves.length - 1].to : e.keep;
          let st;
          try { st = await fsp.lstat(keep); } catch { throw new Error('The kept copy is gone. Use Put Back in the Trash instead.'); }
          await fsp.mkdir(path.dirname(e.from), { recursive: true });
          try {
            back = await verifiedCopy(keep, st, path.dirname(e.from), name, e.sha);
          } catch (err) {
            if (/did not match/.test(message(err))) throw new Error('The kept copy has changed. Use Put Back in the Trash instead.');
            throw err;
          }
          await fsp.utimes(back, new Date(), new Date(e.mtimeMs)).catch(() => {});
        }
        append(id, { undone: e.i });
        restored += 1;
        if (path.basename(back) !== name) renamed.push({ name, now: path.basename(back) });
      } catch (err) {
        if (err instanceof Stopped) { stopped = true; break; }
        failed.push({ name, reason: message(err) });
      }
    }
    onProgress({ done: todo.length, total: todo.length, name: '' });
    // Take away folders we made, if they are empty again (rmdir refuses others).
    if (batch.destRoot) {
      for (const n of [ORIGINALS, ...CATEGORIES.map((c) => c.folder)]) await fsp.rmdir(path.join(batch.destRoot, n)).catch(() => {});
      await fsp.rmdir(batch.destRoot).catch(() => {});
    }
    forget();
    return { ok: true, kind: batch.kind, restored, renamed, failed, stopped };
  });

  return { overview, setSources, setDest, locations, preview, organize, findDuplicates, removeDuplicates, history, suggestNames, rename, findLarge, shrink, trashOriginals, findVideos, toMp3, undo, cancel, pathOf };
}

module.exports = { create, CATEGORIES, FOLDER };
