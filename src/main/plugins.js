'use strict';

// LcinoCare — Plug-ins & Extensions: small add-ons that live outside the apps
// that use them, and that nobody looks at again.
//   dead    macOS no longer loads this kind of add-on
//   old     an earlier copy of a code editor extension, no longer in use
//   orphan  a driver or preview add-on whose app is not on this Mac
//   other   works, or cannot be told apart
// Browser extensions are not here: deleting their folder does not remove them
// from the browser.
// Add-ons in /Library belong to every user and to the administrator. The
// cleaner locks that folder; only exact items found here are let through, and
// Finder moves them, so macOS itself asks for the password.

const { execFile } = require('child_process');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const ignore = require('./ignore');
const { isProtected } = require('./cleaner');
const { duSize } = require('./uninstaller');
const { installed, belongsToSomething } = require('./leftovers');

const DAY = 864e5;

// dir: inside ~/Library and /Library. app: made to serve one app, so it is
// useless without it. Audio plug-ins are not: many makers sell only plug-ins.
const PLACES = [
  { dir: 'Audio/Plug-Ins/Components', ext: /\.component$/i, kind: 'Audio Unit' },
  { dir: 'Audio/Plug-Ins/VST', ext: /\.vst$/i, kind: 'VST plug-in' },
  { dir: 'Audio/Plug-Ins/VST3', ext: /\.vst3$/i, kind: 'VST3 plug-in' },
  { dir: 'Audio/Plug-Ins/CLAP', ext: /\.clap$/i, kind: 'CLAP plug-in' },
  { dir: 'Application Support/Avid/Audio/Plug-Ins', ext: /\.aaxplugin$/i, kind: 'Pro Tools plug-in' },
  { dir: 'Audio/Plug-Ins/HAL', ext: /\.(driver|plugin)$/i, kind: 'Audio driver', app: true, note: 'It adds a microphone or speaker to the sound settings. Restart your Mac after you remove it.' },
  { dir: 'Application Support/Adobe/Common/Plug-ins/7.0/MediaCore', ext: /\.(plugin|bundle)$/i, kind: 'Adobe plug-in', note: 'Premiere Pro and After Effects load it. Projects that use its effect will miss it.' },
  { dir: 'Application Support/Adobe/CEP/extensions', ext: null, kind: 'Adobe panel', note: 'A panel in Adobe apps, under Window, Extensions.' },
  { dir: 'QuickLook', ext: /\.qlgenerator$/i, kind: 'Quick Look add-on', app: true, deadFrom: 15, note: 'It showed previews in Finder. macOS 15 and later do not load this older kind.' },
  { dir: 'Spotlight', ext: /\.mdimporter$/i, kind: 'Spotlight add-on', app: true, note: 'It helps Spotlight search inside one type of file.' },
  { dir: 'PreferencePanes', ext: /\.prefPane$/i, kind: 'Settings page', note: 'A page at the bottom of System Settings.' },
  { dir: 'Screen Savers', ext: /\.(saver|qtz)$/i, kind: 'Screen saver' },
  { dir: 'Input Methods', ext: /\.app$/i, kind: 'Keyboard', runs: true, note: 'You type with it. Switch to another keyboard in System Settings before you remove it.' },
  { dir: 'Services', ext: /\.(workflow|service)$/i, kind: 'Quick Action', note: 'An action in the right-click menu. It may be one you made yourself.' },
  { dir: 'Internet Plug-Ins', ext: /\.(plugin|webplugin)$/i, kind: 'Browser plug-in', deadFrom: 0, note: 'Browsers stopped loading these years ago.' },
  { dir: 'Contextual Menu Items', ext: /\.plugin$/i, kind: 'Menu plug-in', deadFrom: 0, note: 'macOS stopped loading these years ago.' }
];

const EDITORS = [
  ['.vscode', 'VS Code', ['Visual Studio Code', 'Code', 'Electron']],
  ['.vscode-insiders', 'VS Code Insiders', ['Visual Studio Code - Insiders']],
  ['.cursor', 'Cursor', ['Cursor']],
  ['.windsurf', 'Windsurf', ['Windsurf']],
  ['.kiro', 'Kiro', ['Kiro']],
  ['.trae', 'Trae', ['Trae']],
  ['.antigravity', 'Antigravity', ['Antigravity']]
];

const run = (cmd, args, timeout = 15000) => new Promise((resolve) => {
  execFile(cmd, args, { timeout, maxBuffer: 8 * 1048576 }, (err, out, stderr) => resolve({ ok: !err, out: String(out || ''), err: String(stderr || '') }));
});
const day = (ms) => new Date(ms).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

async function about(p) {
  const { out } = await run('/usr/bin/plutil', ['-p', path.join(p, 'Contents', 'Info.plist')]);
  const top = (k) => (out.match(new RegExp(`^  "${k}" => "(.*)"$`, 'm')) || [])[1] || null;
  const exe = top('CFBundleExecutable');
  const archs = exe ? (await run('/usr/bin/lipo', ['-archs', path.join(p, 'Contents', 'MacOS', path.basename(exe))])).out.trim().split(/\s+/).filter(Boolean) : [];
  return { id: top('CFBundleIdentifier'), version: top('CFBundleShortVersionString'), only32: archs.length > 0 && archs.every((a) => /^(i386|ppc)/.test(a)) };
}

// The add-ons in one folder. Makers often group theirs in a folder of their own.
async function inPlace(root, place, deep = true) {
  const out = [];
  for (const e of await fsp.readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (e.name.startsWith('.') || e.isSymbolicLink()) continue;
    const p = path.join(root, e.name);
    if (place.ext ? place.ext.test(e.name) : e.isDirectory()) out.push(p);
    else if (deep && place.ext && e.isDirectory()) out.push(...await inPlace(p, place, false));
  }
  return out;
}

