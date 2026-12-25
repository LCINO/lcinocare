'use strict';

// LcinoCare — what Spotlight knows about when files and apps were last opened
// and when they arrived. Missing dates are common: macOS does not record every
// opening, so callers must never read "no date" as "not used".

const { execFile } = require('child_process');

const BATCH = 100;
const parse = (v) => Date.parse(v.trim().replace(/^(\S+) (\S+) \+0000$/, '$1T$2Z')) || 0;

function ask(name, paths) {
  return new Promise((resolve) => {
    execFile('/usr/bin/mdls', ['-raw', '-name', name, ...paths], { timeout: 20000, maxBuffer: 4 * 1048576 }, (_e, out) => {
      const values = String(out || '').split('\0');
      resolve(values.length === paths.length ? values.map(parse) : []); // a file that went away shifts the rest
    });
  });
}

// → [{ opened, added }] in the order of `paths`, in ms, 0 when unknown.
async function read(paths, stopped = () => false) {
  const out = paths.map(() => ({ opened: 0, added: 0 }));
  const starts = Array.from({ length: Math.ceil(paths.length / BATCH) }, (_, i) => i * BATCH);
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (starts.length && !stopped()) {
      const from = starts.shift();
      const batch = paths.slice(from, from + BATCH);
      // One date per call: asked for two, mdls puts them in an order of its own.
      const [opened, added] = await Promise.all(['kMDItemLastUsedDate', 'kMDItemDateAdded'].map((name) => ask(name, batch)));
      batch.forEach((_p, k) => { out[from + k] = { opened: opened[k] || 0, added: added[k] || 0 }; });
    }
  }));
  return out;
}

module.exports = { read };
