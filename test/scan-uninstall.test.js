'use strict';

// Tests for scan sizing, Stop, duplicate detection and uninstall. Everything
// lives in a throwaway fake home; nothing real is moved.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FAKE_HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lcinocare-scan-')));
process.env.HOME = FAKE_HOME; // set before requiring the modules

const scanner = require('../src/main/scanner');
const uninstaller = require('../src/main/uninstaller');

const H = (...p) => path.join(FAKE_HOME, ...p);
const KB = 1024;
function mk(rel, content = 'x') {
  fs.mkdirSync(path.dirname(H(rel)), { recursive: true });
  fs.writeFileSync(H(rel), content);
  return H(rel);
}

// ── sizing ────────────────────────────────────────────────────────────────

test('duSize reports the whole folder, not its first subfolder', async () => {
  mk('sized/a/small.bin', Buffer.alloc(8 * KB, 1));
  mk('sized/b/big.bin', Buffer.alloc(900 * KB, 1));
  mk('sized/top.bin', Buffer.alloc(300 * KB, 1));
  const size = await scanner.duSize(H('sized'));
  assert.ok(size >= 1208 * KB && size < 1400 * KB, `got ${size}`);
});

test('duSize handles single files and missing paths', async () => {
  assert.ok(await scanner.duSize(H('sized/top.bin')) >= 300 * KB);
  assert.equal(await scanner.duSize(H('nope')), null);
});

test('a scan adds up real sizes', async () => {
  mk('Library/Caches/Google/Chrome/Default/Cache/x', Buffer.alloc(40 * KB, 1));
  mk('Library/Caches/Google/Chrome/Profile 1/Cache/x', Buffer.alloc(2000 * KB, 1));
  const r = await scanner.scan();
  assert.equal(r.cancelled, false);
  assert.ok(r.safeBytes >= 2040 * KB, `got ${r.safeBytes}`);
});

// ── stop ──────────────────────────────────────────────────────────────────

test('Stop works at every stage of a scan', async () => {
  for (const stage of ['caches', 'sizes', 'appdata', 'duplicates', 'nodemodules', 'largefiles', 'trash']) {
    let hit = false;
    const r = await scanner.scan((e) => { if (e.stage === stage && !hit) { hit = true; scanner.cancelScan(); } });
    assert.ok(hit, `${stage} was reached`);
    assert.equal(r.cancelled, true, stage);
  }
});

test('Stop outside a scan does nothing, and the next measurement still works', async () => {
  assert.equal(scanner.cancelScan(), false);
  assert.ok(await scanner.duSize(H('sized')) > 0);
  assert.equal((await scanner.scan()).cancelled, false);
});

// ── duplicate copies ──────────────────────────────────────────────────────

test('only folders with identical contents count as duplicates', async () => {
  const body = Buffer.alloc(64 * KB, 7);
  for (const n of ['v1', 'v2', 'v3', 'v4']) mk(`dups/${n}/bin/tool`, body);
  // same size and names, one byte different
  const other = Buffer.from(body); other[1000] = 8;
  mk('dups/v5/bin/tool', other);
  // same bytes, different file name
  mk('dups/v6/bin/t00l', body);
  ['v1', 'v2', 'v3', 'v4', 'v5', 'v6'].forEach((n, i) => fs.utimesSync(H('dups', n), 1000 + i, 1000 + i));

  const res = await scanner.findDuplicateBundles([{ path: H('dups') }], () => {}, { minBytes: 1 });
  assert.equal(res.length, 1);
  assert.deepEqual(res[0].keep.map((p) => path.basename(p)), ['v4', 'v3']);
  assert.deepEqual(res[0].remove.map((p) => path.basename(p)), ['v2', 'v1']);
});

test('same-sized folders with different contents are never offered', async () => {
  for (const n of [1, 2, 3, 4]) mk(`photos/set${n}/img`, Buffer.alloc(64 * KB, n));
  assert.deepEqual(await scanner.findDuplicateBundles([{ path: H('photos') }], () => {}, { minBytes: 1 }), []);
});

test('contentDigest returns null when something cannot be read', async () => {
  const p = mk('locked/f', 'secret');
  fs.chmodSync(p, 0o000);
  assert.equal(await scanner.contentDigest(H('locked')), null);
  fs.chmodSync(p, 0o600);
});

// ── uninstall ─────────────────────────────────────────────────────────────

