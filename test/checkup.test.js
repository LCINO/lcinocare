'use strict';

// Checkup Report: what each reading is called, and that a failed reading is
// never reported as fine.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { collect, driveHealth, evaluate, reportHtml, parseBackupDisk, parseLastBackup } = require('../src/main/checkup');

const GB = 1073741824;
const NOW = Date.parse('2026-12-24T12:00:00Z');
const healthy = (over = {}) => ({
  at: NOW, mac: { model: 'MacBook Air', chip: 'Apple M4', os: '27.3' },
  disk: { totalBytes: 500 * GB, freeBytes: 200 * GB }, memory: { usedBytes: 8 * GB, totalBytes: 16 * GB, swapBytes: 0 },
  battery: { hasBattery: true, condition: 'Normal', maxCapacityPct: 94, cycleCount: 120 }, uptimeSeconds: 3 * 86400,
  pressure: 1, smart: 'Verified', junkBytes: GB, filevault: true, firewall: true, gatekeeper: true, xprotect: '5380',
  sip: true, autoUpdate: true, backupDisk: true, lastBackup: NOW - 86400000, ...over
});
const find = (rep, id) => rep.sections.flatMap((s) => s.items).find((i) => i.id === id);
const status = (id, over) => find(evaluate(healthy(over)), id).status;

test('a healthy Mac gets a clean report with nothing to fix', () => {
  const rep = evaluate(healthy());
  assert.equal(rep.status, 'good');
  assert.equal(rep.headline, 'Your Mac is in good shape');
  assert.ok(rep.sections.flatMap((s) => s.items).every((i) => i.status === 'good' && i.fix === null));
});

test('each reading is judged at the right limit', () => {
  const disk = (total, free) => ({ disk: { totalBytes: total * GB, freeBytes: free * GB } });
  assert.equal(status('space', disk(250, 50)), 'good');
  assert.equal(status('space', disk(250, 30)), 'look');
  assert.equal(status('space', disk(250, 20)), 'act');
  assert.equal(status('space', disk(2000, 150)), 'good'); // 7%, but 150 GB is plenty
  assert.equal(status('junk', { junkBytes: 6 * GB }), 'look');
  assert.equal(status('junk', { junkBytes: null }), 'info');
  assert.equal(status('drive', { smart: 'Failing' }), 'act');
  assert.equal(status('battery', { battery: { hasBattery: false } }), 'info');
  assert.equal(status('battery', { battery: { hasBattery: true, condition: 'Normal', maxCapacityPct: 74 } }), 'look');
  assert.equal(status('battery', { battery: { hasBattery: true, condition: 'Service', maxCapacityPct: 90 } }), 'act');
  assert.equal(status('memory', { pressure: 2 }), 'look');
  assert.equal(status('memory', { pressure: 4 }), 'act');
  assert.equal(status('restart', { uptimeSeconds: 20 * 86400 }), 'look');
  for (const id of ['filevault', 'firewall']) assert.equal(status(id, { [id]: false }), 'look');
  for (const id of ['gatekeeper', 'sip']) assert.equal(status(id, { [id]: false }), 'act');
  assert.equal(status('backup', { backupDisk: false }), 'look');
  assert.equal(status('backup', { lastBackup: NOW - 20 * 86400000 }), 'look');
});

test('nothing that could not be read is called good', () => {
  const rep = evaluate({ at: NOW, mac: { model: 'Mac', chip: null, os: null }, disk: null, memory: null, battery: null, uptimeSeconds: null,
    pressure: null, smart: null, junkBytes: null, filevault: null, firewall: null, gatekeeper: null, xprotect: null, sip: null, autoUpdate: null, backupDisk: null, lastBackup: null });
  assert.equal(rep.counts.good, 0);
  assert.equal(status('backup', { lastBackup: null }), 'unknown');
  assert.match(rep.summary, /could not be checked/);
});

test('every button leads to a page that exists or to System Settings', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');
  const bad = evaluate(healthy({ disk: { totalBytes: 250 * GB, freeBytes: GB }, junkBytes: 9 * GB, pressure: 4, filevault: false, firewall: false, gatekeeper: false, autoUpdate: false, backupDisk: false,
    battery: { hasBattery: true, condition: 'Service', maxCapacityPct: 60 } }));
  const fixes = bad.sections.flatMap((s) => s.items).map((i) => i.fix).filter(Boolean);
  assert.ok(fixes.length >= 9);
  for (const f of fixes) {
    if (f.url) assert.match(f.url, /^x-apple\.systempreferences:com\.apple\./);
    else assert.match(app, new RegExp(`^  '?${f.view}'?: \\{ title:`, 'm'), f.view);
  }
});

test('Time Machine answers are read correctly', () => {
  assert.equal(parseBackupDisk('tmutil: No destinations configured.'), false);
  assert.equal(parseBackupDisk('====\nName          : Backup\nKind          : Local\nID            : AB-12'), true);
  assert.equal(parseBackupDisk('something else'), null);
  const xml = '<key>SnapshotDates</key><array><date>2026-12-01T10:00:00Z</date><date>2026-12-20T10:00:00Z</date></array><key>Other</key><date>2027-01-01T00:00:00Z</date>';
  assert.equal(parseLastBackup(xml), Date.parse('2026-12-20T10:00:00Z'));
  assert.equal(parseLastBackup('<dict/>'), null);
});

test('the PDF page escapes what it is given', () => {
  const html = reportHtml(evaluate(healthy({ mac: { model: '<img src=x>', chip: null, os: '27.3' } })), '1.0');
  assert.ok(!html.includes('<img') && html.includes('&lt;img'));
});

test('a real checkup finishes, and leaves the serial number out', async () => {
  const raw = await collect(null);
  assert.deepEqual(Object.keys(raw.mac).sort(), ['chip', 'model', 'os']);
  assert.ok(find(evaluate(raw), 'space').value.endsWith('free'));
});

test('a drive that is busy for a moment is asked again', async () => {
  const answers = ['Not Supported', 'Not Supported', 'Verified'];
  assert.equal(await driveHealth(async () => ({ stdout: `   SMART Status:    ${answers.shift()}\n` }), 1), 'Verified');
  assert.equal(await driveHealth(async () => ({ stdout: 'SMART Status: Failing' }), 1), 'Failing');
  assert.equal(await driveHealth(async () => ({ stdout: 'SMART Status: Not Supported' }), 1), 'Not Supported');
});
