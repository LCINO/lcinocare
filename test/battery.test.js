'use strict';

// Battery Therapy: reading the battery, the daily note, and who uses energy.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const b = require('../src/main/battery');

const IOREG = `+-o AppleSmartBattery  <class AppleSmartBattery>
    {
      "Serial" = "SECRET123"
      "BatteryInstalled" = Yes
      "ExternalConnected" = No
      "IsCharging" = No
      "DesignCapacity" = 6249
      "NominalChargeCapacity" = 5700
      "AppleRawMaxCapacity" = 5600
      "BatteryData" = {"CycleCount"=999,"DesignCapacity"=1}
      "CycleCount" = 214
      "DesignCycleCount9C" = 1000
      "Temperature" = 3058
      "Voltage" = 12000
      "InstantAmperage" = 18446744073709550916
      "TimeRemaining" = 387
    }`;

test('a MacBook battery is read, without its serial number', () => {
  const r = b.parseSmartBattery(IOREG);
  assert.deepEqual(r, { installed: true, pluggedIn: false, charging: false, capacityPct: 91, cycles: 214, ratedCycles: 1000, tempC: 30.6, minutesLeft: 387, watts: -8.4 });
  assert.ok(!JSON.stringify(r).includes('SECRET'));
});

test('missing or odd readings stay unknown', () => {
  assert.deepEqual(b.parseSmartBattery('"BatteryInstalled" = No'.padStart(30)), { installed: false });
  const r = b.parseSmartBattery('  "BatteryInstalled" = Yes\n  "TimeRemaining" = 65535\n  "Temperature" = 0');
  for (const k of ['capacityPct', 'cycles', 'tempC', 'minutesLeft', 'watts', 'charging']) assert.equal(r[k], null, k);
  assert.equal(b.parseSmartBattery('').installed, null);
});

test('Low Power Mode is read for battery and mains apart', () => {
  assert.deepEqual(b.parseLowPower('Battery Power:\n lowpowermode         1\n sleep 1\nAC Power:\n lowpowermode         0\n'), { battery: true, mains: false });
  assert.deepEqual(b.parseLowPower('AC Power:\n powermode 1\n'), { battery: null, mains: true });
});

const good = { hasBattery: true, percent: 72, pluggedIn: false, capacityPct: 91, condition: 'Normal', cycles: 214, ratedCycles: 1000, tempC: 31, lowPower: { battery: false, mains: false } };
const status = (id, over) => b.advise({ ...good, ...over }).find((a) => a.id === id)?.status;

test('each reading is judged at the right limit', () => {
  assert.ok(b.advise(good).every((a) => a.status === 'good'));
  assert.equal(status('health', { capacityPct: 80 }), 'good');
  assert.equal(status('health', { capacityPct: 79 }), 'look');
  assert.equal(status('health', { condition: 'Service' }), 'act');
  assert.equal(status('health', { capacityPct: null, condition: null }), 'info'); // unknown is never good
  assert.equal(status('cycles', { cycles: 1000 }), 'look');
  assert.equal(status('cycles', { ratedCycles: null }), undefined);
  assert.equal(status('heat', { tempC: 41 }), 'look');
  assert.equal(status('full', { pluggedIn: true, percent: 100 }), 'info');
  assert.equal(status('lowpower', { percent: 20 }), 'info');
  assert.equal(status('lowpower', { percent: 20, lowPower: { battery: true, mains: false } }), undefined);
});

test('the health is noted once a day and survives a damaged file', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcino-batt-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const day = (d, h = 9) => new Date(2026, 11, d, h).getTime();
  b.note(dir, good, day(1));
  b.note(dir, { ...good, capacityPct: 90 }, day(1, 20));
  assert.deepEqual(b.note(dir, { ...good, capacityPct: 90, cycles: 215 }, day(2)), [
    { day: '2026-12-01', capacityPct: 90, cycles: 214 }, { day: '2026-12-02', capacityPct: 90, cycles: 215 }]);
  b.note(dir, { ...good, capacityPct: null }, day(3));
  b.note(dir, { hasBattery: false }, day(3));
  assert.equal(b.readHistory(dir).length, 2);
  fs.writeFileSync(path.join(dir, 'battery-history.json'), '{broken');
  assert.deepEqual(b.readHistory(dir), []);
  assert.equal(b.note(dir, good, day(4)).length, 1);
});

