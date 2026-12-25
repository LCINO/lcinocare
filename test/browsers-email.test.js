'use strict';

// Browser Care and Email Cleanup, in a throwaway home folder.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'browsers-test-')));
process.env.HOME = HOME; // set before requiring the modules
const browsers = require('../src/main/browsers');
const email = require('../src/main/email');
const cleaner = require('../src/main/cleaner');

const DAY = 864e5;
const MB = 1048576;
const H = (...p) => path.join(HOME, ...p);
const mk = (rel, data = 'x') => { fs.mkdirSync(path.dirname(H(rel)), { recursive: true }); fs.writeFileSync(H(rel), typeof data === 'number' ? Buffer.alloc(data, 1) : typeof data === 'string' ? data : JSON.stringify(data)); return H(rel); };
const CHROME = 'Library/Application Support/Google/Chrome';
const SAFARI_LIST = `+    com.maker.clip.Extension(4.0)
	            Path = ${H('Applications/Clip.app')}/Contents/PlugIns/E.appex
	             SDK = com.apple.Safari.web-extension
	   Parent Bundle = ${H('Applications/Clip.app')}
	    Display Name = Clipper
	     Parent Name = Clip

     com.maker.block(null)
	            Path = /gone/B.appex
	    Display Name = Blocker
	     Parent Name = Block

 (2 plug-ins)
`;
const pluginkit = async (_c, args) => (args.includes('com.apple.Safari.web-extension') ? SAFARI_LIST : '');

test('browsers: caches can go, private data and extensions cannot', async () => {
  mk('Library/Caches/Google/Chrome/Default/Cache/a', 3 * MB);
  mk(`${CHROME}/Default/Code Cache/js/a`, 2 * MB);
  mk(`${CHROME}/Default/Service Worker/CacheStorage/a`, 2 * MB);
  mk(`${CHROME}/OptGuideOnDeviceModel/1/weights.bin`, 5 * MB);
  mk(`${CHROME}/Default/Login Data`, 2 * MB);
  mk(`${CHROME}/Default/History`, 2 * MB);
  mk(`${CHROME}/Default/IndexedDB/a`, 2 * MB);
  mk(`${CHROME}/Local State`, { profile: { info_cache: { Default: { name: 'Work' }, 'Profile 1': { name: 'Home' } } } });
  mk('Library/Caches/Firefox/Profiles/a/cache2/x', 10);
  const all = { explicit_host: ['<all_urls>'], scriptable_host: [] };
  const ext = (id, manifest) => mk(`${CHROME}/Default/Extensions/${id}/1_0/manifest.json`, { version: '1', ...manifest });
  ext('wide', { name: '__MSG_appName__', default_locale: 'en' });
  mk(`${CHROME}/Default/Extensions/wide/1_0/_locales/en/messages.json`, { AppName: { message: 'Ad Blocker' } });
  ext('named', { name: 'One Site' }); ext('off', { name: 'Sleeping' }); ext('theme', { name: 'Blue', theme: {} }); ext('old', { name: 'Old Style', content_scripts: [{ matches: ['*://*/*'] }] });
  mk(`${CHROME}/Default/Secure Preferences`, { extensions: { settings: {
    wide: { location: 1, path: 'wide/1_0', disable_reasons: [], active_permissions: all, first_install_time: '13400000000000000' },
    named: { location: 1, path: 'named/1_0', active_permissions: { explicit_host: ['https://a.com/*'] } },
    off: { location: 1, path: 'off/1_0', disable_reasons: [1], active_permissions: all },
    old: { location: 7, path: 'old/1_0', state: 1 },
    theme: { location: 1, path: 'theme/1_0' }, builtin: { location: 5, path: '/x', manifest: { name: 'PDF' } }, gone: { location: 1, path: 'gone/1_0' }
  } } });
  mk(`${CHROME}/Profile 1/Preferences`, 'not json');
  mk('Library/Application Support/Firefox/Profiles/a.default/extensions.json', { addons: [
    { id: 'f@x', type: 'extension', location: 'app-profile', active: true, version: '2', defaultLocale: { name: 'Fox Tool' }, userPermissions: { origins: ['https://*/*'] } },
    { id: 's@x', type: 'extension', location: 'app-system-defaults', active: true, defaultLocale: { name: 'Built in' } }
  ] });

  const r = await browsers.scan({ home: HOME, pluginkit });
  const by = Object.fromEntries(r.items.map((i) => [i.label, i]));
  assert.deepEqual(Object.fromEntries(r.items.map((i) => [i.label, i.kind])), {
    'Google Chrome cache': 'cache', 'Offline copies of websites': 'slow', 'Built-in AI model': 'slow',
    'Ad Blocker': 'wide', 'Old Style': 'wide', 'Fox Tool': 'wide', 'One Site': 'ext', Clipper: 'ext', Blocker: 'ext', Sleeping: 'off'
  });
  assert.equal(by['Google Chrome cache'].files.length, 2);
  assert.match(by['Ad Blocker'].where, /Work/, 'the profile is named when there are several');
  assert.match(by['Old Style'].note, /installed by a rule/);
  assert.equal(by.Clipper.reveal, H('Applications/Clip.app'));
  assert.equal(by.Clipper.note.includes('every website'), false, 'macOS does not say what a Safari extension can see');
  for (const i of r.items) if (!['cache', 'slow'].includes(i.kind)) assert.deepEqual(i.files, [], `${i.label} is only shown`);
  const paths = r.items.flatMap((i) => i.files.map((f) => f.path));
  assert.equal(paths.some((p) => /Login Data|History|IndexedDB|Extensions/.test(p)), false);
  assert.ok(r.items.flatMap((i) => i.files).every((f) => f.processNames.length), 'the browser has to quit first');
  assert.equal(r.totalBytes, r.items.filter((i) => i.files.length).reduce((s, i) => s + i.sizeBytes, 0));
  assert.equal(r.blocked, false);
});

