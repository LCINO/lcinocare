'use strict';

// Unused apps, and Plug-ins & Extensions. Everything lives in throwaway
// folders; Finder and the Trash are stubs.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'plugins-test-')));
process.env.HOME = HOME; // set before requiring the modules
const uninstaller = require('../src/main/uninstaller');
const lastUsed = require('../src/main/lastused');
const plugins = require('../src/main/plugins');
const cleaner = require('../src/main/cleaner');
const ignore = require('../src/main/ignore');

const DAY = 864e5;
const NOW = Date.now();
const H = (...p) => path.join(HOME, ...p);
const mk = (rel, text = 'x', ageDays = 0) => {
  fs.mkdirSync(path.dirname(H(rel)), { recursive: true });
  fs.writeFileSync(H(rel), text);
  if (ageDays) age(rel, ageDays);
  return H(rel);
};
const age = (rel, days) => fs.utimesSync(H(rel), new Date(NOW - days * DAY), new Date(NOW - days * DAY));
const plist = (o) => `<?xml version="1.0"?><plist version="1.0"><dict>${Object.entries(o).map(([k, v]) => `<key>${k}</key><string>${v}</string>`).join('')}</dict></plist>`;

// ── unused apps ───────────────────────────────────────────────────────────

test('an app is unused only with proof', async () => {
  const app = (name, id) => { mk(`Applications/${name}.app/Contents/Info.plist`, plist({ CFBundleIdentifier: id })); age(`Applications/${name}.app`, 300); return { name, path: H(`Applications/${name}.app`) }; };
  const apps = [app('Old', 'com.a.old'), app('Recent', 'com.a.recent'), app('Silent', 'com.a.silent'), app('Working', 'com.a.working'), app('Fresh', 'com.a.fresh'), app('Helper', 'com.a.helper'), app('Widget', 'com.a.widget')];
  mk('Library/Preferences/com.a.silent.plist', 'x', 250);
  mk('Library/Preferences/com.a.working.plist', 'x', 3);
  const dates = {
    Old: { opened: NOW - 200 * DAY, added: 0 }, Recent: { opened: NOW - 20 * DAY, added: 0 },
    Silent: { opened: 0, added: NOW - 300 * DAY }, Working: { opened: 0, added: NOW - 300 * DAY },
    Fresh: { opened: 0, added: NOW - 5 * DAY }, Helper: { opened: NOW - 400 * DAY, added: 0 }, Widget: { opened: NOW - 400 * DAY, added: 0 }
  };
  const ps = ['/bin/echo', `${H('Applications/Helper.app')}/Contents/MacOS/agent\n${H('Applications/Widget.app')}/Contents/PlugIns/w.appex/Contents/MacOS/w`];
  const r = await uninstaller.usage(apps, { home: HOME, now: NOW, ps, read: async (paths) => paths.map((p) => dates[path.basename(p, '.app')]) });
  const by = Object.fromEntries(r.map((u) => [path.basename(u.path, '.app'), u]));
  assert.equal(by.Old.unused, true);
  assert.equal(by.Recent.unused, false);
  assert.equal(by.Silent.unused, true, 'no opening date, and its files are old');
  assert.equal(by.Silent.openedMs, null, 'an unknown date is not shown as an opening date');
  assert.equal(by.Working.unused, false, 'no opening date, but its settings changed');
  assert.equal(by.Fresh.unused, false, 'just added');
  assert.deepEqual([by.Helper.running, by.Helper.unused], [true, false], 'something of it is running');
  assert.equal(by.Widget.unused, true, 'an extension macOS keeps running is not use');
});

test('opening and arrival dates are not mixed up', async () => {
  // System apps have an arrival date or none, and mdls must agree with us.
  const { execFileSync } = require('child_process');
  const paths = ['/System/Applications/Calculator.app', '/System/Applications/TextEdit.app', H('gone')].slice(0, 2);
  const got = await lastUsed.read(paths);
  const ask = (k, p) => Date.parse(execFileSync('/usr/bin/mdls', ['-raw', '-name', k, p]).toString().replace(/^(\S+) (\S+) \+0000$/, '$1T$2Z')) || 0;
  paths.forEach((p, i) => assert.deepEqual(got[i], { opened: ask('kMDItemLastUsedDate', p), added: ask('kMDItemDateAdded', p) }));
});

// ── plug-ins ──────────────────────────────────────────────────────────────

const HERE = { vendors: new Set(['com.maker']), names: new Set(['studio']) };
const SYS = H('SystemLibrary');
const libs = [{ root: H('Library'), shared: false }, { root: SYS, shared: true }];
const bundle = (rel, id) => mk(`${rel}/Contents/Info.plist`, plist({ CFBundleIdentifier: id, CFBundleShortVersionString: '1.2' }));
const scan = (o = {}) => plugins.scan({ home: HOME, libs, macOS: 27, here: HERE, ...o });
const kinds = (r) => Object.fromEntries(r.items.map((i) => [i.label, i.kind]));