// Extension folders the editor's own list does not name. No readable list, no
// answer; a folder from the last day may still be installing.
async function oldEditorCopies(home, now) {
  const out = [];
  for (const [folder, name, processNames] of EDITORS) {
    const root = path.join(home, folder, 'extensions');
    let used;
    try {
      const list = JSON.parse(await fsp.readFile(path.join(root, 'extensions.json'), 'utf8'));
      if (!Array.isArray(list)) continue;
      used = list.map((x) => ({ id: String(x.identifier.id).toLowerCase(), folder: String(x.relativeLocation || path.basename(x.location.path)).toLowerCase(), version: x.version }));
    } catch { continue; }
    for (const e of await fsp.readdir(root, { withFileTypes: true }).catch(() => [])) {
      const m = e.isDirectory() && e.name.match(/^([a-z0-9][\w-]*\.[\w.-]+?)-(\d+\.\d+\.\d+.*)$/i);
      if (!m || used.some((u) => u.folder === e.name.toLowerCase())) continue;
      const p = path.join(root, e.name);
      const st = await fsp.stat(p).catch(() => null);
      if (!st || now - Math.max(st.mtimeMs, st.birthtimeMs) < DAY) continue;
      const current = used.find((u) => u.id === m[1].toLowerCase());
      out.push({
        path: p, kind: 'old', app: name, label: m[1].split('.').slice(1).join('.'), at: st.mtimeMs, processNames,
        where: `Version ${m[2]}`, note: current ? `${name} uses version ${current.version} now. That one stays.` : `${name} no longer lists this extension.`
      });
    }
  }
  return out;
}

const libraries = (home) => [{ root: path.join(home, 'Library'), shared: false }, { root: '/Library', shared: true }];

async function scan({ home = os.homedir(), libs = libraries(home), macOS = parseInt(process.getSystemVersion ? process.getSystemVersion() : '0', 10), here = undefined, now = Date.now() } = {}) {
  const apps = here === undefined ? await installed() : here; // null: the apps could not be read, so nothing is called an orphan
  const rows = await oldEditorCopies(home, now);
  for (const { root, shared } of libs) {
    for (const place of PLACES) {
      for (const p of await inPlace(path.join(root, place.dir), place)) {
        const info = await about(p);
        if (info.id && /^com\.apple\./i.test(info.id)) continue; // part of macOS or an Apple app
        if (place.kind === 'Adobe panel' && /^com\.adobe\./i.test(path.basename(p))) continue; // Adobe's own, such as its start screen
        const st = await fsp.stat(p).catch(() => null);
        if (!st) continue;
        const dead = info.only32 || (place.deadFrom !== undefined && macOS >= place.deadFrom);
        const orphan = !dead && place.app && apps && info.id && !belongsToSomething(info.id, apps);
        const name = path.basename(p).replace(place.ext || /$^/, '');
        rows.push({
          path: p, kind: dead ? 'dead' : orphan ? 'orphan' : 'other', app: place.kind, label: name, shared, at: st.birthtimeMs,
          processNames: place.runs ? [name] : [],
          where: `${info.version ? `Version ${info.version} · ` : ''}added ${day(st.birthtimeMs)}${shared ? ' · for all users, needs your Mac password' : ''}`,
          note: info.only32 ? 'It is 32-bit, and macOS stopped running those in 2019.' : place.note || 'Apps that use it will no longer show it.'
        });
      }
    }
  }
  const items = [];
  for (const r of rows) {
    if (ignore.touches(r.path) || (!r.shared && isProtected(r.path))) continue;
    const sizeBytes = (await duSize(r.path)) || 0;
    items.push({ id: r.path, app: r.app, kind: r.kind, label: r.label, where: r.where, note: r.note, sizeBytes, reveal: r.path, files: [{ path: r.path, sizeBytes, processNames: r.processNames, appDisplayName: r.processNames[0] || null, shared: !!r.shared }] });
  }
  items.sort((a, b) => b.sizeBytes - a.sizeBytes || a.label.localeCompare(b.label));
  return { ok: true, items, totalBytes: items.reduce((s, i) => s + i.sizeBytes, 0) };
}

// Looked at again right before the move: a real add-on, directly in one of the
// known folders of /Library (or one folder down), reached through no link.
function isShared(p, root = '/Library') {
  try {
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink() || path.resolve(p) !== p) return false;
    return PLACES.some((place) => {
      const base = path.join(root, place.dir);
      if (!p.startsWith(base + path.sep)) return false;
      const rel = p.slice(base.length + 1);
      const depth = rel.split(path.sep).length;
      return (place.ext ? depth <= 2 && place.ext.test(rel) : depth === 1 && st.isDirectory())
        && fs.realpathSync.native(p) === path.join(fs.realpathSync.native(root), place.dir, rel);
    });
  } catch { return false; }
}

async function trashShared(p, { root, osascript = run } = {}) {
  if (!isShared(p, root)) throw new Error('This location is protected and cannot be deleted.');
  const lines = ['on run argv', 'with timeout of 600 seconds', 'tell application "Finder" to delete (POSIX file (item 1 of argv) as alias)', 'end timeout', 'end run'];
  const r = await osascript('/usr/bin/osascript', [...lines.flatMap((l) => ['-e', l]), p], 620000);
  if (r.ok && !fs.existsSync(p)) return;
  if (/-128\b/.test(r.err)) throw new Error('You cancelled it, so nothing was moved.');
  if (/-1743\b/.test(r.err)) throw new Error('macOS did not let LcinoCare ask Finder. Allow it under Privacy & Security, Automation.');
  throw new Error('Finder could not move it to the Trash.');
}

module.exports = { scan, isShared, trashShared, PLACES };
