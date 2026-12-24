'use strict';

// Browser, Spotify and Adobe cache rules: what they find, what they must leave
// alone, and when an app counts as running. Everything is in a fake home.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FAKE_HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lcinocare-caches-')));
process.env.HOME = FAKE_HOME; // set before requiring the modules

const scanner = require('../src/main/scanner');
const { RULES } = require('../src/main/rules');
const { isProtected, findRunningApps } = require('../src/main/cleaner');

const H = (rel) => path.join(FAKE_HOME, rel);
const mk = (rel) => { fs.mkdirSync(path.dirname(H(rel)), { recursive: true }); fs.writeFileSync(H(rel), Buffer.alloc(20000, 1)); };
const SAFARI = 'Library/Containers/com.apple.Safari/Data/Library';

const CACHES = {
  [`${SAFARI}/Caches/com.apple.Safari`]: 'safe',
  [`${SAFARI}/Caches/WebKit`]: 'safe',
  'Library/Caches/Firefox': 'safe',
  'Library/Caches/Microsoft Edge': 'safe',
  'Library/Caches/com.spotify.client/Data': 'safe',
  'Library/Application Support/Spotify/PersistentCache': 'review',
  'Library/Application Support/Adobe/Common/Media Cache Files': 'review',
  'Library/Application Support/Adobe/Common/Media Cache': 'review',
  'Library/Caches/Adobe/After Effects/25.0/Disk Cache - Old Mac.noindex': 'review',
  'Library/Caches/Adobe/After Effects/26.0/Disk Cache - Anamul’s Mac.noindex': 'review'
};
const KEEP = [
  `${SAFARI}/Preferences/com.apple.Safari.plist`,
  'Library/Application Support/Firefox/Profiles/a.default/logins.json',
  'Library/Application Support/Microsoft Edge/Default/Login Data',
  'Library/Application Support/Spotify/prefs',
  'Library/Application Support/Adobe/Common/LUTs/mine.cube',
  'Library/Caches/Adobe/After Effects/26.0/Typesupport/fonts.lst'
];

test('each cache is found with the right verdict, can be cleaned, and nothing else is offered', async () => {
  for (const c of Object.keys(CACHES)) mk(`${c}/x.bin`);
  KEEP.forEach(mk);
  fs.mkdirSync(H('Library/Application Support/Adobe/Common/Peak Files'), { recursive: true }); // empty: not worth listing
  const items = (await scanner.scan()).groups.flatMap((g) => g.items);
  assert.deepEqual(Object.fromEntries(items.map((i) => [path.relative(FAKE_HOME, i.path), i.safety]).sort()),
    Object.fromEntries(Object.entries(CACHES).sort()));
  for (const i of items) assert.equal(isProtected(i.path), false, i.path);
  for (const k of KEEP) assert.ok(!items.some((i) => H(k).startsWith(i.path + path.sep)), k);
});

test('no rule offers a place the cleaner would refuse', () => {
  for (const r of RULES) for (const p of r.paths) assert.equal(isProtected(p.replace(/\*/g, 'x')), false, p);
});

test('only the insides of Safari\'s cache folder are unlocked in Containers', () => {
  for (const p of [`${SAFARI}/Caches`, `${SAFARI}/Preferences`, SAFARI, 'Library/Containers/com.apple.Safari',
    `${SAFARI}/Caches/../Preferences`, 'Library/Containers/com.apple.mail/Data/Library/Caches/x', 'Library/Safari/History.db']) {
    assert.equal(isProtected(H(p)), true, p);
  }
  fs.symlinkSync(H(`${SAFARI}/Preferences`), H(`${SAFARI}/Caches/link`));
  assert.equal(isProtected(H(`${SAFARI}/Caches/link`)), true);
});

test('running apps: yearly names match, names are readable, and leftover extensions do not count', async () => {
  const list = [
    '900001 /Applications/Adobe After Effects 2026/Adobe After Effects 2026.app/Contents/MacOS/After Effects',
    '900002 /System/Applications/Safari.app/Contents/Extensions/SafariLinkExtension.appex/Contents/MacOS/SafariLinkExtension',
    '900003 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '900004 /Applications/Utilities/Adobe Creative Cloud/ACC/Creative Cloud.app/Contents/MacOS/Creative Cloud'
  ].join('\n');
  const r = await findRunningApps(['Adobe Premiere*', 'Adobe After Effects*', 'Safari', 'Google Chrome'], ['/bin/echo', list]);
  assert.deepEqual(r.map((x) => [x.name, x.display, x.pids]), [
    ['Adobe After Effects*', 'Adobe After Effects 2026', [900001]],
    ['Google Chrome', 'Google Chrome', [900003]]
  ]);
});

test.after(() => fs.rmSync(FAKE_HOME, { recursive: true, force: true }));
