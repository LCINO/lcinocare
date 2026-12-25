'use strict';

// Tests for the memory reading, maintenance tasks, Full Disk Access report,
// File Leftovers and the wording around the Trash. Throwaway fake home only.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const FAKE_HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lcinocare-bugs-')));
process.env.HOME = FAKE_HOME; // set before requiring the modules

const health = require('../src/main/health');
const maintenance = require('../src/main/maintenance');
const permissions = require('../src/main/permissions');
const scanner = require('../src/main/scanner');
const leftovers = require('../src/main/leftovers');

const H = (...p) => path.join(FAKE_HOME, ...p);
const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
function mk(rel, content = 'x') {
  fs.mkdirSync(path.dirname(H(rel)), { recursive: true });
  fs.writeFileSync(H(rel), content);
  return H(rel);
}

test('every electron class the main process creates is imported', () => {
  const code = src('main/main.js');
  const imported = code.match(/const \{([^}]+)\} = require\('electron'\)/)[1].split(',').map((s) => s.trim());
  assert.ok(code.includes('new Notification('));
  assert.ok(imported.includes('Notification'));
});

// ── memory ────────────────────────────────────────────────────────────────

test('memory in use leaves the file cache out', () => {
  const out = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                    10.
Pages wired down:                             200.
Pages purgeable:                               50.
File-backed pages:                            300.
Anonymous pages:                              450.
Pages stored in compressor:                   999.
Pages occupied by compressor:                 100.
`;
  assert.deepEqual(health.parseVmStat(out), { usedBytes: 700 * 16384, cachedBytes: 350 * 16384 });
  assert.equal(health.parseVmStat('something else'), null);
});

test('the memory figures of this Mac add up', async () => {
  const m = await health.memory();
  assert.equal(m.usedBytes + m.freeBytes, m.totalBytes);
  assert.equal(m.usedPct, Math.round((m.usedBytes / m.totalBytes) * 100));
});

// ── maintenance ───────────────────────────────────────────────────────────

test('the maintenance scripts are offered only where periodic exists', () => {
  const offered = maintenance.available().some((t) => t.id === 'maintenance-scripts');
  assert.equal(offered, fs.existsSync('/usr/sbin/periodic'));
  assert.ok(maintenance.available().some((t) => t.id === 'flush-dns'));
});

test('Speed Up Mail compacts the database, in a path with spaces', async () => {
  const mailDir = H('Library/My Mail');
  const db = path.join(mailDir, 'V10', 'MailData', 'Envelope Index');
  fs.mkdirSync(path.dirname(db), { recursive: true });
  execFileSync('/usr/bin/sqlite3', [db, 'create table t(x); insert into t select zeroblob(500000); delete from t;']);
  const before = fs.statSync(db).size;
  const r = await maintenance.compactMail({ mailDir, mailRunning: false });
  assert.equal(r.ok, true, r.reason);
  assert.ok(fs.statSync(db).size < before);
});

test('Speed Up Mail leaves a running Mail alone and creates nothing', async () => {
  const mailDir = H('Library/Empty Mail');
  fs.mkdirSync(path.join(mailDir, 'V10', 'MailData'), { recursive: true });
  assert.match((await maintenance.compactMail({ mailDir, mailRunning: true })).reason, /running/);
  assert.match((await maintenance.compactMail({ mailDir, mailRunning: false })).reason, /No Mail database/);
  assert.deepEqual(fs.readdirSync(path.join(mailDir, 'V10', 'MailData')), []);
});

// ── Full Disk Access ──────────────────────────────────────────────────────

test('only folders macOS refuses count as blocked', async () => {
  const readdir = async (dir) => {
    if (dir.endsWith('Safari')) throw Object.assign(new Error('no'), { code: 'EPERM' });
    if (dir.endsWith('Mail')) throw Object.assign(new Error('no'), { code: 'ENOENT' });
    return [];
  };
  assert.deepEqual(await permissions.blockedFolders({ home: '/h', readdir }), ['/h/Library/Safari']);
});

test('a scan reports a blocked folder', async (t) => {
  assert.equal((await scanner.scan()).fdaBlocked, false);
  const guarded = '/Library/Application Support/com.apple.TCC';
  if (!(await permissions.isBlocked(guarded))) return t.skip('this process has Full Disk Access');
  fs.symlinkSync(guarded, H('.Trash'));
  const r = await scanner.scan();
  fs.unlinkSync(H('.Trash'));
  assert.equal(r.fdaBlocked, true);
  assert.equal(r.trash.unreadable, true);
});

// ── File Leftovers ────────────────────────────────────────────────────────

const plist = (id) => `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string></dict></plist>`;
const opts = { appRoots: [H('Apps')], jobDirs: [H('Jobs')], spotlight: false };

test('leftovers are folders no app, agent or helper on this Mac explains', async () => {
  mk('Apps/Kept.app/Contents/Info.plist', plist('com.kept.Kept'));
  mk('Apps/Suite/Renamed Thing.app/Contents/Info.plist', plist('org.nested.Thing'));
  mk('Jobs/net.daemon.helper.plist');
  // gone
  const gone = [
    path.dirname(mk('Library/Application Support/com.gone.Editor/data', Buffer.alloc(50000, 1))),
    path.dirname(mk('Library/Saved Application State/com.gone.Editor.savedState/w')),
    path.dirname(mk('Library/Caches/com.gone.Editor.ShipIt/w')),
    mk('Library/HTTPStorages/com.gone.Editor.binarycookies')
  ];
  // still explained by something
  mk('Library/Caches/com.kept.Kept/x');
  mk('Library/Caches/com.kept.Updater/x');
  mk('Library/Caches/org.nested.Thing/x');
  mk('Library/Caches/net.daemon.agent/x');
  mk('Library/Caches/com.othervendor.kept/x'); // shares an installed app's name
  mk('Library/Caches/com.apple.Something/x');
  mk('Library/Caches/org.swift.swiftpm/x'); // Apple's developer tools
  // not a bundle id, or protected
  mk('Library/Logs/mytool.err.log');
  mk('Library/Logs/my-tool-tunnel.err.log');
  mk('Library/Application Support/Some Folder/x');
  mk('Library/Preferences/com.gone.Editor.plist');
  mk('Library/Containers/com.gone.Editor/x');
  fs.symlinkSync(H('Apps'), H('Library/Caches/com.gone.Link'));

  const r = await leftovers.scan(opts);
  assert.equal(r.ok, true);
  assert.deepEqual(r.items.map((i) => i.path).sort(), gone.sort());
  assert.ok(r.items.every((i) => i.safety === 'review' && i.sizeBytes > 0));
});

test('a folder with a plain name is a leftover only with proof that its app is gone', async () => {
  const old = new Date(Date.now() - 40 * 864e5);
  const folder = (name, files, when = old) => {
    const dir = H(`Library/Application Support/${name}`);
    files.forEach((f) => mk(`Library/Application Support/${name}/${f}`));
    [...files, ''].forEach((f) => fs.utimesSync(path.join(dir, f), when, when));
    return dir;
  };
  const electron = ['Cookies', 'Local State', 'Network Persistent State'];
  mk('Apps/Kept.app/Contents/Info.plist', plist('com.kept.Kept'));
  // An Electron app whose data folder is named after package.json, inside app.asar.
  mk('Apps/Long Name.app/Contents/Info.plist', plist('com.long.Name'));
  const pkg = JSON.stringify({ name: 'shorty' });
  const list = Buffer.from(JSON.stringify({ files: { 'package.json': { size: pkg.length, offset: '0' } } }));
  const sizes = Buffer.alloc(16);
  [4, list.length + 8, list.length + 4, list.length].forEach((n, i) => sizes.writeUInt32LE(n, i * 4));
  mk('Apps/Long Name.app/Contents/Resources/app.asar', Buffer.concat([sizes, list, Buffer.from(pkg)]));

  const gone = [folder('GoneChat', electron), folder('Fetcher', ['settings'])];
  gone.push(path.dirname(mk('Library/Logs/GoneChat/main.log')));
  mk('Library/Preferences/org.gone.Fetcher.plist');
  folder('Kept', electron);
  folder('kept-helper', electron);
  folder('shorty', electron);
  folder('Electron', electron); // shared by every unpackaged Electron app
  folder('BusyDevApp', electron, new Date()); // written to today
  folder('Knowledge', ['db']); // no proof that an app made it

  const r = await leftovers.scan(opts);
  assert.deepEqual(r.items.filter((i) => !i.bundleId).map((i) => i.path).sort(), gone.sort());
});

test('the appearance is remembered, and only known ones are accepted', () => {
  const appearance = require('../src/main/appearance');
  const dir = H('Look');
  fs.mkdirSync(dir);
  assert.equal(appearance.read(dir), 'system');
  assert.equal(appearance.write(dir, 'dark'), true);
  assert.equal(appearance.read(dir), 'dark');
  assert.equal(appearance.write(dir, 'pink'), false);
  assert.equal(appearance.read(dir), 'dark');
  fs.writeFileSync(path.join(dir, 'appearance.json'), 'broken');
  assert.equal(appearance.read(dir), 'system');
});

test('nothing is a leftover when the installed apps cannot be read', async () => {
  for (const root of ['NoSuchFolder', 'EmptyApps']) {
    if (root === 'EmptyApps') fs.mkdirSync(H(root));
    const r = await leftovers.scan({ ...opts, appRoots: [H(root)] });
    assert.equal(r.ok, false);
    assert.deepEqual(r.items, []);
  }
});

// ── renderer ──────────────────────────────────────────────────────────────

test('every landing button and tool opens a view that exists, and the right one', () => {
  const window = {};
  vm.runInNewContext(src('renderer/modules.js'), { window });
  const { MODULES, TOOLS, byId } = window.LcinoModules;
  const app = src('renderer/app.js');
  const views = app.slice(app.indexOf('const VIEWS = {'), app.indexOf('// Open a view, optionally'));
  const exists = (v) => new RegExp(`^  '?${v}'?: \\{`, 'm').test(views);
  for (const m of MODULES) {
    for (const v of [m.scanTo, ...(m.rows || []).map((r) => r.view)]) if (v) assert.ok(exists(v), `${m.id} → ${v}`);
  }
  for (const t of TOOLS) if (t.view) assert.ok(exists(t.view), t.label);
  assert.equal(byId('spacelens').scanTo, 'bubble');
  assert.equal(byId('applications').rows.find((r) => r.label === 'File Leftovers').view, 'leftovers-tool');
});

test('no page script redeclares the preload bridge (a syntax error in the real app)', () => {
  for (const f of ['menu.js', 'app.js', 'filetherapy.js', 'onboarding.js', 'modules.js', 'icons.js']) {
    assert.doesNotMatch(src(`renderer/${f}`), /^(const|let|class) lcino\b/m, f);
  }
});

test('Quick Clean says moved to the Trash, not freed', () => {
  const code = src('renderer/menu.js');
  const fn = code.slice(code.indexOf('const fmt ='), code.indexOf('const setStatus'))
    + code.slice(code.indexOf('function quickCleanText'), code.indexOf('function renderMetrics'));
  const text = vm.runInNewContext(`${fn}; quickCleanText`);
  assert.match(text({ freedBytes: 5 * 1048576, count: 2, skipped: 0 }), /5 MB moved to the Trash.*Empty the Trash/);
  assert.doesNotMatch(text({ freedBytes: 5 * 1048576, count: 2, skipped: 1 }), /freed/);
  assert.match(text({ freedBytes: 0, count: 0, skipped: 3 }), /Nothing moved.*3 skipped/);
});

test.after(() => fs.rmSync(FAKE_HOME, { recursive: true, force: true }));
