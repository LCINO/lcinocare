'use strict';

// DMG Mover: what it takes, what it leaves alone, and that nothing gets lost.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create, nameOf, message } = require('../src/main/dmgmover');

const HOUR = 3600000;

function setup(o = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dmgtest-')));
  const home = path.join(root, 'home'), volumesDir = path.join(root, 'Volumes'), dataDir = path.join(root, 'data');
  const dest = path.join(volumesDir, 'HDD', 'Backup', 'DMG');
  for (const d of [home, dest, dataDir]) fs.mkdirSync(d, { recursive: true });
  const drive = { on: true };
  const m = create({ dataDir, home, volumesDir, deviceOf: async (p) => { fs.statSync(p); return p.startsWith(volumesDir) && drive.on ? 2 : 1; }, now: () => Date.now() + 48 * HOUR, ...o });
  const put = (rel, text = rel) => { const f = path.join(home, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
  return { root, home, dest, drive, m, put, there: () => fs.readdirSync(dest, { recursive: true }).filter((f) => f.endsWith('.dmg')).sort() };
}

test('the project comes from the file name', () => {
  const want = { 'LcinoCare-1.4.0-arm64.dmg': 'LcinoCare', 'Lcino-Outreach-arm64.dmg': 'Lcino Outreach', 'Lcino Editor_2.0.1_x64.dmg': 'Lcino Editor', 'My App v3.2 (1).dmg': 'My App', 'VidMah-universal.dmg': 'VidMah', 'app-arm64.dmg': '', '1.2.3.dmg': '', 'লেখক-1.0.0.dmg': 'লেখক' };
  for (const [f, name] of Object.entries(want)) assert.equal(nameOf(f), name, f);
});

test('built DMGs move into the folder of their project', async () => {
  const t = setup();
  fs.mkdirSync(path.join(t.dest, 'LcinoCare'));
  const a = t.put('Code/Lcino Care/dist/Lcino-Care-1.5.0-arm64.dmg');
  const b = t.put('Code/Notes/release/app.dmg');
  t.put('Code/Notes/package.json', '{}');
  assert.equal((await t.m.move()).moved.length, 0, 'off by default');
  assert.equal((await t.m.setDest(t.dest)).ok, true);
  assert.equal((await t.m.move()).moved.length, 0, 'still off');
  assert.equal(t.m.set({ on: true }).ok, true);
  const r = await t.m.move();
  assert.deepEqual(r.failed, []);
  assert.deepEqual(t.there(), ['LcinoCare/Lcino-Care-1.5.0-arm64.dmg', 'Notes/app.dmg']);
  assert.equal(fs.existsSync(a) || fs.existsSync(b), false);
  assert.equal((await t.m.status()).log.length, 2);
  assert.match(message(r).title, /2 DMGs moved/);
});

test('downloads, new files, open files, Git files and hidden places stay', async () => {
  const t = setup();
  const web = t.put('Downloads/Chrome.dmg');
  execFileSync('/usr/bin/xattr', ['-w', 'com.apple.quarantine', '0081;0;Chrome;', web]);
  t.put('Library/x.dmg'); t.put('.cache/x.dmg'); t.put('p/node_modules/x/x.dmg');
  const kept = t.put('repo/assets/kept.dmg');
  execFileSync('/usr/bin/git', ['init', '-q', path.join(t.home, 'repo')]);
  execFileSync('/usr/bin/git', ['-C', path.join(t.home, 'repo'), 'add', '-f', kept]);
  t.put('repo/dist/built.dmg');
  const busy = t.put('busy.dmg');
  const fd = fs.openSync(busy, 'r');
  await t.m.setDest(t.dest); t.m.set({ on: true });
  await t.m.move();
  assert.deepEqual(t.there(), ['built/built.dmg']);
  assert.equal((await t.m.status()).found.find((i) => i.path === busy).why, 'open');
  fs.closeSync(fd);
  for (const f of [web, kept, busy]) assert.ok(fs.existsSync(f), f);
});

test('a DMG waits for its time, but can go by hand', async () => {
  const t = setup({ now: () => Date.now() + 2 * HOUR });
  const f = t.put('dist/Tool-1.0.0.dmg');
  await t.m.setDest(t.dest); t.m.set({ on: true });
  assert.equal((await t.m.move()).moved.length, 0);
  t.m.set({ on: false });
  assert.equal((await t.m.move(['/etc/hosts', f])).moved.length, 1);
  const s = setup({ now: Date.now });
  const g = s.put('dist/Tool-1.0.0.dmg');
  await s.m.setDest(s.dest);
  assert.equal((await s.m.move([g])).moved.length, 0, 'just written');
});

test('an unplugged drive moves nothing and makes no folder', async () => {
  const t = setup();
  const f = t.put('dist/Tool-1.0.0.dmg');
  await t.m.setDest(t.dest); t.m.set({ on: true });
  t.drive.on = false;
  const r = await t.m.move();
  assert.equal(r.away, true);
  assert.deepEqual(t.there(), []);
  assert.ok(fs.existsSync(f));
  assert.equal((await t.m.setDest(t.home)).ok, false, 'not inside this Mac');
});

test('same name: an equal copy is reused, another build gets the date', async () => {
  const t = setup();
  await t.m.setDest(t.dest); t.m.set({ on: true });
  for (const text of ['one', 'one', 'two', 'two', 'three']) { t.put('dist/Lcino-Outreach-arm64.dmg', text); assert.deepEqual((await t.m.move()).failed, []); }
  const all = t.there();
  assert.equal(all.length, 3);
  assert.deepEqual(all.map((f) => fs.readFileSync(path.join(t.dest, f), 'utf8')).sort(), ['one', 'three', 'two']);
  assert.match(all.join(), /arm64 \d{4}-\d\d-\d\d\.dmg/);
});

test('a bad copy or a changed file keeps the original and leaves no scraps', async () => {
  for (const copy of [async (a, b) => fs.writeFileSync(b, 'broken'), async () => { throw new Error('No space'); }, async (a, b) => { fs.copyFileSync(a, b); fs.writeFileSync(a, 'rebuilt meanwhile'); }]) {
    const t = setup({ copy });
    const f = t.put('dist/Tool-1.0.0.dmg');
    await t.m.setDest(t.dest); t.m.set({ on: true });
    const r = await t.m.move();
    assert.equal(r.moved.length, 0);
    assert.equal(r.failed.length, 1);
    assert.ok(fs.existsSync(f));
    assert.deepEqual(fs.readdirSync(path.join(t.dest, 'Tool')).filter((n) => n.startsWith('.')), []);
  }
});

test('a drive unplugged half way: the file stays, and the half copy goes later', async () => {
  let cut = true;
  const t = setup({ copy: async (from, to) => {
    if (!cut) return fs.copyFileSync(from, to);
    fs.writeFileSync(to, 'half');
    t.drive.on = false;
    throw new Error('Bad file descriptor');
  } });
  const a = t.put('Code/A/A-1.0.dmg', 'aaaa'), b = t.put('Code/B/B-1.0.dmg', 'bb');
  await t.m.setDest(t.dest);
  t.m.set({ on: true });
  const r = await t.m.move();
  assert.equal(r.moved.length, 0);
  assert.equal(r.failed.length, 1, 'the rest is not tried without the drive');
  assert.match(r.failed[0].reason, /unplugged.*still on your Mac/);
  assert.ok(fs.existsSync(a) && fs.existsSync(b));
  const half = () => fs.readdirSync(t.dest, { recursive: true }).filter((f) => f.endsWith('.partial'));
  assert.equal(half().length, 1);
  const other = path.join(t.dest, '.lcinocare-of-another-mac.partial');
  fs.writeFileSync(other, 'x');
  cut = false;
  t.drive.on = true;
  assert.equal((await t.m.move()).moved.length, 2);
  assert.deepEqual(half(), ['.lcinocare-of-another-mac.partial'], 'only its own half copy goes');
});
