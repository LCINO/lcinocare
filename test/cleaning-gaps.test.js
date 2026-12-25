'use strict';

// Device backups, the Trash of every drive, old files, AI tool caches and the
// Ignore List. Everything lives in a throwaway fake home; the Trash is a stub.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gaps-test-')));
process.env.HOME = HOME; // set before requiring the modules
const trashed = [];
const load = Module._load;
Module._load = function (name, ...rest) {
  if (name === 'electron') return { shell: { trashItem: async (p) => { trashed.push(p); fs.rmSync(p, { recursive: true }); } } };
  return load.call(this, name, ...rest);
};

const ignore = require('../src/main/ignore');
const trash = require('../src/main/trash');
const cleaner = require('../src/main/cleaner');
const scanner = require('../src/main/scanner');
const iosBackups = require('../src/main/iosbackups');
const developer = require('../src/main/developer');
const duplicates = require('../src/main/duplicates');
const { RULES, GROUPS } = require('../src/main/rules');

const H = (...p) => path.join(HOME, ...p);
const mk = (rel, bytes = 10, fill = 1) => {
  fs.mkdirSync(path.dirname(H(rel)), { recursive: true });
  fs.writeFileSync(H(rel), typeof bytes === 'string' ? bytes : Buffer.alloc(bytes, fill));
  return H(rel);
};
const MB = 1e6;
const DATA = H('userdata');
fs.mkdirSync(DATA);
ignore.init(DATA);
const clearIgnored = () => ignore.list().forEach((e) => ignore.remove(e.id));

// ── device backups ────────────────────────────────────────────────────────

const ROOT = 'Library/Application Support/MobileSync/Backup';
const info = (name, date) => `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
<key>Device Name</key><string>${name}</string><key>Product Name</key><string>iPhone 15</string><key>Product Version</key><string>18.2</string>
<key>Last Backup Date</key><date>${date}</date><key>iTunes Files</key><data>AAAA</data></dict></plist>`;

test('no backup folder is an empty list, not an error', async () => {
  const r = await iosBackups.scan(HOME);
  assert.deepEqual([r.ok, r.items.length, !!r.blocked], [true, 0, false]);
});

test('backups are named, dated, and older ones are told apart from the newest', async () => {
  mk(`${ROOT}/AAA/Info.plist`, info('Test & amp Phone'.replace('& amp', '&amp;'), '2026-11-02T10:00:00Z'));
  mk(`${ROOT}/AAA/data`, 2 * MB);
  mk(`${ROOT}/AAA-20250102-101010/Info.plist`, info('Test Phone', '2025-01-02T10:00:00Z'));
  mk(`${ROOT}/BBB/Info.plist`, info('Old iPad', '2024-01-02T10:00:00Z'));
  mk(`${ROOT}/CCC/data`, 1000); // no Info.plist
  const { items } = await iosBackups.scan(HOME);
  const by = Object.fromEntries(items.map((i) => [path.basename(i.id), i]));
  assert.equal(items.length, 4);
  assert.equal(by.AAA.label, 'Test & Phone');
  assert.equal(by.AAA.kind, 'last');
  assert.match(by.AAA.where, /iOS 18\.2 · backed up Nov 2, 2026/);
  assert.ok(by.AAA.sizeBytes >= 2 * MB);
  assert.equal(by['AAA-20250102-101010'].kind, 'old');
  assert.equal(by.BBB.kind, 'last', 'the only backup of a device is never called old');
  assert.equal(by.CCC.kind, 'last');
  assert.match(by.CCC.note, /could not be read/);
});

test('a backup is removable only when its exact folder was let through', async () => {
  const p = H(ROOT, 'BBB');
  const item = { id: 'x', path: p, sizeBytes: 1 };
  const offered = new Map([[p, []], [H(ROOT), []]]);
  assert.equal((await cleaner.clean([item], { offered })).results[0].ok, false);
  const r = await cleaner.clean([item, { id: 'y', path: H(ROOT) }, { id: 'z', path: H(ROOT, 'AAA') }], { offered, allowPaths: [p] });
  assert.deepEqual(r.results.map((x) => x.ok), [true, false, false]);
  assert.deepEqual(trashed, [p]);
});