test('add-ons are sorted by what is known about them', async () => {
  bundle('Library/Audio/Plug-Ins/VST3/Maker/Reverb.vst3', 'org.nobody.reverb');
  bundle('Library/Internet Plug-Ins/Flash.plugin', 'com.adobe.flash');
  mk('Library/Application Support/Adobe/CEP/extensions/com.adobe.ccx.start-2.7/x'); // Adobe's own: never listed
  bundle('Library/QuickLook/Peek.qlgenerator', 'com.maker.peek');
  bundle('SystemLibrary/Audio/Plug-Ins/HAL/Mine.driver', 'com.maker.driver');
  bundle('SystemLibrary/Audio/Plug-Ins/HAL/Gone.driver', 'com.gone.driver');
  bundle('SystemLibrary/Audio/Plug-Ins/HAL/Apple.driver', 'com.apple.audio.x');
  fs.symlinkSync(H('Applications'), H('Library/Audio/Plug-Ins/VST3/Link.vst3'));
  const r = await scan();
  assert.deepEqual(kinds(r), { Reverb: 'other', Flash: 'dead', Peek: 'dead', Mine: 'other', Gone: 'orphan' });
  assert.equal(kinds(await scan({ macOS: 14 })).Peek, 'other', 'still loaded before macOS 15');
  assert.equal(kinds(await scan({ here: null })).Gone, 'other', 'apps unreadable: nothing is called an orphan');
  const shared = r.items.filter((i) => i.files[0].shared).map((i) => i.label).sort();
  assert.deepEqual(shared, ['Gone', 'Mine']);
  assert.match(r.items.find((i) => i.label === 'Gone').where, /Mac password/);
});

test('only editor extensions the editor itself dropped are old', async () => {
  const E = '.vscode/extensions';
  for (const n of ['pub.tool-1.0.0', 'pub.tool-2.0.0', 'pub.gone-3.1.0-darwin-arm64', 'pub.new-1.0.0', 'notes']) mk(`${E}/${n}/package.json`, '{}');
  const setBorn = (n) => age(`${E}/${n}`, 30);
  ['pub.tool-1.0.0', 'pub.tool-2.0.0', 'pub.gone-3.1.0-darwin-arm64', 'notes'].forEach(setBorn);
  const old = async () => (await scan()).items.filter((i) => i.kind === 'old').map((i) => path.basename(i.id)).sort();
  assert.deepEqual(await old(), [], 'no list, no answer');
  mk(`${E}/extensions.json`, '{broken');
  assert.deepEqual(await old(), []);
  mk(`${E}/extensions.json`, JSON.stringify([{ identifier: { id: 'Pub.Tool' }, version: '2.0.0', relativeLocation: 'pub.tool-2.0.0' }]));
  assert.deepEqual(await old(), ['pub.gone-3.1.0-darwin-arm64', 'pub.tool-1.0.0'], 'the one in use and the one just installed stay');
  const item = (await scan()).items.find((i) => i.id.endsWith('tool-1.0.0'));
  assert.match(item.note, /uses version 2\.0\.0/);
  assert.ok(item.files[0].processNames.includes('Code'), 'the editor has to be closed first');
});

test('ignored add-ons are left out', async () => {
  fs.mkdirSync(H('ud'));
  ignore.init(H('ud'));
  ignore.add([H('Library/Internet Plug-Ins')]);
  assert.ok(!('Flash' in kinds(await scan())));
  ignore.list().forEach((e) => ignore.remove(e.id));
});

test('only a real add-on in a known folder may go through Finder', () => {
  const ok = path.join(SYS, 'Audio/Plug-Ins/HAL/Gone.driver');
  assert.equal(plugins.isShared(ok, SYS), true);
  mk('SystemLibrary/LaunchDaemons/x.plist');
  mk('SystemLibrary/Audio/Plug-Ins/HAL/a/b/Deep.driver/x');
  fs.symlinkSync(H('Applications/Old.app'), path.join(SYS, 'Audio/Plug-Ins/HAL/L.driver'));
  fs.symlinkSync(H('Library/Audio'), path.join(SYS, 'Audio/Plug-Ins/HAL/dir'));
  for (const p of ['LaunchDaemons/x.plist', 'Audio/Plug-Ins/HAL', 'Audio/Plug-Ins/HAL/a/b/Deep.driver', 'Audio/Plug-Ins/HAL/L.driver', 'Audio/Plug-Ins/HAL/dir/Plug-Ins', 'Audio/Plug-Ins/HAL/../../../LaunchDaemons', 'Audio/Plug-Ins/HAL/none.driver']) {
    assert.equal(plugins.isShared(`${SYS}/${p}`, SYS), false, p);
  }
  assert.equal(plugins.isShared(H('Applications/Old.app')), false);
});

test('removing goes through every check, and a cancelled password moves nothing', async () => {
  const p = path.join(SYS, 'Audio/Plug-Ins/HAL/Gone.driver');
  const calls = [];
  const go = (osascript) => cleaner.clean([{ id: p, path: p, sizeBytes: 1 }], {
    offered: new Map([[p, []]]), allowPaths: [p], trash: (x) => plugins.trashShared(x, { root: SYS, osascript })
  }).then((r) => r.results[0]);
  const spy = (result, act = () => {}) => async (_c, args) => { calls.push(args.at(-1)); act(); return result; };
  // The real /Library is locked unless the exact item was let through.
  const real = '/Library/Audio/Plug-Ins/HAL/lcino-none.driver';
  const locked = await cleaner.clean([{ id: real, path: real, sizeBytes: 1 }], { offered: new Map([[real, []]]), trash: async (x) => { calls.push(x); } });
  assert.equal(locked.results[0].ok, false);
  assert.equal(calls.length, 0);
  assert.match((await go(spy({ ok: false, err: 'execution error: User canceled. (-128)' }))).reason, /cancelled/);
  assert.match((await go(spy({ ok: false, err: 'Not authorized (-1743)' }))).reason, /Automation/);
  assert.equal((await go(spy({ ok: true, err: '' }))).ok, false, 'still there: not reported as moved');
  assert.equal((await go(spy({ ok: true, err: '' }, () => fs.rmSync(p, { recursive: true })))).ok, true);
  assert.deepEqual([...new Set(calls)], [p]);
});
