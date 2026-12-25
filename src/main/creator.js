'use strict';

// LcinoCare — Creator Cleanup: the big files video apps leave behind.
// Finds only folders an editing app makes itself, by their exact names. It
// never offers a project, a library, footage or an export. Every row says
// what happens if it goes:
//   'rebuild' — the app makes it again when needed
//   'slow'    — it comes back only with the original footage, or a download
//   'backup'  — an old auto-save; it cannot be made again
// Only the home folder is searched; the cleaner refuses other drives anyway.

const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { RULES } = require('./rules');
const { isProtected } = require('./cleaner');
const ignore = require('./ignore');
const { duSize, expandPath } = require('./scanner');

const DAY = 86400000;
const MIN_BYTES = 1048576;
const KEEP_BACKUPS = 5;     // newest auto-saves of each project, never offered
const OLD_BACKUP_DAYS = 30; // and nothing younger than this
const MAX_DEPTH = 7;
const MAX_ENTRIES = 80000;
const MAX_MS = 25000;

const APPS = {
  premiere: { name: 'Adobe Premiere Pro', processNames: ['Adobe Premiere*', 'Adobe Media Encoder*'] },
  ae: { name: 'Adobe After Effects', processNames: ['Adobe After Effects*', 'Adobe Media Encoder*'] },
  fcp: { name: 'Final Cut Pro', processNames: ['Final Cut Pro*'] },
  imovie: { name: 'iMovie', processNames: ['iMovie'] },
  resolve: { name: 'DaVinci Resolve', processNames: ['DaVinci Resolve*'] },
  capcut: { name: 'CapCut', processNames: ['CapCut*'] }
};

const SKIP_NAMES = new Set(['node_modules', 'Pods', 'DerivedData', 'venv', '__pycache__']);
const SKIP_SUFFIX = /\.(app|photoslibrary|musiclibrary|tvlibrary|aplibrary|bundle|framework|xcodeproj|logicx|band)$/i;

const readdir = async (dir) => { try { return await fsp.readdir(dir, { withFileTypes: true }); } catch { return []; } };
const subdirs = async (dir) => (await readdir(dir)).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name));