test('backups moved to another drive are reported as elsewhere', async () => {
  const other = H('other-home');
  fs.mkdirSync(path.join(other, 'Library/Application Support/MobileSync'), { recursive: true });
  fs.symlinkSync(H(ROOT), path.join(other, ROOT));
  const r = await iosBackups.scan(other);
  assert.equal(r.elsewhere, true);
  assert.equal(r.items.length, 0);
});

// ── trash ─────────────────────────────────────────────────────────────────

test('the Trash of every drive is counted; only the home part frees this Mac', async () => {
  mk('.Trash/a', 1 * MB);
  mk('vols/One/.Trashes/501/b', 3 * MB);
  mk('vols/Two/readme', 10);
  const volumes = ['One', 'Two'].map((name) => ({ name, path: H('vols', name) }));
  const r = await trash.bins((p) => scanner.duSize(p), { home: HOME, uid: 501, volumes });
  assert.ok(r.homeBytes >= 1 * MB && r.homeBytes < 2 * MB);
  assert.ok(r.sizeBytes >= 4 * MB);
  assert.deepEqual(r.drives.map((d) => d.name), ['One']);
});

test('a drive macOS will not let us read is shown as unknown, not as empty', async () => {
  const r = await trash.bins(async (p) => (p.includes('vols') ? null : 5), { home: HOME, uid: 501, volumes: [{ name: 'One', path: H('vols/One') }] });
  assert.deepEqual(r.drives, [{ name: 'One', sizeBytes: 0, unreadable: true }]);
  assert.equal(r.sizeBytes, 5);
});

test('links in the volumes folder are not drives', async () => {
  fs.mkdirSync(H('v2'));
  fs.symlinkSync('/', H('v2/Macintosh HD'));
  const r = await trash.bins(async () => 1, { home: HOME, uid: 501, volumesDir: H('v2') });
  assert.equal(r.drives.length, 0);
});

// ── old files ─────────────────────────────────────────────────────────────

test('a file counts as used when it was opened, changed or added', async () => {
  const p = mk('Downloads/old-looking.bin', 11 * MB);
  fs.utimesSync(p, new Date('2020-01-01'), new Date('2020-01-01'));
  const born = fs.statSync(p).birthtimeMs;
  const f = (await scanner.scan()).largeFiles.find((x) => x.path === p);
  assert.ok(f, 'listed');
  assert.equal(f.mtimeMs, Date.parse('2020-01-01'));
  assert.ok(f.usedMs >= born && f.usedMs >= f.mtimeMs);
});

// ── AI tools ──────────────────────────────────────────────────────────────

test('AI rules reach caches only: no sign-ins, settings or chats', () => {
  assert.ok(GROUPS.some((g) => g.id === 'ai-tools'));
  const paths = RULES.filter((r) => r.group === 'ai-tools' || r.id === 'vscode-caches').flatMap((r) => r.paths);
  for (const p of paths) {
    assert.doesNotMatch(p, /\/(User|Backups|sessions|chats|auth|globalStorage|Local Storage|tmp)(\/|$)/i, p);
    assert.equal(cleaner.isProtected(p), false, `${p} would be refused`);
  }
  assert.equal(new Set(RULES.map((r) => r.id)).size, RULES.length, 'rule ids are unique');
});

