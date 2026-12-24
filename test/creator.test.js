'use strict';

// Creator Cleanup: finds what editing apps make, never projects or footage.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lcinocare-creator-')));
process.env.HOME = HOME; // set before requiring the modules
const creator = require('../src/main/creator');
const cleaner = require('../src/main/cleaner');

const H = (p) => path.join(HOME, p);
const DAY = 86400000;
function file(p, mb = 2, ageDays = 0) {
  fs.mkdirSync(path.dirname(H(p)), { recursive: true });
  fs.writeFileSync(H(p), Buffer.alloc(mb * 1048576, 1));
  const t = new Date(Date.now() - ageDays * DAY);
  fs.utimesSync(H(p), t, t);
}
const offered = (r) => r.items.flatMap((i) => i.files.map((f) => path.relative(HOME, f.path))).sort();

test('an empty Mac offers nothing', async () => {
  file('Movies/holiday.mp4');
  file('Documents/ProxyMedia/mine.mov'); // common name, not next to Resolve's cache
  file('Movies/Previews/mine.mov');
  assert.deepEqual((await creator.scan(HOME)).items, []);
});

test('generated files are found, projects and footage are not', async () => {
  const uuid = '01234567-89ab-cdef-0123-456789abcdef';
  file('Movies/Wedding/Wedding.prproj');
  file('Movies/Wedding/Footage/C001.mov');
  file('Movies/Wedding/Adobe Premiere Pro Captured Video/tape.mov');
  file('Movies/Wedding/Adobe Premiere Pro Video Previews/Wedding.PRV/r.mov');
  for (let i = 0; i < 8; i++) file(`Movies/Wedding/Adobe Premiere Pro Auto-Save/Wedding--${uuid}-2026-01-0${i + 1}_10-20-30.prproj`, 1, 100 - i);
  file('Movies/My Films.fcpbundle/Trip/Render Files/High Quality Media/r.mov');
  file('Movies/My Films.fcpbundle/Trip/Transcoded Media/Proxy Media/p.mov');
  file('Movies/My Films.fcpbundle/Trip/Original Media/o.mov');
  file('Movies/CacheClip/abc/1.dvcc');
  file('Movies/CacheClip/OptimizedMedia/1.dvcc');
  file('Movies/ProxyMedia/1.mov');
  file('Movies/CapCut/User Data/Cache/effect/e.bin');
  file('Movies/CapCut/User Data/Projects/com.lveditor.draft/0101/draft.json');
  file('Library/Caches/Adobe/After Effects/26.0/Disk Cache - Mac.noindex/x');
  const r = await creator.scan(HOME);
  assert.deepEqual(offered(r), [
    'Library/Caches/Adobe/After Effects/26.0/Disk Cache - Mac.noindex',
    'Movies/CacheClip/OptimizedMedia',
    'Movies/CacheClip/abc',
    'Movies/CapCut/User Data/Cache',
    'Movies/My Films.fcpbundle/Trip/Render Files',
    'Movies/My Films.fcpbundle/Trip/Transcoded Media/Proxy Media',
    'Movies/ProxyMedia',
    `Movies/Wedding/Adobe Premiere Pro Auto-Save/Wedding--${uuid}-2026-01-01_10-20-30.prproj`,
    `Movies/Wedding/Adobe Premiere Pro Auto-Save/Wedding--${uuid}-2026-01-02_10-20-30.prproj`,
    `Movies/Wedding/Adobe Premiere Pro Auto-Save/Wedding--${uuid}-2026-01-03_10-20-30.prproj`,
    'Movies/Wedding/Adobe Premiere Pro Video Previews'
  ].sort());
  const kind = (label, app) => r.items.find((i) => i.label === label && i.app === app).kind;
  assert.equal(kind('Render files', 'Final Cut Pro'), 'rebuild');
  assert.equal(kind('Proxy media', 'Final Cut Pro'), 'slow');
  assert.equal(kind('Old auto-saves', 'Adobe Premiere Pro'), 'backup');
  for (const f of r.items.flatMap((i) => i.files)) {
    assert.ok(f.processNames.length, f.path); // so an open app blocks the delete
    assert.equal(cleaner.isProtected(f.path), false);
  }
  assert.equal(r.complete, true);
});

test('auto-saves are grouped by project, and recent or newest ones are kept', () => {
  const name = creator.autoSaveProject;
  assert.equal(name('Trip auto-save 12.aep'), 'trip');
  assert.equal(name('Trip--01234567-89ab-cdef-0123-456789abcdef-2026-01-02_10-20-30.prproj'), 'trip');
  assert.equal(name('Trip-3.prproj'), 'trip');
  const now = Date.now();
  const f = (project, days) => ({ project, path: `${project}${days}`, mtimeMs: now - days * DAY });
  assert.deepEqual(creator.oldBackups([f('a', 400), f('a', 300)], now), []); // the only copies left
  assert.deepEqual(creator.oldBackups([1, 2, 3, 4, 5, 6, 7].map((d) => f('a', d)), now), []); // all recent
  assert.deepEqual(creator.oldBackups([90, 80, 70, 60, 50, 40, 35].map((d) => f('a', d)), now).map((x) => x.path).sort(), ['a80', 'a90']);
});

test('a cleanup that moved nothing is not in the history', () => {
  const dir = H('userdata');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'history.json'), JSON.stringify([{ kind: 'clean', count: 0 }, { kind: 'trash', count: 0 }]));
  cleaner.appendHistory(dir, { kind: 'clean', count: 0 });
  cleaner.appendHistory(dir, { kind: 'clean', count: 2 });
  assert.deepEqual(cleaner.readHistory(dir).map((h) => h.kind + h.count), ['clean2', 'trash0']);
});

test.after(() => fs.rmSync(HOME, { recursive: true, force: true }));