test('one extension in several profiles is one line', async () => {
  const home = H('many');
  const all = { explicit_host: ['<all_urls>'] };
  const names = ['Default', 'Profile 1', 'Profile 2', 'Profile 3', 'Profile 4'];
  names.forEach((n, i) => {
    mk(`many/${CHROME}/${n}/Extensions/a/1_0/manifest.json`, { name: 'Blocker', version: '1' });
    mk(`many/${CHROME}/${n}/Extensions/a/1_0/data`, MB);
    mk(`many/${CHROME}/${n}/Secure Preferences`, { extensions: { settings: { a: { location: 1, path: 'a/1_0', active_permissions: all, disable_reasons: i === 4 ? [1] : [] } } } });
  });
  const r = await browsers.scan({ home, pluginkit: async () => '' });
  assert.deepEqual(r.items.map((i) => [i.kind, i.where]), [['wide', 'Version 1 · in 4 profiles: Default, Profile 1, Profile 2 and 1 more'], ['off', 'Version 1 · Profile 4']]);
  assert.ok(r.items[0].sizeBytes >= 4 * MB, 'every copy counts');
});

test('only patterns for every website count as every website', () => {
  for (const p of ['<all_urls>', '*://*/*', 'http://*/*', 'https://*/*', 'https://*/']) assert.equal(browsers.everySite([p]), true, p);
  for (const p of ['https://*.google.com/*', 'chrome://favicon/*', 'file:///*', 'tabs', 'https://a.com/*']) assert.equal(browsers.everySite([p]), false, p);
});

const COPIES = 'Library/Containers/com.apple.mail/Data/Library/Mail Downloads';

test('email: opened copies are listed, edited ones apart, emails only measured', async () => {
  const later = new Date(Date.now() + 3600e3);
  mk(`${COPIES}/A/report.pdf`, 3 * MB);
  mk(`${COPIES}/B/deck.key`, 2 * MB);
  mk(`${COPIES}/C/note.txt`); mk(`${COPIES}/D/note2.txt`);
  mk(`${COPIES}/E/budget.xlsx`, 1000);
  fs.utimesSync(H(`${COPIES}/E/budget.xlsx`), later, later);
  fs.mkdirSync(H(`${COPIES}/Empty`));
  const box = 'Library/Mail/V10/ACC';
  mk(`${box}/INBOX.mbox/U/Data/Attachments/1/2/a.pdf`, 4 * MB);
  mk(`${box}/INBOX.mbox/U/Data/Messages/1.emlx`, 2 * MB);
  mk(`${box}/Junk.mbox/U/Data/Attachments/9/2/b.pdf`, 2 * MB);
  mk(`${box}/Trashy plans.mbox/U/Data/Messages/2.emlx`, 2 * MB);

  assert.deepEqual((await email.scan({ home: HOME })).items.map((i) => i.kind), ['info'], 'opened today: may still be in use');

  const r = await email.scan({ home: HOME, now: Date.now() + 3 * DAY });
  const by = Object.fromEntries(r.items.map((i) => [i.label, i]));
  assert.deepEqual(Object.fromEntries(r.items.map((i) => [i.label, i.kind])), { 'report.pdf': 'copy', 'deck.key': 'copy', 'Small attachments': 'copy', 'budget.xlsx': 'changed', 'Emails in Mail': 'info' });
  assert.equal(by['Small attachments'].files.length, 2);
  assert.equal(by['report.pdf'].files[0].path, H(COPIES, 'A'), 'the folder goes with the file');
  assert.deepEqual(by['Emails in Mail'].files, []);
  assert.match(by['Emails in Mail'].where, /Attachments 6 MB · deleted and junk email 2 MB/);
  assert.equal(r.items.some((i) => i.files.some((f) => f.path.includes('/Library/Mail/'))), false);
});

test('the cleaner takes only what is inside Mail\'s folder of copies', async () => {
  const locked = [COPIES, `${COPIES}/../Mail`, 'Library/Containers/com.apple.mail/Data/Library', 'Library/Containers/com.apple.mail', 'Library/Mail/V10/ACC/INBOX.mbox', 'Library/Mail', `${COPIES} 2/x`];
  for (const p of locked) assert.equal(cleaner.isProtected(H(p)), true, p);
  fs.symlinkSync(H('Library/Mail'), H(`${COPIES}/link`));
  assert.equal(cleaner.isProtected(H(`${COPIES}/link`)), true, 'a link out of it');
  assert.equal(cleaner.isProtected(H(`${COPIES}/B`)), false);

  const moved = [];
  const p = H(COPIES, 'A');
  const r = await cleaner.clean([{ id: 'a', path: p, sizeBytes: 1 }, { id: 'm', path: H('Library/Mail/V10/ACC'), sizeBytes: 1 }], { offered: new Map([[p, []], [H('Library/Mail/V10/ACC'), []]]), trash: async (x) => moved.push(x) });
  assert.deepEqual(r.results.map((x) => x.ok), [true, false]);
  assert.deepEqual(moved, [p]);
});
