'use strict';

// App Updater: which feed version is offered, and what may be installed.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { latestFromAppcast, isNewer } = require('../src/main/updates');
const { install, edSignatureOk, kindOf } = require('../src/main/appupdate');

const NOW = Date.parse('2026-12-24T12:00:00Z');
const item = (short, build, extra = '', attrs = '') => `<item>${extra}
  <sparkle:version>${build}</sparkle:version><sparkle:shortVersionString>${short}</sparkle:shortVersionString>
  <enclosure url="https://example.com/a.zip?x=1&amp;y=2" length="10" ${attrs}/></item>`;
const feed = (...items) => `<rss><channel>${items.join('\n')}</channel></rss>`;
const pick = (xml, o = {}) => latestFromAppcast(xml, { now: NOW, osVersion: '27.3', build: '100', ...o });

test('the newest version wins, whatever its place in the feed, and its link is decoded', () => {
  const v = pick(feed(item('1.0', '100'), item('3.0', '300', '', 'sparkle:edSignature="abc="'), item('2.0', '200')));
  assert.equal(v.shortVersion, '3.0');
  assert.equal(v.url, 'https://example.com/a.zip?x=1&y=2');
  assert.equal(v.length, 10);
  assert.equal(v.edSignature, 'abc=');
});

test('betas, versions for a newer macOS and versions needing a newer build are skipped', () => {
  const v = pick(feed(
    item('5.0', '500', '<sparkle:channel>beta</sparkle:channel>'),
    item('4.0', '400', '<sparkle:minimumSystemVersion>28.0</sparkle:minimumSystemVersion>'),
    item('3.0', '300', '<sparkle:minimumUpdateVersion>101</sparkle:minimumUpdateVersion>'),
    item('2.0', '200')));
  assert.equal(v.shortVersion, '2.0');
});

test('a version dated in the future is reported as upcoming, not as an update', () => {
  const v = pick(feed(item('2.0', '200', '<pubDate>Wed, 23 Jun 2027 15:29:20 +0000</pubDate>'), item('1.0', '100')));
  assert.equal(isNewer(v, { version: '1.0', build: '100' }), false);
  assert.equal(v.upcoming.shortVersion, '2.0');
});

test('a small delta patch is never mistaken for the full app', () => {
  const v = pick(feed(item('2.0', '200', '<sparkle:deltas><enclosure url="https://example.com/p.delta" length="1"/></sparkle:deltas>')));
  assert.match(v.url, /a\.zip/);
});

test('Ed25519 signatures: right file passes; changed file or other key fails', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcino-ed-'));
  try {
    const f = path.join(dir, 'x'); fs.writeFileSync(f, 'the app');
    const pair = () => { const k = crypto.generateKeyPairSync('ed25519'); return { priv: k.privateKey, pub: k.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64') }; };
    const a = pair(), b = pair();
    const sig = crypto.sign(null, Buffer.from('the app'), a.priv).toString('base64');
    assert.equal(edSignatureOk(f, sig, a.pub), true);
    assert.equal(edSignatureOk(f, sig, b.pub), false);
    fs.writeFileSync(f, 'the apq');
    assert.equal(edSignatureOk(f, sig, a.pub), false);
    assert.equal(edSignatureOk(f, '', a.pub), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('only https zip and disk-image downloads are installed', async () => {
  assert.equal(kindOf('https://x.com/a.DMG?t=1'), 'dmg');
  assert.equal(kindOf('https://x.com/a.pkg'), null);
  for (const url of ['http://x.com/a.zip', 'https://x.com/a.pkg', 'https://x.com/appcast.xml']) {
    await assert.rejects(install({ path: '/Applications/X.app', update: { url } }, { trash: () => {} }), { code: 'manual' });
  }
});

test('an app whose developer cannot be confirmed is left alone, and nothing is downloaded', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcino-un-'));
  const app = path.join(dir, 'Unsigned.app');
  fs.mkdirSync(path.join(app, 'Contents'), { recursive: true });
  fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'), '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>x.y</string></dict></plist>');
  try {
    let fetched = false;
    await assert.rejects(install({ path: app, update: { url: 'https://x.com/a.zip' } }, { trash: () => {}, fetchImpl: () => { fetched = true; } }), { code: 'manual' });
    assert.equal(fetched, false);
    assert.deepEqual(fs.readdirSync(dir), ['Unsigned.app']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
