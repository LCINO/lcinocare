'use strict';

// SSD Health: reading the drive's log, the daily amounts and the verdicts.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const s = require('../src/main/ssd');
const { evaluate } = require('../src/main/checkup');
const { parseProcesses } = require('../src/main/battery');

const GB = 1073741824;
const raw = (over = {}) => JSON.stringify({ ok: true, warning: 0, kelvin: 313, spare: 100, spareLimit: 99, usedPct: 2, unitsRead: 100, unitsWritten: 50, powerCycles: 1, powerOnHours: 1074, unsafeShutdowns: 5, mediaErrors: 0, ...over });

test('the log is read in bytes and degrees', () => {
  assert.deepEqual(s.parseLog(raw()), { usedPct: 2, written: 25600000, read: 51200000, hours: 1074, spare: 100, errors: 0, tempC: 40, failing: false });
  assert.equal(s.parseLog(raw({ warning: 2 })).failing, false); // only warm
  for (const warning of [1, 4, 8]) assert.equal(s.parseLog(raw({ warning })).failing, true);
  assert.equal(s.parseLog(raw({ kelvin: 0 })).tempC, null);
});

test('no answer is never a healthy drive', () => {
  for (const out of ['', 'junk', '{"ok":false}', raw({ unitsWritten: 0 })]) assert.equal(s.parseLog(out), null);
});

test('daily amounts: gaps are shared out, a new drive starts over', () => {
  const h = (day, written) => ({ day, written });
  assert.deepEqual(s.perDay([h('2026-12-01', 100)]), []);
  assert.deepEqual(s.perDay([h('2026-12-30', 100), h('2026-12-31', 150), h('2027-01-02', 250)]), [
    { day: '2026-12-31', bytes: 50 }, { day: '2027-01-01', bytes: 50 }, { day: '2027-01-02', bytes: 50 }]);
  assert.deepEqual(s.perDay([h('2026-12-01', 900), h('2026-12-02', 10), h('2026-12-03', 30)]), [{ day: '2026-12-03', bytes: 20 }]);
  assert.equal(s.perDay([h('2026-01-01', 0), h('2026-12-31', 100)]).length, 30);
});

test('years left are a low estimate, and only after a week', () => {
  const week = Array(7).fill({ bytes: 10 });
  // 3% counted as used for 3650 written: 3650/3*97 = 118017 left, 3650 a year
  assert.equal(s.yearsLeft({ usedPct: 2, written: 3650 }, week), 32);
  assert.equal(s.yearsLeft({ usedPct: 2, written: 3650 }, week.slice(1)), null);
  assert.equal(s.yearsLeft({ usedPct: 100, written: 3650 }, week), null);
  assert.equal(s.yearsLeft({ usedPct: 2, written: 3650 }, Array(7).fill({ bytes: 0 })), null);
});

test('each reading is judged at the right limit', () => {
  const base = { usedPct: 2, errors: 0, spare: 100, tempC: 40, failing: false };
  const roomy = { totalBytes: 500 * GB, freeBytes: 200 * GB };
  const status = (id, over, disk = roomy) => s.advise({ ...base, ...over }, disk).find((a) => a.id === id)?.status;
  assert.ok(s.advise(base, roomy).every((a) => a.status === 'good' && !a.fix));
  assert.equal(status('life', { usedPct: 79 }), 'good');
  assert.equal(status('life', { usedPct: 80 }), 'look');
  assert.equal(status('life', { usedPct: 104 }), 'act');
  assert.equal(status('life', { failing: true }), 'act');
  assert.equal(status('errors', { errors: 3 }), 'look');
  assert.equal(status('heat', { tempC: 70 }), 'look');
  assert.equal(status('heat', { tempC: null }), undefined);
  assert.equal(status('space', {}, { totalBytes: 228 * GB, freeBytes: 14 * GB }), 'look');
  assert.equal(status('space', {}, { totalBytes: 2000 * GB, freeBytes: 150 * GB }), 'good');
});

test('writes are added up per app, with macOS as one', () => {
  const procs = parseProcesses(`1 501 /Applications/A.app/Contents/MacOS/A
2 501 /Applications/A.app/Contents/Frameworks/A Helper.app/Contents/MacOS/A Helper
3 501 /usr/libexec/x
4 501 /System/Library/CoreServices/Finder.app/Contents/MacOS/Finder
5 501 /opt/tiny`);
  assert.deepEqual(s.writesByApp(`1 ${GB}\n2 ${GB}\n3 ${GB / 4}\n4 ${GB / 4}\n5 10\n9 ${GB}\n`, procs).map((a) => [a.name, a.bytes / GB, a.system]), [['A', 2, false], ['macOS', 0.5, true]]);
});

test('the Checkup Report uses the wear', () => {
  const drive = (over) => evaluate({ at: 0, mac: {}, smart: 'Verified', ...over }).sections[0].items.find((i) => i.id === 'drive');
  assert.match(drive({ ssd: { usedPct: 2, failing: false } }).detail, /98% of its life/);
  assert.equal(drive({ ssd: { usedPct: 85, failing: false } }).status, 'look');
  assert.equal(drive({ ssd: { usedPct: 85, failing: false } }).fix.view, 'ssd');
  assert.equal(drive({ ssd: { usedPct: 2, failing: true } }).status, 'act');
  assert.equal(drive({ smart: 'Failing', ssd: { usedPct: 90, failing: false } }).status, 'act');
  assert.equal(drive({}).status, 'good');
  assert.equal(drive({ smart: null }).status, 'unknown');
});

test('this Mac answers for real, and notes the day', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcino-ssd-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const [st, w] = await Promise.all([s.status(dir), s.writes()]);
  assert.ok(w.ok);
  if (!st.ok) return t.skip('this drive keeps its wear to itself');
  assert.ok(st.written > 0 && st.usedPct >= 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'ssd-history.json'), 'utf8')).length, 1);
});