// The project an auto-save belongs to: its name without the counter or stamp.
//   "Trip auto-save 3.aep"  "Trip--<uuid>-2026-01-02_10-20-30.prproj"  "Trip-2.prproj"
function autoSaveProject(file) {
  return file.replace(/\.[^.]+$/, '')
    .replace(/ auto-save ?\d+$/i, '')
    .replace(/-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(-\d+)?$/, '')
    .replace(/--[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, '')
    .replace(/-\d{1,3}$/, '')
    .toLowerCase();
}

// Old auto-saves that can go: beyond the newest few of their project AND old.
function oldBackups(files, now = Date.now()) {
  const byProject = new Map();
  for (const f of files) {
    if (!byProject.has(f.project)) byProject.set(f.project, []);
    byProject.get(f.project).push(f);
  }
  return [...byProject.values()].flatMap((list) => list
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(KEEP_BACKUPS)
    .filter((f) => now - f.mtimeMs > OLD_BACKUP_DAYS * DAY));
}

async function withTimes(paths, projectOf) {
  const out = [];
  for (const p of paths) {
    try { out.push({ path: p, project: projectOf(p), mtimeMs: (await fsp.stat(p)).mtimeMs }); } catch { /* gone */ }
  }
  return out;
}

// Final Cut and iMovie libraries keep generated files inside each event.
// "Original Media" sits right beside them and is never looked at.
async function insideLibrary(lib, app, add) {
  const name = path.basename(lib).replace(/\.[^.]+$/, '');
  const render = [];
  const optimized = [];
  const proxy = [];
  for (const event of await subdirs(lib)) {
    render.push(path.join(event, 'Render Files'));
    optimized.push(path.join(event, 'Transcoded Media', 'High Quality Media'));
    proxy.push(path.join(event, 'Transcoded Media', 'Proxy Media'));
  }
  add(app, 'rebuild', 'Render files', name, render, 'Made again when you play or export the project.');
  add(app, 'slow', 'Optimized media', name, optimized, 'Can be made again only while the original footage is still there and its drive is connected.');
  add(app, 'slow', 'Proxy media', name, proxy, 'Can be made again only while the original footage is still there and its drive is connected.');
}

// What a folder is, judged by its name. Returns true when it was dealt with
// and there is no need to look inside.
async function inspect(dir, name, siblings, add) {
  const near = path.basename(path.dirname(dir));
  if (/^Adobe Premiere( Pro)? (Video|Audio) Previews$/i.test(name)) {
    add('premiere', 'rebuild', /audio/i.test(name) ? 'Audio previews' : 'Video previews', near, [dir], 'Premiere renders them again. Until then the timeline shows a red bar.');
    return true;
  }
  const auto = name.match(/^Adobe (Premiere(?: Pro)?|After Effects) Auto-Save$/i);
  if (auto) {
    const app = /after/i.test(auto[1]) ? 'ae' : 'premiere';
    const files = (await readdir(dir)).filter((e) => e.isFile() && /\.(prproj|aep|aepx)$/i.test(e.name)).map((e) => path.join(dir, e.name));
    const old = oldBackups(await withTimes(files, (p) => autoSaveProject(path.basename(p))));
    add(app, 'backup', 'Old auto-saves', near, old.map((f) => f.path), `Older than ${OLD_BACKUP_DAYS} days. The newest ${KEEP_BACKUPS} of each project are kept and not listed.`);
    return true;
  }
  if (/^Adobe After Effects Disk Cache/i.test(name)) {
    add('ae', 'rebuild', 'Disk cache', near, [dir], 'After Effects renders previews again when you play them.');
    return true;
  }
  if (/\.fcpbundle$/i.test(name)) { await insideLibrary(dir, 'fcp', add); return true; }
  if (/\.imovielibrary$/i.test(name)) { await insideLibrary(dir, 'imovie', add); return true; }
  if (/^Final Cut Backups(\.localized)?$/i.test(name)) {
    for (const lib of await subdirs(dir)) {
      const copies = (await subdirs(lib)).filter((p) => /\.fcpbundle$/i.test(p));
      const old = oldBackups(await withTimes(copies, () => lib));
      add('fcp', 'backup', 'Old library backups', path.basename(lib), old.map((f) => f.path), `Older than ${OLD_BACKUP_DAYS} days. The newest ${KEEP_BACKUPS} of each library are kept and not listed.`);
    }
    return true;
  }
  if (/^\.?CacheClip$/i.test(name)) {
    const kids = await subdirs(dir);
    const isOptimized = (p) => /^Optimized ?Media$/i.test(path.basename(p));
    add('resolve', 'rebuild', 'Render cache', near, kids.filter((p) => !isOptimized(p)), 'Resolve makes it again as you play the timeline.');
    add('resolve', 'slow', 'Optimized media', near, kids.filter(isOptimized), 'Can be made again only while the original footage is still there and its drive is connected.');
    return true;
  }
  // a common enough name, so only next to Resolve's own cache folder
  if (/^ProxyMedia$/i.test(name) && siblings.some((s) => /^\.?CacheClip$/i.test(s))) {
    add('resolve', 'slow', 'Proxy media', near, [dir], 'Can be made again only while the original footage is still there and its drive is connected.');
    return true;
  }
  if (name === 'CapCut' && siblings.length && fs.existsSync(path.join(dir, 'User Data', 'Projects'))) {
    add('capcut', 'slow', 'Cache', 'CapCut', [path.join(dir, 'User Data', 'Cache')], 'Effects, music and stock clips are downloaded again when a project needs them. Your projects are kept somewhere else and are not touched.');
    return true;
  }
  return false;
}

async function scan(home = os.homedir()) {
  const started = Date.now();
  const rows = [];
  const add = (app, kind, label, where, paths, note) => {
    if (paths.length) rows.push({ app, kind, label, where, paths, note });
  };

  // Shared cache folders the Cleanup scan already knows about.
  for (const r of RULES.filter((x) => x.id === 'adobe-media-cache' || x.paths.some((p) => p.includes('Adobe/After Effects')))) {
    const paths = (await Promise.all(r.paths.map((p) => expandPath(p.replace(/^~/, home))))).flat();
    rows.push({ appName: r.appDisplayName, processNames: r.processNames, kind: 'rebuild', label: r.label.replace(/^After Effects /, ''), where: 'Library', paths, note: r.appImpact });
  }
  add('fcp', 'rebuild', 'App cache', 'Library', [path.join(home, 'Library', 'Caches', 'com.apple.FinalCut')], 'Final Cut Pro makes it again as you work.');

  let entries = 0;
  let complete = true;
  let blocked = false;
  const queue = [{ dir: home, depth: 0 }];
  while (queue.length) {
    if (entries > MAX_ENTRIES || Date.now() - started > MAX_MS) { complete = false; break; }
    const { dir, depth } = queue.shift();
    let list;
    try { list = await fsp.readdir(dir, { withFileTypes: true }); } catch (e) {
      if (depth === 1 && (e.code === 'EPERM' || e.code === 'EACCES')) blocked = true;
      continue;
    }
    entries += list.length;
    const names = list.map((e) => e.name);
    if (depth && names.includes('.git')) continue; // source code, not a video project
    for (const e of list) {
      if (!e.isDirectory() || SKIP_NAMES.has(e.name) || SKIP_SUFFIX.test(e.name)) continue;
      if (depth === 0 && (e.name === 'Library' || e.name === 'Applications')) continue;
      if (e.name.startsWith('.') && !/^\.CacheClip$/i.test(e.name)) continue;
      const full = path.join(dir, e.name);
      if (await inspect(full, e.name, names, add)) continue;
      if (depth < MAX_DEPTH) queue.push({ dir: full, depth: depth + 1 });
    }
  }

  const items = [];
  for (const r of rows) {
    const processNames = r.processNames || APPS[r.app].processNames;
    const appName = r.appName || APPS[r.app].name;
    const files = [];
    for (let i = 0; i < r.paths.length; i += 6) {
      const batch = r.paths.slice(i, i + 6).filter((p) => fs.existsSync(p) && !isProtected(p) && !ignore.touches(p));
      const sizes = await Promise.all(batch.map((p) => duSize(p)));
      batch.forEach((p, k) => files.push({ path: p, sizeBytes: sizes[k] || 0, processNames, appDisplayName: appName }));
    }
    const kept = files.filter((f) => f.sizeBytes > 0);
    const sizeBytes = kept.reduce((s, f) => s + f.sizeBytes, 0);
    if (sizeBytes < MIN_BYTES) continue;
    items.push({ id: `${r.label}:${kept[0].path}`, app: appName, kind: r.kind, label: r.label, where: r.where, note: r.note, sizeBytes, reveal: kept[0].path, files: kept });
  }
  items.sort((a, b) => b.sizeBytes - a.sizeBytes);
  return { ok: true, items, complete, blocked, totalBytes: items.reduce((s, i) => s + i.sizeBytes, 0) };
}

module.exports = { scan, autoSaveProject, oldBackups };
