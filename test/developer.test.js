'use strict';

// Developer Cleanup: finds caches, models and idle node_modules; leaves code,
// tokens, running projects and Docker data alone.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lcinocare-dev-')));
process.env.HOME = HOME; // set before requiring the modules
const dev = require('../src/main/developer');
const { isProtected } = require('../src/main/cleaner');

const H = (p) => path.join(HOME, p);
const QUIET = { text: '', cwds: [] };
function file(p, mb = 2) {
  fs.mkdirSync(path.dirname(H(p)), { recursive: true });
  fs.writeFileSync(H(p), Buffer.alloc(mb * 1048576, 1));
}
function age(dir, days) { // set every date in a project
  const t = new Date(Date.now() - days * 86400000);
  const walk = (p) => { if (fs.statSync(p).isDirectory()) fs.readdirSync(p).forEach((n) => walk(path.join(p, n))); fs.utimesSync(p, t, t); };
  walk(H(dir));
}
function project(p, days) {
  file(`${p}/package.json`, 0); file(`${p}/src/a.js`, 0); file(`${p}/node_modules/x/i.js`);
  age(p, days);
}
const offered = (r) => r.items.flatMap((i) => i.files.map((f) => path.relative(HOME, f.path))).sort();

test('caches and models are found; tokens and code are not', async () => {
  file('.npm/_cacache/c');
  file('.npm/_npx/aa/t');
  file('.npm/_npx/bb/t');
  file('.cache/huggingface/token', 1);
  file('.cache/huggingface/hub/models--openai--whisper-base/blobs/b');
  file('.cache/huggingface/hub/blobs/shared');
  file('Library/Developer/Xcode/DerivedData/App/x');
  file('Library/Developer/Xcode/iOS DeviceSupport/18.0/x');
  file('Library/Developer/Xcode/Archives/2026/App.xcarchive/x');
  file('Library/Containers/com.docker.docker/Data/vms/0/Docker.raw');
  const r = await dev.scan(HOME, { text: `node ${H('.npm/_npx/bb/')}node_modules/.bin/server`, cwds: [] });
  assert.deepEqual(offered(r), [
    '.cache/huggingface/hub/models--openai--whisper-base', '.npm/_cacache', '.npm/_npx/aa',
    'Library/Developer/Xcode/DerivedData', 'Library/Developer/Xcode/iOS DeviceSupport'
  ]);
  const by = (label) => r.items.find((i) => i.label === label);
  assert.equal(by('whisper-base').where, 'AI model by openai');
  assert.equal(by('whisper-base').kind, 'slow');
  assert.equal(by('npm Cache').kind, 'rebuild');
  assert.deepEqual(by('Xcode Derived Data').files[0].processNames, ['Xcode']);
  const docker = r.items.find((i) => i.app === 'Docker');
  assert.deepEqual([docker.kind, docker.files, docker.path], ['info', [], undefined]);
  for (const p of offered(r)) assert.equal(isProtected(H(p)), false, p);
});

test('node_modules is listed only for idle projects that nothing uses', async () => {
  for (const n of ['old', 'fresh', 'edited', 'server', 'agent', 'worker/apps/one']) project(`code/${n}`, n === 'fresh' ? 5 : 200);
  const now = new Date();
  fs.utimesSync(H('code/edited/src/a.js'), now, now); // only a file deep inside changed
  const act = { text: `<string>${H('code/agent')}/run.js</string>`, cwds: [H('code/server'), H('code/worker')] };
  const only = (r) => offered(r).filter((p) => p.startsWith('code/'));
  assert.deepEqual(only(await dev.scan(HOME, act)), ['code/old/node_modules']);
  assert.deepEqual(only(await dev.scan(HOME, QUIET)).length, 4);
});

test('a folder with a similar name does not count as in use', () => {
  const act = { text: `node ${H('code/app-two/')}x.js`, cwds: [H('code/app-three')] };
  assert.equal(dev.inUse(H('code/app'), act), false);
  assert.equal(dev.inUse(H('code/app-two'), act), true);
  assert.equal(dev.inUse(H('code/app-three'), act), true);
});

test('running programs and their folders can be read on this Mac', async () => {
  const act = await dev.readActivity(HOME);
  assert.ok(act.text.length > 100);
  assert.ok(act.cwds.includes(process.cwd()), 'this test has its own working folder');
});

test.after(() => fs.rmSync(HOME, { recursive: true, force: true }));
