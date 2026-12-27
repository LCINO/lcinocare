'use strict';

// LcinoCare — app inventory, leftover detection, and clean uninstall.

const { spawn, execFile } = require('child_process');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { isProtected } = require('./cleaner');
const ignore = require('./ignore');
const lastUsed = require('./lastused');

const HOME = os.homedir();
const APP_DIRS = ['/Applications', path.join(HOME, 'Applications')];
const GENERIC_ICON = '/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/GenericApplicationIcon.icns';
const iconCache = new Map();

async function readdirSafe(dir) {
  try { return await fsp.readdir(dir, { withFileTypes: true }); } catch { return []; }
}

async function listApps() {
  const apps = [];
  for (const dir of APP_DIRS) {
    for (const e of await readdirSafe(dir)) {
      if (!e.name.endsWith('.app') || e.isSymbolicLink()) continue;
      apps.push({
        name: e.name.replace(/\.app$/, ''),
        path: path.join(dir, e.name),
        location: dir === APP_DIRS[0] ? 'Applications' : 'User Applications'
      });
    }
  }
  apps.sort((a, b) => a.name.localeCompare(b.name));
  return apps;
}

function plutilExtract(plist, key) {
  return new Promise((resolve) => {
    const child = spawn('/usr/bin/plutil', ['-extract', key, 'raw', plist]);
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code === 0 ? out.trim() : null));
  });
}