const APPS = H('FakeApplications');
const opts = (offeredPaths, trash) => ({ offered: new Set(offeredPaths), trash, appDirs: [APPS] });
function mkApp(name) {
  mk(`FakeApplications/${name}.app/Contents/Info.plist`, 'x');
  const left = mk(`Library/Application Support/${name}/data`, 'user data');
  return { app: path.join(APPS, `${name}.app`), leftover: path.dirname(left) };
}

test('uninstall moves the app first, then its leftovers', async () => {
  const { app, leftover } = mkApp('Zzdemo');
  const moved = [];
  const r = await uninstaller.uninstall({ appPath: app, leftovers: [{ path: leftover }] },
    opts([app, leftover], async (p) => moved.push(p)));
  assert.equal(r.appRemoved, true);
  assert.deepEqual(moved, [app, leftover]);
  assert.ok(r.freedBytes > 0);
});

test('if the app cannot be moved, its leftovers are left alone', async () => {
  const { app, leftover } = mkApp('Zzstuck');
  const tried = [];
  const r = await uninstaller.uninstall({ appPath: app, leftovers: [{ path: leftover }] },
    opts([app, leftover], async (p) => { tried.push(p); throw new Error('denied'); }));
  assert.equal(r.appRemoved, false);
  assert.equal(r.freedBytes, 0);
  assert.deepEqual(tried, [app]);
  assert.ok(r.results.every((x) => !x.ok));
});

test('uninstall refuses apps never shown, and protected leftovers', async () => {
  const { app } = mkApp('Zzguard');
  const keychains = path.dirname(mk('Library/Keychains/login.keychain-db', 'k'));
  const moved = [];
  const trash = async (p) => moved.push(p);
  assert.equal((await uninstaller.uninstall({ appPath: app, leftovers: [] }, opts([], trash))).appRemoved, false);
  assert.deepEqual(moved, []);
  const r = await uninstaller.uninstall({ appPath: app, leftovers: [{ path: keychains }] }, opts([app, keychains], trash));
  assert.equal(r.appRemoved, true);
  assert.deepEqual(moved, [app]);
});

test('only real app bundles directly inside an Applications folder qualify', () => {
  const { app } = mkApp('Zzreal');
  mk('FakeApplications/notes.txt');
  mk('FakeApplications/file.app');
  mk('Elsewhere/Zzother.app/Contents/Info.plist');
  fs.symlinkSync(H('Elsewhere/Zzother.app'), path.join(APPS, 'Zzlink.app'));
  const ok = (p) => uninstaller.isUninstallable(p, [APPS]);
  assert.equal(ok(app), true);
  for (const p of [APPS, path.join(APPS, 'notes.txt'), path.join(APPS, 'file.app'), path.join(APPS, 'Zzlink.app'),
    H('Elsewhere/Zzother.app'), path.join(app, 'Contents'), path.join(APPS, '..', 'Elsewhere', 'Zzother.app'),
    path.join(APPS, 'missing.app'), 'Zzreal.app', '', null]) {
    assert.equal(ok(p), false, String(p));
  }
  assert.equal(uninstaller.isUninstallable('/System/Applications/Mail.app'), false);
});

// ── wiring ────────────────────────────────────────────────────────────────

test('every call the UI can make has a handler in the main process', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', 'main', f), 'utf8');
  const handled = new Set([...read('main.js').matchAll(/ipcMain\.handle\('([^']+)'/g)].map((m) => m[1]));
  const called = [...read('preload.js').matchAll(/invoke\('([^']+)'/g)].map((m) => m[1]);
  assert.ok(called.length > 30);
  assert.deepEqual(called.filter((c) => !handled.has(c)), []);
});

test.after(() => fs.rmSync(FAKE_HOME, { recursive: true, force: true }));

test('inspect shows what the app keeps in its containers, without offering it', async () => {
  const { app } = mkApp('Zzchat');
  const mine = path.dirname(mk('Library/Containers/com.zz.chat/a', Buffer.alloc(2e6, 1)));
  const helper = path.dirname(mk('Library/Containers/com.zz.chat.share/a', Buffer.alloc(2e6, 1)));
  const group = path.dirname(mk('Library/Group Containers/group.com.zz.chat/a', Buffer.alloc(3e6, 1)));
  mk('Library/Containers/com.zz.chatter/a', Buffer.alloc(2e6, 1));
  const kept = await uninstaller.findKept(app, 'com.zz.chat', { home: H('.'), groups: async () => ['group.com.zz.chat', '..', 'group.absent'] });
  assert.deepEqual(kept.map((k) => k.path).sort(), [mine, helper, group].sort());
  assert.equal(kept[0].path, group);
  assert.deepEqual(await uninstaller.appGroups(app), []);
});