const PS = `  10   501 /Applications/Big App.app/Contents/MacOS/Big App
  11   501 /Applications/Big App.app/Contents/Frameworks/Big App Helper.app/Contents/MacOS/Big App Helper
  12   501 /Applications/LcinoCare.app/Contents/MacOS/LcinoCare
  13     0 /usr/libexec/thing
  14   501 /System/Library/CoreServices/Finder.app/Contents/MacOS/Finder
  15   501 PM2 v5: God Daemon (/Users/x/.pm2)
  16   501 /usr/bin/caffeinate
  17   502 /Applications/Other.app/Contents/MacOS/Other
  18     0 /usr/sbin/coreaudiod`;

test('energy counts helpers with their app, and only the app itself can be quit', () => {
  const top = b.parseTop('Processes: 5\nPID    POWER\n10     99.0\n\nProcesses: 5\nPID    POWER\n10     10.0\n11     30.0\n12     10.0\n13     20.0\n14     10.0\n15     5.0\n17     15.0\n99     50.0\n');
  assert.equal(top[0].power, 10);
  const e = b.energyByApp(top, b.parseProcesses(PS), { uid: 501, self: [12] });
  assert.equal(e.systemShare, 30);
  assert.deepEqual(e.apps.map((a) => [a.name, a.share, a.pids, a.own]), [
    ['Big App', 40, [10], false], ['Other', 15, [], false], ['LcinoCare', 10, [], true], ['PM2', 5, [], false]]);
});

test('Apple apps you use are listed as apps, not as macOS', () => {
  const p = b.parseProcesses(`  1 501 /System/Applications/Music.app/Contents/MacOS/Music
  2 501 /System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app/Contents/MacOS/Safari
  3 501 /System/Library/CoreServices/Dock.app/Contents/MacOS/Dock`);
  assert.deepEqual([...p.values()].map((x) => [x.name, x.system, x.main]), [['Music', false, true], ['Safari', false, true], ['Dock', true, true]]);
});

test('sleep blockers: apps are named, macOS and short tasks are left out', () => {
  const out = `Assertion status system-wide:
Listed by owning process:
   pid 13(thing): [0x01] 05:00:00 PreventUserIdleSystemSleep named: "x"
   pid 16(caffeinate): [0x02] 15:18:22 PreventSystemSleep named: "caffeinate command-line tool"
\tDetails: caffeinate asserting forever
   pid 17(Other): [0x03] 00:00:30 NoIdleSleepAssertion named: "short"
   pid 18(coreaudiod): [0x04] 00:12:00 PreventUserIdleSystemSleep named: "audio"
\tCreated for PID: 11.
   pid 10(Big App): [0x05] 00:02:00 PreventUserIdleDisplaySleep named: "video"
   pid 10(Big App): [0x06] 09:00:00 UserIsActive named: "mouse"`;
  assert.deepEqual(b.parseAwake(out, b.parseProcesses(PS)), [
    { name: 'caffeinate', minutes: 918, screen: false, command: true },
    { name: 'Big App', minutes: 12, screen: true, command: false }]);
});

test('this Mac answers for real', async () => {
  const [s, e] = await Promise.all([b.status(fs.mkdtempSync(path.join(os.tmpdir(), 'lcino-batt-'))), b.energy()]);
  assert.equal(typeof s.hasBattery, 'boolean');
  assert.ok(e.ok && e.awakeKnown);
  assert.ok(e.apps.every((a) => a.share >= 1 && a.share <= 100));
});
