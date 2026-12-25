'use strict';

// LcinoCare — File Leftovers: Library folders of apps that are gone.
// A folder named after a bundle id (com.vendor.App) says which app it belongs
// to. It is listed when nothing on this Mac shares its vendor (com.vendor) or
// its app name: no app, launch agent, daemon or helper tool. That misses some
// leftovers of vendors whose other apps are still installed, and that is the
// right way to be wrong. A folder with a plain name ("Kimi") is listed only with
// proof that an app made it, see plainFolders.
// Everything is 'review': the user picks, and items go to the Trash.

const { execFile } = require('child_process');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { isProtected } = require('./cleaner');
const ignore = require('./ignore');
const { duSize } = require('./uninstaller');

const HOME = os.homedir();
const LOCATIONS = ['Application Support', 'Caches', 'Logs', 'HTTPStorages', 'WebKit', 'Saved Application State'];
const APP_ROOTS = ['/Applications', path.join(HOME, 'Applications'), '/System/Applications', '/System/Library/CoreServices'];
const JOB_DIRS = [path.join(HOME, 'Library/LaunchAgents'), '/Library/LaunchAgents', '/Library/LaunchDaemons', '/Library/PrivilegedHelperTools'];

function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 20000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => resolve(err ? null : String(stdout)));
  });
}

async function pool(jobs, limit) {
  const queue = [...jobs];
  await Promise.all(Array.from({ length: limit }, async () => { while (queue.length) await queue.shift()(); }));
}

// "com.vendor.App.savedState" → "com.vendor.App"; null when it isn't a bundle id.
function bundleIdOf(name) {
  const id = name.replace(/\.(savedState|binarycookies|plist|ShipIt)$/i, '');
  return /^[a-z][a-z0-9-]*(\.[a-z0-9_-]+){2,}$/i.test(id) ? id : null;
}
// macOS and Apple's developer tools own these, though no app does.
const SYSTEM_VENDORS = new Set(['com.apple', 'org.swift', 'org.llvm']);
const vendorOf = (id) => id.toLowerCase().split('.').slice(0, 2).join('.');
const plain = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

async function findApps(dir, depth, out) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.name.endsWith('.app')) out.add(full); // symlinked apps count as installed
    else if (e.isDirectory() && depth > 0 && !e.name.startsWith('.')) await findApps(full, depth - 1, out);
  }
}

// The bundle id and every name an app goes by.
async function readApp(app) {
  const found = { id: null, names: [] };
  // iPhone and iPad apps keep their Info.plist one level deeper.
  for (const plist of ['Contents/Info.plist', 'WrappedBundle/Info.plist']) {
    const out = await run('/usr/bin/plutil', ['-p', path.join(app, plist)]);
    if (!out) continue;
    const top = (key) => (out.match(new RegExp(`^  "${key}" => "(.*)"$`, 'm')) || [])[1];
    found.id = top('CFBundleIdentifier') || null;
    found.names = ['CFBundleName', 'CFBundleDisplayName', 'CFBundleExecutable'].map(top).filter(Boolean);
    break;
  }
  found.names.push(...await electronNames(path.join(app, 'Contents/Resources')));
  return found;
}

// Electron apps name their data folder after package.json, which can differ
// from the name of the app: "Visual Studio Code" keeps its data in "Code".
async function electronNames(resources) {
  const names = [];
  const add = (text) => {
    try { const j = JSON.parse(text); names.push(...[j.name, j.productName, j.nameShort].filter((n) => typeof n === 'string')); } catch { /* not readable */ }
  };
  for (const f of ['app/package.json', 'app/product.json']) await fsp.readFile(path.join(resources, f), 'utf8').then(add, () => {});
  const file = await fsp.open(path.join(resources, 'app.asar'), 'r').catch(() => null);
  if (!file) return names;
  try {
    // An asar starts with four numbers and a JSON list of its files.
    const sizes = Buffer.alloc(16);
    await file.read(sizes, 0, 16, 0);
    const listBytes = sizes.readUInt32LE(12);
    if (listBytes > 64 * 1024 * 1024) return names;
    const list = Buffer.alloc(listBytes);
    await file.read(list, 0, listBytes, 16);
    const pkg = JSON.parse(list.toString('utf8')).files['package.json'];
    if (pkg && pkg.offset !== undefined && pkg.size < 1024 * 1024) {
      const text = Buffer.alloc(pkg.size);
      await file.read(text, 0, pkg.size, 8 + sizes.readUInt32LE(4) + Number(pkg.offset));
      add(text.toString('utf8'));
    }
  } catch { /* an unusual archive: the other names have to do */ } finally { await file.close(); }
  return names;
}

// What is on this Mac: bundle ids and names. Spotlight adds apps kept outside
// the usual folders. Returns null when the main Applications folder can't be
// read, because then every folder would look like a leftover.
async function installed({ appRoots = APP_ROOTS, jobDirs = JOB_DIRS, spotlight = true } = {}) {
  try { await fsp.readdir(appRoots[0]); } catch { return null; }
  const apps = new Set();
  for (const root of appRoots) await findApps(root, 2, apps);
  if (spotlight) {
    const out = await run('/usr/bin/mdfind', ["kMDItemContentType == 'com.apple.application-bundle'"]);
    // An app in the Trash is one the user has thrown away.
    for (const p of (out || '').split('\n')) if (p && !p.includes('/.Trash/')) apps.add(p);
  }
  const vendors = new Set();
  const names = new Set();
  const addId = (id) => { vendors.add(vendorOf(id)); names.add(plain(id.split('.').pop())); };
  await pool([...apps].map((app) => async () => {
    names.add(plain(path.basename(app, '.app')));
    const about = await readApp(app);
    if (about.id) addId(about.id);
    about.names.forEach((n) => names.add(plain(n)));
  }), 8);
  for (const dir of jobDirs) {
    for (const n of await fsp.readdir(dir).catch(() => [])) { const id = bundleIdOf(n); if (id) addId(id); }
  }
  return { vendors, names, apps: apps.size };
}