function duSize(p) {
  return new Promise((resolve) => {
    const child = spawn('/usr/bin/du', ['-sk', p], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.on('error', () => resolve(null));
    child.on('close', () => {
      const m = out.match(/^(\d+)\t/);
      resolve(m ? parseInt(m[1], 10) * 1024 : null);
    });
  });
}

function runningPids(appName) {
  return new Promise((resolve) => {
    const child = spawn('/bin/ps', ['-Ao', 'pid=,comm=']);
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.on('error', () => resolve([]));
    child.on('close', () => {
      const pids = [];
      for (const line of out.split('\n')) {
        const m = line.trim().match(/^(\d+)\s+(.*)$/);
        if (!m) continue;
        const command = m[2];
        if (command.includes(`${appName}.app/`)) pids.push(parseInt(m[1], 10));
      }
      resolve(pids);
    });
  });
}

// Leftovers = files/dirs in Library locations whose name matches the app's
// bundle id or its display name. Container paths are matched only by exact
// bundle id and are flagged review (they can hold user data).
async function findLeftovers(bundleId, appName) {
  const lib = path.join(HOME, 'Library');
  const candidates = [];
  const push = (p, caution) => candidates.push({ path: p, caution });

  if (bundleId) {
    push(path.join(lib, 'Preferences', `${bundleId}.plist`));
    push(path.join(lib, 'Application Support', bundleId));
    push(path.join(lib, 'Caches', bundleId));
    push(path.join(lib, 'Logs', bundleId));
    push(path.join(lib, 'HTTPStorages', bundleId));
    push(path.join(lib, 'WebKit', bundleId));
    push(path.join(lib, 'Saved Application State', `${bundleId}.savedState`));
    push(path.join(lib, 'Containers', bundleId), true);
  }
  if (appName) {
    push(path.join(lib, 'Application Support', appName));
    push(path.join(lib, 'Caches', appName));
    push(path.join(lib, 'Logs', appName));
  }

  const seen = new Set();
  const found = [];
  for (const { path: p, caution } of candidates) {
    if (seen.has(p)) continue;
    seen.add(p);
    try {
      await fsp.access(p);
      if (isProtected(p) || ignore.touches(p)) continue; // never suggest protected or ignored paths
      const sizeBytes = await duSize(p);
      found.push({ path: p, sizeBytes: sizeBytes || 0, caution: !!caution });
    } catch { /* doesn't exist — good */ }
  }
  return found;
}

// The shared folders an app is signed to use ("app groups"), read from the app.
function appGroups(appPath) {
  return new Promise((resolve) => {
    execFile('/usr/bin/codesign', ['-d', '--entitlements', '-', '--xml', appPath], (_e, xml) => {
      if (!xml) return resolve([]);
      const child = execFile('/usr/bin/plutil', ['-extract', 'com\\.apple\\.security\\.application-groups', 'json', '-o', '-', '-'], (err, out) => {
        try { resolve(err ? [] : JSON.parse(out)); } catch { resolve([]); }
      });
      child.stdin.on('error', () => {});
      child.stdin.end(xml);
    });
  });
}

// What the app keeps in its containers. Often the biggest part of an app (chats,
// media), and never offered for removal: it can be the only copy, and a group
// folder can be shared with other apps. Shown so the size is not a surprise.
async function findKept(appPath, bundleId, { home = HOME, groups = appGroups } = {}) {
  const lib = path.join(home, 'Library');
  const own = bundleId
    ? (await readdirSafe(path.join(lib, 'Containers')))
      .filter((e) => e.name === bundleId || e.name.startsWith(`${bundleId}.`))
      .map((e) => path.join(lib, 'Containers', e.name))
    : [];
  const shared = (await groups(appPath))
    .filter((g) => typeof g === 'string' && g && g !== '.' && g !== '..' && !g.includes('/'))
    .map((g) => path.join(lib, 'Group Containers', g));
  const kept = [];
  for (const p of new Set([...own, ...shared])) {
    if (!fs.existsSync(p)) continue;
    const sizeBytes = await duSize(p);
    if (sizeBytes >= 1e6) kept.push({ path: p, sizeBytes });
  }
  return kept.sort((a, b) => b.sizeBytes - a.sizeBytes);
}

// The delete guard refuses everything outside the home folder, /Applications
// included. Uninstalling is the one exception, and only for a real app bundle
// sitting directly in an Applications folder: no symlinks, no nested paths, no
// other file types, and never LcinoCare itself.
function isUninstallable(appPath, appDirs = APP_DIRS) {
  if (typeof appPath !== 'string' || !path.isAbsolute(appPath)) return false;
  const abs = path.resolve(appPath);
  if (!abs.toLowerCase().endsWith('.app')) return false;
  try {
    const st = fs.lstatSync(abs);
    if (!st.isDirectory()) return false; // lstat: a symlink is not a directory
    const parent = fs.realpathSync.native(path.dirname(abs));
    if (!appDirs.some((d) => { try { return fs.realpathSync.native(d) === parent; } catch { return false; } })) return false;
    const real = fs.realpathSync.native(abs);
    return !fs.realpathSync.native(process.execPath).startsWith(real + path.sep);
  } catch {
    return false;
  }
}

// Move an app and its chosen leftovers to the Trash. The app goes first: if it
// can't be moved, its leftovers stay where they are, so a failed uninstall
// never strips a working app of its data.
//   offered — Map/Set of paths the main process has shown to the user
//   trash   — async (path) => void, throws when the move fails
async function uninstall({ appPath, leftovers }, { offered, trash, appDirs = APP_DIRS }) {
  const extras = (Array.isArray(leftovers) ? leftovers : []).filter((l) => l && typeof l.path === 'string');
  const fail = (reason) => ({
    appRemoved: false,
    freedBytes: 0,
    results: [
      { path: appPath, ok: false, reason },
      ...extras.map((l) => ({ path: l.path, ok: false, reason: 'Kept, because the app was not removed.' }))
    ]
  });

  if (!isUninstallable(appPath, appDirs)) return fail('LcinoCare can only uninstall apps from your Applications folders.');
  if (!offered.has(path.resolve(appPath))) return fail('Not part of this app’s inspection. Inspect the app again.');
  const name = path.basename(appPath).replace(/\.app$/i, '');
  if ((await runningPids(name)).length) return fail(`${name} is running — quit it first.`);

  // Measured here, before the move, so history records what really left.
  const appBytes = (await duSize(appPath)) || 0;
  try {
    await trash(appPath);
  } catch (err) {
    return fail(`macOS did not allow it (${String((err && err.message) || err)}). Try dragging the app to the Trash in Finder.`);
  }

  const results = [{ path: appPath, ok: true }];
  let freedBytes = appBytes;
  for (const l of extras) {
    if (isProtected(l.path)) {
      results.push({ path: l.path, ok: false, reason: 'Protected path.' });
      continue;
    }
    if (!offered.has(path.resolve(l.path))) {
      results.push({ path: l.path, ok: false, reason: 'Not part of this app’s inspection. Inspect the app again.' });
      continue;
    }
    try {
      const bytes = (await duSize(l.path)) || 0;
      await trash(l.path);
      freedBytes += bytes;
      results.push({ path: l.path, ok: true });
    } catch (err) {
      results.push({ path: l.path, ok: false, reason: String((err && err.message) || err) });
    }
  }
  return { appRemoved: true, freedBytes, results };
}

async function inspect(appPath) {
  if (!appPath.endsWith('.app')) return { error: 'Not an app bundle.' };
  const name = path.basename(appPath).replace(/\.app$/, '');
  const infoPlist = path.join(appPath, 'Contents', 'Info.plist');
  const bundleId = await plutilExtract(infoPlist, 'CFBundleIdentifier');
  const version = await plutilExtract(infoPlist, 'CFBundleShortVersionString');
  const [sizeBytes, icon] = await Promise.all([duSize(appPath), appIconDataUrl(appPath)]);
  const pids = await runningPids(name);
  const leftovers = await findLeftovers(bundleId, name);
  const kept = await findKept(appPath, bundleId);
  return { name, path: appPath, bundleId, version, sizeBytes, icon, running: pids.length > 0, pids, leftovers, kept };
}

// Extract the app's real icon as a PNG data URL (sips converts .icns → png).
async function appIconDataUrl(appPath) {
  if (iconCache.has(appPath)) return iconCache.get(appPath);
  let dataUrl = null;
  try {
    const infoPlist = path.join(appPath, 'Contents', 'Info.plist');
    let iconName = await plutilExtract(infoPlist, 'CFBundleIconFile');
    if (!iconName) iconName = await plutilExtract(infoPlist, 'CFBundleIconName');
    const resDir = path.join(appPath, 'Contents', 'Resources');
    let icns = null;
    if (iconName) {
      const name = iconName.endsWith('.icns') ? iconName : `${iconName}.icns`;
      const cand = path.join(resDir, name);
      try { fs.accessSync(cand); icns = cand; } catch { /* fall through */ }
    }
    if (!icns) {
      try {
        const files = fs.readdirSync(resDir).filter((f) => f.endsWith('.icns'));
        if (files.length) icns = path.join(resDir, files[0]);
      } catch { /* unreadable */ }
    }
    if (!icns) icns = GENERIC_ICON;
    const tmp = path.join(os.tmpdir(), `lcinocare-ico-${Date.now()}-${Math.random().toString(36).slice(2)}.png`);
    const ok = await new Promise((resolve) => {
      const child = spawn('/usr/bin/sips', ['-s', 'format', 'png', icns, '--out', tmp], { stdio: 'ignore' });
      child.on('error', () => resolve(false));
      child.on('close', (code) => resolve(code === 0));
    });
    if (ok) {
      dataUrl = `data:image/png;base64,${fs.readFileSync(tmp).toString('base64')}`;
      fs.unlink(tmp, () => {});
    }
  } catch { dataUrl = null; }
  iconCache.set(appPath, dataUrl);
  return dataUrl;
}

// Fast metadata for a list row: real icon, version, install (birth) date,
// plus what the Applications filters group by — the bundle id (vendor) and
// whether the app came from the Mac App Store (it carries a store receipt).
async function appMeta(appPath) {
  if (!appPath.endsWith('.app')) return { icon: null, version: null, addedMs: null, bundleId: null, appStore: false };
  const infoPlist = path.join(appPath, 'Contents', 'Info.plist');
  const [icon, version, bundleId] = await Promise.all([
    appIconDataUrl(appPath),
    plutilExtract(infoPlist, 'CFBundleShortVersionString'),
    plutilExtract(infoPlist, 'CFBundleIdentifier')
  ]);
  let addedMs = null;
  try { addedMs = (await fsp.stat(appPath)).birthtimeMs; } catch { /* unreadable */ }
  const appStore = fs.existsSync(path.join(appPath, 'Contents', '_MASReceipt', 'receipt'));
  return { icon, version, addedMs, bundleId, appStore };
}

// Apps nobody opened for half a year. macOS has no opening date for many apps,
// also for ones in daily use, so for those the newest file the app keeps in the
// Library has to be old as well. An app with something running is in use.
const UNUSED_MS = 183 * 864e5;
const TRACES = (id, name) => [
  ...[id, name].filter(Boolean).flatMap((n) => ['Application Support', 'Caches', 'Logs', 'HTTPStorages', 'WebKit'].map((d) => path.join(d, n))),
  ...(id ? [`Preferences/${id}.plist`, `Saved Application State/${id}.savedState`, `Containers/${id}`, `Containers/${id}/Data/Library/Preferences/${id}.plist`] : [])
];

async function usage(apps, { home = HOME, now = Date.now(), read = lastUsed.read, ps = ['/bin/ps', '-Axo', 'comm='] } = {}) {
  const running = await new Promise((resolve) => {
    execFile(ps[0], ps.slice(1), { maxBuffer: 8 * 1048576 }, (_e, out) => resolve(String(out || '').split('\n')));
  });
  const dates = await read(apps.map((a) => a.path));
  return Promise.all(apps.map(async (a, i) => {
    // macOS keeps app extensions running while their app is closed
    const isRunning = running.some((l) => l.startsWith(a.path + '/') && !/\.appex\//i.test(l));
    const { opened, added } = dates[i];
    let seen = opened;
    if (!opened) {
      const id = await plutilExtract(path.join(a.path, 'Contents', 'Info.plist'), 'CFBundleIdentifier');
      const times = await Promise.all([a.path, ...TRACES(id, a.name).map((t) => path.join(home, 'Library', t))]
        .map((p) => fsp.stat(p).then((st) => Math.max(st.mtimeMs, p === a.path ? st.birthtimeMs : 0), () => 0)));
      seen = Math.max(added, ...times);
    }
    return { path: a.path, openedMs: opened || null, seenMs: seen || null, running: isRunning, unused: !isRunning && seen > 0 && now - seen > UNUSED_MS };
  }));
}

module.exports = { usage, listApps, inspect, uninstall, isUninstallable, findLeftovers, findKept, appGroups, runningPids, duSize, appMeta };
