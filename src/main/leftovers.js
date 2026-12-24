'use strict';

// LcinoCare — File Leftovers: Library folders of apps that are gone.
// Only names that are bundle ids (com.vendor.App) are considered, because
// only those say which app they belong to. An item is listed when nothing on
// this Mac shares its vendor (com.vendor) or its app name: no app, launch
// agent, daemon or helper tool. That misses some leftovers of vendors whose
// other apps are still installed, and that is the right way to be wrong.
// Everything is 'review': the user picks, and items go to the Trash.

const { execFile } = require('child_process');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { isProtected } = require('./cleaner');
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

async function readBundleId(app) {
  // iPhone and iPad apps keep their Info.plist one level deeper.
  for (const plist of ['Contents/Info.plist', 'WrappedBundle/Info.plist']) {
    const out = await run('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', path.join(app, plist)]);
    if (out) return out.trim();
  }
  return null;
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
    const id = await readBundleId(app);
    if (id) addId(id);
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
      if (!id || belongsToSomething(id, here) || isProtected(full)) continue;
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
  await pool(jobs, 6);
  items.sort((a, b) => b.sizeBytes - a.sizeBytes || a.path.localeCompare(b.path));
  return { ok: true, items, totalBytes: items.reduce((s, i) => s + i.sizeBytes, 0) };
}

module.exports = { scan, bundleIdOf };
