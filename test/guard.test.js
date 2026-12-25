'use strict';

// Startup Guard: what counts as new, who is behind an item, and the words.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const g = require('../src/main/guard');

const DAY = 86400000;
const item = (key, scope = 'user', kind = 'helper') => ({ key, scope, kind, name: key });
const found = (items, o = {}) => ({ items, unread: [], logins: false, ...o });
const keys = (l) => l.map((i) => i.key);
const fresh = () => ({ known: null, log: [], login: false });

test('the first look only learns, later additions are reported once', () => {
  const s = fresh();
  assert.deepEqual(g.compare(s, found([item('/a')]), 1000), []);
  assert.deepEqual(keys(g.compare(s, found([item('/a'), item('/b')]), 2000)), ['/b']);
  assert.deepEqual(g.compare(s, found([item('/a'), item('/b')]), 3000), []);
  assert.deepEqual(s.log.map((e) => e.key), ['/b']);
});

test('an updater rewriting its file stays quiet, coming back days later does not', () => {
  const s = fresh();
  g.compare(s, found([item('/a')]), 1000);
  g.compare(s, found([]), 2000);
  assert.deepEqual(g.compare(s, found([item('/a')]), 3000), []);
  g.compare(s, found([]), 3000 + 2 * DAY);
  assert.deepEqual(keys(g.compare(s, found([item('/a')]), 4000 + 2 * DAY)), ['/a']);
});

test('an unreadable folder does not make its items new again', () => {
  const s = fresh();
  g.compare(s, found([item('/x/a')]), 1000);
  g.compare(s, found([], { unread: ['/x'] }), 1000 + 3 * DAY);
  assert.deepEqual(g.compare(s, found([item('/x/a')]), 2000 + 3 * DAY), []);
});

test('something turned off that returns is reported as back', () => {
  const s = { ...fresh(), known: { '/a': 'off' } };
  assert.deepEqual(g.compare(s, found([item('/a', 'off')]), 9 * DAY), []); // resting in the off folder
  const [i] = g.compare(s, found([item('/a')]), 9 * DAY + 1);
  assert.equal(i.back, true);
  assert.match(g.message([i]).title, /turned itself on again/);
});

test('login items are learned silently when macOS first shows them', () => {
  const s = fresh();
  g.compare(s, found([item('/a')]), 1000);
  assert.deepEqual(g.compare(s, found([item('/a'), item('login:X', 'login', 'login')], { logins: true }), 2000), []);
  assert.deepEqual(keys(g.compare(s, found([item('/a'), item('login:X', 'login', 'login'), item('login:Y', 'login', 'login')], { logins: true }), 3000)), ['login:Y']);
});

test('the script behind a shell, the maker and the schedule are read right', (ctx) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcino sg-'));
  ctx.after(() => fs.rmSync(dir, { recursive: true }));
  fs.writeFileSync(path.join(dir, 'tool'), '');
  assert.equal(g.target({ ProgramArguments: ['/bin/sh', '-c', `${dir}/tool start now`] }).script, `${dir}/tool`);
  assert.deepEqual(g.target({ ProgramArguments: ['/A.app/Contents/MacOS/A', '/x'] }), { program: '/A.app/Contents/MacOS/A', script: '' });
  assert.deepEqual(g.target({}), { program: '', script: '' });
  assert.equal(g.signer('Authority=Developer ID Application: Google LLC (EQHXZ8M8AV)\nAuthority=Developer ID Certification Authority'), 'Google LLC');
  assert.equal(g.signer('Authority=macOS Software Signing'), 'Apple');
  assert.equal(g.signer('Signature=adhoc'), '');
  assert.equal(g.whenText({ KeepAlive: true }), 'Always running');
  assert.equal(g.whenText({ StartInterval: 3600 }), 'Runs every hour');
  assert.equal(g.whenText({ RunAtLoad: true, StartInterval: 60 }), 'Starts when you sign in and every minute');
});

test('a new file in a watched folder is found, and nothing is said when paused', async (ctx) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcino-sg-'));
  ctx.after(() => fs.rmSync(dir, { recursive: true }));
  const agents = path.join(dir, 'agents');
  fs.mkdirSync(agents);
  const add = (n) => fs.writeFileSync(path.join(agents, `${n}.plist`), `<?xml version="1.0"?><plist version="1.0"><dict><key>Label</key><string>${n}</string><key>ProgramArguments</key><array><string>/usr/bin/caffeinate</string></array></dict></plist>`);
  const look = () => g.check(dir, Date.now(), [[agents, 'user']]);
  add('one'); add('com.lcino.lcinocare-scan');
  assert.deepEqual(await look(), []);
  add('two');
  const [two] = await look();
  assert.deepEqual([two.name, two.by], ['two', 'Apple']);
  await g.setOn(dir, false);
  add('three');
  assert.deepEqual(await look(), []);
  fs.writeFileSync(path.join(dir, 'startup-guard.json'), '{');
  assert.deepEqual(await look(), []); // a damaged notebook starts over
});