function belongsToSomething(id, here) {
  const vendor = vendorOf(id);
  if (SYSTEM_VENDORS.has(vendor) || here.vendors.has(vendor)) return true;
  return id.split('.').slice(1).some((part) => here.names.has(plain(part)));
}

// Folders with a plain name. Most of these belong to macOS or to tools, and
// their names prove nothing, so one is listed only when
// - it holds the files every Electron app makes, or a preferences file or cache
//   with a bundle id that ends in the same name shows that it was an app,
// - no app here has a name that starts the same way, and
// - nothing in it changed for two weeks: an app someone is building, or runs
//   from another place, writes to its folder.
const ELECTRON_FILES = ['Local Storage', 'Session Storage', 'GPUCache', 'Code Cache', 'Network Persistent State', 'Cookies', 'Local State'];
const QUIET_MS = 14 * 864e5;
const NOT_AN_APP = new Set(['electron', 'google', 'microsoft', 'adobe', 'apple']); // shared by many

function hasAppNamed(name, here) {
  const n = plain(name);
  if (n.length < 3) return true; // too short to tell
  for (const other of here.names) {
    if (other === n || (other.length >= 4 && n.startsWith(other)) || (n.length >= 4 && other.startsWith(n))) return true;
  }
  return false;
}

async function plainFolders(here) {
  const lib = path.join(HOME, 'Library');
  const goneApps = new Set();
  for (const dir of ['Preferences', 'Caches', 'HTTPStorages']) {
    for (const n of await fsp.readdir(path.join(lib, dir)).catch(() => [])) {
      const id = bundleIdOf(n);
      if (id && !belongsToSomething(id, here)) goneApps.add(plain(id.split('.').pop()));
    }
  }
  const found = [];
  const support = path.join(lib, 'Application Support');
  for (const e of await fsp.readdir(support, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory() || e.name.startsWith('.') || bundleIdOf(e.name) || NOT_AN_APP.has(plain(e.name)) || hasAppNamed(e.name, here)) continue;
    const inside = await fsp.readdir(path.join(support, e.name)).catch(() => null);
    if (!inside) continue;
    if (ELECTRON_FILES.filter((f) => inside.includes(f)).length < 3 && !goneApps.has(plain(e.name))) continue;
    let changed = 0;
    for (const f of ['', ...inside]) {
      try { changed = Math.max(changed, fs.lstatSync(path.join(support, e.name, f)).mtimeMs); } catch { /* gone */ }
    }
    if (Date.now() - changed < QUIET_MS) continue;
    for (const loc of ['Application Support', 'Caches', 'Logs']) {
      const full = path.join(lib, loc, e.name);
      const st = await fsp.lstat(full).catch(() => null);
      if (st && st.isDirectory() && !isProtected(full) && !ignore.touches(full)) found.push({ name: e.name, loc, full, changed });
    }
  }
  return found;
}

async function scan(opts = {}) {
  const here = await installed(opts);
  if (!here || !here.apps) return { ok: false, reason: 'The Applications folder could not be read, so leftovers cannot be told apart.', items: [] };
  const items = [];
  const jobs = [];
  for (const loc of LOCATIONS) {
    const dir = path.join(HOME, 'Library', loc);
    for (const name of await fsp.readdir(dir).catch(() => [])) {
      const id = bundleIdOf(name);
      const full = path.join(dir, name);
      if (!id || belongsToSomething(id, here) || isProtected(full) || ignore.touches(full)) continue;
      jobs.push(async () => {
        const st = await fsp.lstat(full).catch(() => null);
        // Apps leave folders. A loose file such as "mytool.err.log" only looks
        // like a bundle id; saved cookies are the one file worth listing.
        if (!st || !(st.isDirectory() || (st.isFile() && name.endsWith('.binarycookies')))) return;
        items.push({
          id: `leftover-${loc}-${name}`,
          label: id.split('.').pop(),
          bundleId: id,
          location: loc,
          path: full,
          sizeBytes: (await duSize(full)) || 0,
          mtimeMs: st.mtimeMs,
          safety: 'review',
          processNames: [id.split('.').pop()]
        });
      });
    }
  }
  for (const f of await plainFolders(here)) {
    jobs.push(async () => items.push({
      id: `leftover-${f.loc}-${f.name}`,
      label: f.name,
      bundleId: null,
      location: f.loc,
      path: f.full,
      sizeBytes: (await duSize(f.full)) || 0,
      mtimeMs: f.changed,
      safety: 'review',
      processNames: [f.name]
    }));
  }
  await pool(jobs, 6);
  items.sort((a, b) => b.sizeBytes - a.sizeBytes || a.path.localeCompare(b.path));
  return { ok: true, items, totalBytes: items.reduce((s, i) => s + i.sizeBytes, 0) };
}

module.exports = { scan, bundleIdOf, installed, belongsToSomething };
