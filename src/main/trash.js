'use strict';

// LcinoCare — how much is in the Trash. macOS keeps one Trash in the home folder
// and one on every other drive (/Volumes/X/.Trashes/<user id>). Finder's Empty
// Trash empties all of them together, so all of them are measured.

const fsp = require('fs').promises;
const os = require('os');
const path = require('path');

async function drives(volumesDir) {
  const root = await fsp.stat('/').catch(() => null);
  const out = [];
  for (const name of await fsp.readdir(volumesDir).catch(() => [])) {
    const p = path.join(volumesDir, name);
    const st = await fsp.lstat(p).catch(() => null); // the startup disk is a link here
    if (st && st.isDirectory() && !(root && st.dev === root.dev)) out.push({ name, path: p });
  }
  return out;
}

// measure(path) → bytes, or null when macOS does not allow it.
async function bins(measure, { home = os.homedir(), volumesDir = '/Volumes', uid = process.getuid(), volumes = null } = {}) {
  const own = await measure(path.join(home, '.Trash'));
  const others = await Promise.all((volumes || await drives(volumesDir)).map(async (v) => {
    const dir = path.join(v.path, '.Trashes', String(uid));
    const err = await fsp.stat(dir).then(() => null, (e) => e);
    if (err && err.code !== 'EPERM' && err.code !== 'EACCES') return null; // nothing was ever thrown away there
    const size = err ? null : await measure(dir);
    return { name: v.name, sizeBytes: size || 0, unreadable: size === null };
  }));
  const list = others.filter((b) => b && (b.sizeBytes || b.unreadable));
  return {
    sizeBytes: (own || 0) + list.reduce((s, b) => s + b.sizeBytes, 0),
    homeBytes: own || 0, // only this part frees space on the Mac itself
    unreadable: own === null,
    drives: list
  };
}

module.exports = { bins };
