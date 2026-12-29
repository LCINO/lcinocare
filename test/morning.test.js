'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const morning = require('../src/main/morning');

const scan = (over = {}) => ({ safeBytes: 3.2e9, largeFiles: [{ path: '/u/Downloads/App.DMG', sizeBytes: 2e8 }, { path: '/u/Movies/clip.mov', sizeBytes: 9e9 }, { path: '/u/Downloads/tool.pkg', sizeBytes: 1e8 }], trash: { sizeBytes: 2e9 }, disk: { freeBytes: 2e10 }, ...over });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'morning-'));

test('only installer files are counted as installers', () => {
  const s = morning.summarize(scan());
  assert.deepEqual(s.installers, ['/u/Downloads/App.DMG', '/u/Downloads/tool.pkg']);
  assert.equal(s.installerBytes, 3e8);
  assert.match(morning.message(s).body, /^3\.2 GB of junk · 2 installer files \(300 MB\) · 2\.0 GB in the Trash\. Click/);
});

test('a quiet day sends nothing, a thing to look at does', () => {
  const quiet = scan({ safeBytes: 1e8, largeFiles: [], trash: { sizeBytes: 0 } });
  assert.equal(morning.worthTelling(morning.summarize(quiet)), false);
  assert.equal(morning.worthTelling(morning.summarize(quiet, [{ id: 'backup' }])), true);
});

test('checkup rows are split, junk left out', () => {
  const rows = [{ id: 'junk', status: 'look' }, { id: 'space', status: 'act' }, { id: 'sip', status: 'good' }, { id: 'x', status: 'unknown' }];
  const r = morning.fromCheckup({ sections: [{ items: rows }] });
  assert.deepEqual([r.attention.map((i) => i.id), r.fine.map((i) => i.id)], [['space'], ['sip']]);
});

test('the change is measured against an earlier day, and a sent note waits for that day only', () => {
  const dir = tmp();
  try {
    const day1 = new Date(2026, 11, 28, 9).getTime(), day2 = day1 + 86400000;
    assert.equal(morning.since(dir, 1e9, day1), null);
    assert.equal(morning.since(dir, 3e9, day2).bytes, 2e9);
    assert.equal(morning.since(dir, 4e9, day2).bytes, 3e9);
    morning.setWaiting(dir, true, day1);
    assert.equal(morning.isWaiting(dir, day1), true);
    assert.equal(morning.isWaiting(dir, day2), false);
    morning.setWaiting(dir, false, day1);
    assert.equal(morning.isWaiting(dir, day1), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
