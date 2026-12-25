'use strict';

// Free space and sizes must read the same as in System Settings and Finder.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const space = require('../src/main/space');
const health = require('../src/main/health');
const scanner = require('../src/main/scanner');

const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', f), 'utf8');

test('sizes count in steps of 1000, memory in steps of 1024', () => {
  assert.equal(space.size(61437009920), '61.4 GB');
  assert.equal(space.size(245107195904), '245.1 GB');
  assert.equal(space.size(5e6), '5 MB');
  assert.equal(space.size(2e12), '2.0 TB');
  assert.equal(space.memSize(16 * 1024 ** 3), '16.0 GB');
});

test('the pages, the menu bar and the main process write a size the same way', () => {
  const app = vm.runInNewContext(`${src('app.js').match(/function fmtBytes[\s\S]*?\n}\nconst fmtMem.*\n/)[0]}; [fmtBytes, fmtMem]`);
  const menu = vm.runInNewContext(`${src('menu.js').match(/const fmt = [\s\S]*?\n};/)[0]}; fmt`);
  for (const b of [58952044544, 61437009920, 416e3, 24.1e9, 7e6]) {
    assert.equal(app[0](b), space.size(b));
    assert.equal(menu(b), space.size(b));
  }
  assert.equal(app[1](16 * 1024 ** 3), '16.0 GB');
});

test('free space includes what macOS clears by itself, and every page asks the same place', async () => {
  const plain = Number(execFileSync('/bin/df', ['-k', '/System/Volumes/Data']).toString().trim().split('\n').pop().split(/\s+/)[3]) * 1024;
  const d = await space.disk();
  assert.ok(d.totalBytes > 0 && d.freeBytes >= plain - 1e9, `${d.freeBytes} against ${plain}`);
  assert.equal(d.usedBytes + d.freeBytes, d.totalBytes);
  assert.equal(health.disk, space.disk);
  assert.equal(scanner.diskUsage, space.disk);
});

test('without the helper it falls back to df', async () => {
  const d = await space.disk('/System/Volumes/Data', async () => '');
  assert.ok(d.totalBytes > 0 && d.freeBytes > 0);
  assert.equal((await space.disk('/no/such/place', async () => '')).totalBytes, 0);
});

test('Space Lens counts hidden folders too, and says what is a folder', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maptest-'));
  fs.mkdirSync(path.join(dir, '.cache'));
  fs.writeFileSync(path.join(dir, '.cache', 'model'), Buffer.alloc(3e6, 1));
  fs.writeFileSync(path.join(dir, 'film.mp4'), Buffer.alloc(1e6, 1));
  const seen = [];
  const map = await require('../src/main/scanner').overview(dir, (e) => e.entry && seen.push(e.entry.name));
  assert.deepEqual(map.map((e) => [e.name, e.isDir]), [['.cache', true], ['film.mp4', false]]);
  assert.ok(map[0].sizeBytes >= 3e6);
  assert.equal(seen.length, 2);
});