test('AI caches show up in a scan and LM Studio models in Developer Cleanup', async () => {
  mk('Library/Application Support/Cursor/CachedData/x', 2 * MB);
  mk('Library/Application Support/Cursor/User/settings.json', 2 * MB);
  mk('.lmstudio/models/maker/model-7b/w.gguf', 3 * MB);
  const g = (await scanner.scan()).groups.find((x) => x.id === 'ai-tools');
  assert.deepEqual(g.items.map((i) => i.path), [H('Library/Application Support/Cursor/CachedData')]);
  const dev = await developer.scan(HOME, { text: '', cwds: [] });
  const m = dev.items.find((i) => i.app === 'LM Studio');
  assert.equal(m.label, 'model-7b');
  assert.equal(m.kind, 'slow');
  const busy = await developer.scan(HOME, { text: `lms ${H('.lmstudio/models/maker/model-7b')}/w.gguf`, cwds: [] });
  assert.ok(!busy.items.some((i) => i.app === 'LM Studio'), 'a loaded model is left out');
});

// ── ignore list ───────────────────────────────────────────────────────────

test('an ignored item leaves every scan, its totals too', async () => {
  const p = H('Library/Application Support/Cursor/CachedData');
  const before = await scanner.scan();
  assert.equal(ignore.add([p], 'Cursor Caches').ok, true);
  const after = await scanner.scan();
  assert.ok(!after.groups.flatMap((g) => g.items).some((i) => i.path === p));
  assert.ok(before.safeBytes - after.safeBytes >= 2 * MB);
  assert.equal(scanner.withoutIgnored(before).safeBytes, after.safeBytes);
  ignore.add([H('Downloads')]);
  assert.equal((await scanner.scan()).largeFiles.length, 0, 'a folder covers what is inside');
  clearIgnored();
  assert.ok((await scanner.scan()).largeFiles.length > 0, 'and comes back');
});

test('duplicates and models skip ignored files', async () => {
  const a = mk('Documents/a.bin', 2 * MB, 7);
  mk('Documents/b.bin', 2 * MB, 7);
  assert.equal((await duplicates.findDuplicates({ minSizeMB: 1, roots: [H('Documents')] })).groups.length, 1);
  ignore.add([a, H('.lmstudio')]);
  assert.equal((await duplicates.findDuplicates({ minSizeMB: 1, roots: [H('Documents')] })).groups.length, 0);
  assert.ok(!(await developer.scan(HOME, { text: '', cwds: [] })).items.some((i) => i.app === 'LM Studio'));
  clearIgnored();
});

test('the cleaner refuses an ignored item, what is in it, and a folder that holds it', async () => {
  mk('Library/Caches/tool/keep/x');
  mk('Library/Caches/tool/other/x');
  ignore.add([H('Library/Caches/tool/keep')]);
  fs.symlinkSync(H('Library/Caches/tool/keep'), H('Library/Caches/link'));
  const n = trashed.length;
  const at = (p) => ({ id: p, path: H(p) });
  const { results } = await cleaner.clean([at('Library/Caches/tool/KEEP'), at('Library/Caches/tool/keep/x'), at('Library/Caches/tool'), at('Library/Caches/link'), at('Library/Caches/tool/other')]);
  assert.deepEqual(results.map((r) => r.ok), [false, false, false, false, true]);
  assert.equal(trashed.length, n + 1);
  clearIgnored();
});

test('the list survives a restart, rejects the home folder, and ignores bad data', () => {
  assert.equal(ignore.add([HOME]).ok, false);
  assert.equal(ignore.add(['/']).ok, false);
  assert.equal(ignore.add(['relative', 5]).ok, false);
  ignore.add([H('Documents/a.bin'), H('Documents/b.bin')], 'Two files');
  assert.equal(ignore.add([H('Documents/a.bin')]).already, true);
  ignore.init(DATA);
  assert.deepEqual(ignore.list().map((e) => [e.label, e.paths.length]), [['Two files', 2]]);
  assert.equal(ignore.touches(H('documents/A.bin')), true);
  assert.equal(ignore.touches(H('Documents/a.bin.old')), false);
  fs.writeFileSync(path.join(DATA, 'ignore.json'), '{"nope"');
  ignore.init(DATA);
  assert.deepEqual(ignore.list(), []);
});
