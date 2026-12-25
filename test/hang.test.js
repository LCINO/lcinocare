'use strict';

// App Hang Alert: when it speaks, when it stays quiet, and what it may close.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create, parse, message, QUIET } = require('../src/main/hang');
const native = require('../src/main/native');

const AE = { pid: 900, id: 'com.adobe.AE', name: 'After Effects', path: '/Applications/AE.app' };

function setup() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hangtest-'));
  const t = { time: 1e12, stuck: [], alerts: [], signals: [], alive: new Set([900, 901]), stubborn: false };
  t.m = create({
    dataDir, now: () => t.time, probe: async () => t.stuck, onAlert: (a) => t.alerts.push(a.name), sleep: async () => {},
    kill: (pid, sig) => {
      if (!t.alive.has(pid)) throw new Error('ESRCH');
      if (!sig) return;
      t.signals.push([pid, sig]);
      if (sig === 'SIGKILL' || !t.stubborn) { t.alive.delete(pid); t.stuck = t.stuck.filter((a) => a.pid !== pid); }
    }
  });
  t.pass = async (seconds) => { for (let i = 0; i < seconds; i += 10) { t.time += 10000; await t.m.look(); } };
  return t;
}

test('the answer of the helper', () => {
  assert.equal(parse(''), null, 'no answer is not the same as no stuck app');
  assert.deepEqual(parse('ok\n'), []);
  const out = 'ok\n900\tcom.adobe.AE\tAfter Effects\t/Applications/AE.app\n50\tcom.apple.dock\tDock\t/System/Library/CoreServices/Dock.app\n60\tcom.apple.finder\tFinder\t/System/Library/CoreServices/Finder.app\n70\t\tTool\t\nbroken\n';
  assert.deepEqual(parse(out).map((a) => [a.pid, a.id]), [[900, 'com.adobe.AE'], [60, 'com.apple.finder'], [70, 'Tool']]);
});

test('the helper runs on this Mac', async () => assert.ok(parse(await native('hang'))));

test('one alert for one hang, none for a short pause', async () => {
  const t = setup();
  t.stuck = [AE];
  await t.pass(10);
  t.stuck = [];
  await t.pass(10);
  assert.deepEqual(t.alerts, []);
  assert.equal((await t.m.status()).log.length, 0);
  t.stuck = [AE];
  await t.pass(60);
  assert.deepEqual(t.alerts, ['After Effects']);
  t.stuck = [];
  await t.pass(10);
  const s = await t.m.status();
  assert.deepEqual([s.stuck.length, s.log[0].name, s.log[0].end, s.log[0].ms], [0, 'After Effects', 'recovered', 60000]);
});

test('an app that hangs again and again is announced once in a while', async () => {
  const t = setup();
  for (let i = 0; i < 3; i++) { t.stuck = [AE]; await t.pass(30); t.stuck = []; await t.pass(10); }
  assert.equal(t.alerts.length, 1);
  assert.equal((await t.m.status()).log.length, 3);
  t.time += QUIET;
  t.stuck = [AE];
  await t.pass(30);
  assert.equal(t.alerts.length, 2);
});

test('no alerts when it is off or the app is muted', async () => {
  const t = setup();
  assert.equal((await t.m.status()).on, true, 'on from the start');
  t.stuck = [AE];
  await t.pass(10);
  assert.equal((await t.m.mute(AE.id, true)).ok, true);
  assert.equal((await t.m.mute('com.unknown', true)).ok, false);
  await t.pass(60);
  assert.deepEqual(t.alerts, []);
  assert.equal((await t.m.status()).stuck[0].muted, true);
  await t.m.mute(AE.id, false);
  await t.m.setOn(false);
  await t.pass(60);
  assert.deepEqual(t.alerts, []);
  await t.m.setOn(true);
  await t.pass(10);
  assert.equal(t.alerts.length, 1);
});

test('time asleep is not time stuck', async () => {
  const t = setup();
  t.stuck = [AE];
  await t.pass(10);
  t.time += 8 * 3600000;
  await t.m.look();
  assert.deepEqual(t.alerts, []);
});

test('Force Quit asks first, then forces, and only an app that is stuck', async () => {
  const t = setup();
  t.stuck = [AE];
  await t.pass(20);
  assert.equal((await t.m.forceQuit(901)).ok, false, 'another program is never touched');
  t.stubborn = true;
  assert.deepEqual(await t.m.forceQuit(900), { ok: true });
  assert.deepEqual(t.signals, [[900, 'SIGTERM'], [900, 'SIGKILL']]);
  assert.equal((await t.m.status()).log[0].end, 'forced');

  const u = setup();
  u.stuck = [AE];
  await u.pass(20);
  u.stuck = [];
  assert.deepEqual(await u.m.forceQuit(900), { ok: false, recovered: true });
  u.stuck = [{ ...AE, id: 'com.other', name: 'Other' }];
  assert.equal((await u.m.forceQuit(900)).ok, false, 'the number belongs to another app now');
  assert.deepEqual(u.signals, []);
});

test('the notification says what happened', () => assert.match(message(AE).title, /^After Effects is not responding$/));
