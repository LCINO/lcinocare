'use strict';

// Cloud page: which folders count as cloud folders, and what they weigh here.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lcinocare-cloud-')));
process.env.HOME = HOME; // set before requiring the modules
const cloud = require('../src/main/cloud');
const scanner = require('../src/main/scanner');

const H = (p) => path.join(HOME, p);
const dir = (p) => fs.mkdirSync(H(p), { recursive: true });
const CS = 'Library/CloudStorage';

test('a Mac with no cloud apps lists nothing', () => {
  dir('Documents'); dir('Boxes'); dir('Dropbox backup');
  fs.writeFileSync(H('OneDrive'), 'a file, not a folder');
  assert.deepEqual(cloud.list(HOME), []);
  fs.rmSync(H('OneDrive'));
});

test('every service is found with its account, once each', () => {
  ['Library/Mobile Documents/com~apple~CloudDocs', `${CS}/GoogleDrive-me@mail.com`, `${CS}/GoogleDrive-work@mail.com`,
    `${CS}/OneDrive-Personal`, `${CS}/Dropbox`, `${CS}/Box-Box`, `${CS}/SomethingElse`, 'OneDrive - Acme', 'elsewhere/Dropbox (Team)', '.dropbox'].forEach(dir);
  fs.symlinkSync(H(`${CS}/Dropbox`), H('Dropbox'));
  fs.writeFileSync(H('.dropbox/info.json'), JSON.stringify({ personal: { path: H('Dropbox') }, business: { path: H('elsewhere/Dropbox (Team)') } }));
  assert.deepEqual(cloud.list(HOME).map((c) => [c.name, c.account, path.relative(HOME, c.path)]), [
    ['iCloud Drive', null, 'Library/Mobile Documents/com~apple~CloudDocs'],
    ['Google Drive', 'me@mail.com', `${CS}/GoogleDrive-me@mail.com`],
    ['Google Drive', 'work@mail.com', `${CS}/GoogleDrive-work@mail.com`],
    ['OneDrive', 'Personal', `${CS}/OneDrive-Personal`],
    ['OneDrive', 'Acme', 'OneDrive - Acme'],
    ['Dropbox', 'Team', 'elsewhere/Dropbox (Team)'],
    ['Dropbox', null, `${CS}/Dropbox`],
    ['Box', null, `${CS}/Box-Box`]
  ]);
  assert.equal(scanner.listLocations().filter((l) => l.cloud).length, 8);
});

test('the map opens inside a lone "My Drive", but not when there is more to show', () => {
  const g = `${CS}/GoogleDrive-me@mail.com`;
  dir(`${g}/My Drive/Photos`); dir(`${g}/My Drive/Work`); dir(`${g}/.shortcut-targets-by-id`);
  assert.equal(cloud.mapRoot(H(g)), H(`${g}/My Drive`));
  dir(`${g}/Shared drives`);
  assert.equal(cloud.mapRoot(H(g)), H(g));
});

test('an online-only file counts as the space it takes here, not its full size', async () => {
  const d = `${CS}/OneDrive-Personal`;
  const fd = fs.openSync(H(`${d}/online.mov`), 'w');
  fs.ftruncateSync(fd, 500 * 1024 * 1024); fs.closeSync(fd); // full size, no blocks
  fs.writeFileSync(H(`${d}/local.bin`), Buffer.alloc(2 * 1024 * 1024, 1));
  const sizes = Object.fromEntries((await scanner.overview(H(d))).map((e) => [e.name, e.sizeBytes]));
  assert.ok(sizes['online.mov'] < 1024 * 1024, `got ${sizes['online.mov']}`);
  assert.ok(sizes['local.bin'] >= 2 * 1024 * 1024);
});

test('map bubbles never overlap or leave the map, whatever the sizes', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');
  const pack = new Function(`${src.match(/function packBubbles[\s\S]*?\n}\n/)[0]}; return packBubbles;`)();
  const sets = [[1], [60, 25, 9], [1, 1], [1, 1, 1, 1], Array(18).fill(1), Array.from({ length: 18 }, (_, i) => 2 ** (18 - i)),
    Array.from({ length: 18 }, (_, i) => 100 / (i + 1))];
  for (const sizes of sets) {
    const b = pack(sizes.map((sizeBytes) => ({ sizeBytes })), 620);
    assert.equal(b.length, sizes.length);
    b.forEach((p, i) => {
      assert.ok(p.x - p.r >= 0 && p.x + p.r <= 620 && p.y - p.r >= 0 && p.y + p.r <= 620, `inside: ${sizes}`);
      b.slice(i + 1).forEach((q) => assert.ok(Math.hypot(p.x - q.x, p.y - q.y) >= p.r + q.r, `apart: ${sizes}`));
    });
  }
});

test.after(() => fs.rmSync(HOME, { recursive: true, force: true }));
