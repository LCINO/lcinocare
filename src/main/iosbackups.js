'use strict';

// LcinoCare — iPhone & iPad Backups that Finder made on this Mac.
// A backup may be the only copy of someone's photos and messages, so nothing is
// ever picked for the user, and an older backup of a device is told apart from
// its newest one. The folder is on the cleaner's blocklist; only the exact
// backup folders found here are let through (see main.js, scan:clean).

const { execFile } = require('child_process');
const fsp = require('fs').promises;
const os = require('os');
const path = require('path');
const ignore = require('./ignore');
const { duSize } = require('./scanner');

const DU_MS = 600000; // a backup can hold hundreds of thousands of files

// The plist also holds icons, so it is read key by key instead of as JSON.
const readKey = (plist, name) => new Promise((resolve) => {
  execFile('/usr/bin/plutil', ['-extract', name, 'raw', '-o', '-', plist], { timeout: 10000 }, (err, out) => resolve(err ? '' : String(out).trim()));
});

const day = (ms) => new Date(ms).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

async function scan(home = os.homedir()) {
  const root = path.join(home, 'Library', 'Application Support', 'MobileSync', 'Backup');
  const none = { ok: true, items: [], totalBytes: 0 };
  let list;
  try {
    // Some people move the folder to another drive and leave a link behind.
    if ((await fsp.lstat(root)).isSymbolicLink()) return { ...none, elsewhere: true };
    list = await fsp.readdir(root, { withFileTypes: true });
  } catch (e) {
    return e.code === 'ENOENT' ? none : { ...none, blocked: true };
  }

  const found = await Promise.all(list.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map(async (e) => {
    const p = path.join(root, e.name);
    if (ignore.touches(p)) return null;
    const plist = path.join(p, 'Info.plist');
    const [name, model, version, date] = await Promise.all(['Device Name', 'Product Name', 'Product Version', 'Last Backup Date'].map((k) => readKey(plist, k)));
    const st = await fsp.stat(p);
    const at = Date.parse(date);
    return {
      path: p, name, model, version, dated: !Number.isNaN(at), at: Number.isNaN(at) ? st.mtimeMs : at,
      device: e.name.replace(/-\d{8}-\d{6}$/, ''), // archived backups add a date to the device's id
      sizeBytes: await duSize(p, { timeoutMs: DU_MS })
    };
  }));

  const backups = found.filter(Boolean).sort((a, b) => b.at - a.at);
  const newest = new Map();
  for (const b of backups) if (b.name && !newest.has(b.device)) newest.set(b.device, b);
  const items = backups.map((b) => {
    const latest = newest.get(b.device);
    const old = latest && latest !== b;
    const model = b.model || 'iPhone or iPad';
    return {
      id: b.path,
      app: model,
      kind: old ? 'old' : 'last',
      label: b.name || 'Backup without a name',
      where: `${b.version ? `iOS ${b.version} · ` : ''}${b.dated ? 'backed up' : 'changed'} ${day(b.at)}`,
      note: !b.name ? 'Its details could not be read. The backup may be unfinished or damaged.'
        : old ? `A newer backup of this device, from ${day(latest.at)}, stays.`
          : 'The newest backup of this device on this Mac.',
      sizeBytes: b.sizeBytes || 0,
      reveal: b.path,
      files: [{ path: b.path, sizeBytes: b.sizeBytes || 0 }]
    };
  });
  return { ok: true, items, totalBytes: items.reduce((s, i) => s + i.sizeBytes, 0) };
}

module.exports = { scan };
