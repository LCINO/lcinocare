'use strict';

// LcinoCare — SSD Health: how worn the built-in SSD is, how much is written to
// it, and which apps write the most. Read-only, apart from one daily note in
// LcinoCare's own folder. The readings come from the drive itself, through the
// helper in src/native.

const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const daily = require('./daily');
const health = require('./health');
const { parseProcesses } = require('./battery');

const FILE = 'ssd-history.json';
const UNIT = 512000; // the drive counts in thousands of 512-byte blocks
const DAY = 86400000;
const GB = 1073741824;

const HELPER = [process.resourcesPath && path.join(process.resourcesPath, 'native', 'ssd-health'), path.join(__dirname, '..', '..', 'build', 'native', 'ssd-health')]
  .find((p) => p && fs.existsSync(p));

function run(cmd, args) {
  return new Promise((resolve) => {
    if (!cmd) return resolve('');
    execFile(cmd, args, { timeout: 15000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => resolve(err ? '' : String(stdout)));
  });
}

function parseLog(out) {
  let r;
  try { r = JSON.parse(out); } catch { return null; }
  // an all-zero answer is a drive that did not really reply
  if (!r.ok || !(r.unitsWritten > 0)) return null;
  const temp = r.kelvin - 273;
  return {
    usedPct: r.usedPct,
    written: r.unitsWritten * UNIT,
    read: r.unitsRead * UNIT,
    hours: r.powerOnHours,
    spare: r.spare,
    errors: r.mediaErrors,
    tempC: temp > 0 && temp < 120 ? temp : null,
    // bits: 1 = spare used up, 4 = unreliable, 8 = read-only
    failing: (r.warning & 0b1101) !== 0
  };
}

// The wear alone, for the Checkup Report.
const log = async () => parseLog(await run(HELPER, []));

const dayMs = (day) => { const [y, m, d] = day.split('-').map(Number); return Date.UTC(y, m - 1, d); };

// What was written on each of the last 30 days. Days without a note share
// the amount found after them equally.
function perDay(history) {
  const out = [];
  for (let i = 1; i < history.length; i++) {
    const days = Math.round((dayMs(history[i].day) - dayMs(history[i - 1].day)) / DAY);
    const bytes = history[i].written - history[i - 1].written;
    if (days < 1 || bytes < 0) continue; // the drive was replaced
    for (let d = days - 1; d >= 0; d--) out.push({ day: new Date(dayMs(history[i].day) - d * DAY).toISOString().slice(0, 10), bytes: bytes / days });
  }
  return out.slice(-30);
}

// How many years at least, at the pace of the noted days. The drive reports
// wear in whole percents, so the next percent counts as already used.
function yearsLeft(s, days) {
  if (days.length < 7 || s.usedPct >= 100) return null;
  const pace = days.reduce((sum, d) => sum + d.bytes, 0) / days.length;
  if (!(pace > 0)) return null;
  return Math.floor(((s.written / (s.usedPct + 1)) * (100 - s.usedPct - 1)) / pace / 365);
}

const size = (b) => (b >= 100 * GB ? `${Math.round(b / GB)} GB` : `${(b / GB).toFixed(1)} GB`);

// The findings, in plain words. status: 'good' | 'look' | 'act'.
function advise(s, disk, years = null) {
  const out = [];
  const add = (id, status, title, value, detail, fix = null) => out.push({ id, status, title, value, detail, fix });
  const tm = { label: 'Open Settings', url: 'x-apple.systempreferences:com.apple.Time-Machine-Settings.extension' };
  const pace = years === null ? '' : years >= 10 ? ' At the pace of the last weeks it lasts well over 10 more years.' : years >= 1 ? ` At the pace of the last weeks it lasts at least ${years} more year${years === 1 ? '' : 's'}.` : ' At the pace of the last weeks, that could be used up within a year.';
  if (s.failing) add('life', 'act', 'Drive warning', 'Failing', 'The drive itself reports a serious problem. Back up your files now and have the Mac looked at.', tm);
  else if (s.usedPct >= 100) add('life', 'act', 'Wear', `${s.usedPct}% used`, 'It has reached the wear it was built for. It can keep working, but keep a backup at all times.', tm);
  else if (s.usedPct >= 80) add('life', 'look', 'Wear', `${s.usedPct}% used`, `Most of its planned life is used. Keep a backup.${pace}`, tm);
  else add('life', 'good', 'Wear', `${s.usedPct}% used`, `An SSD wears a little with everything written to it. This one has plenty left.${pace}`);
  if (s.errors > 0) add('errors', 'look', 'Data errors', String(s.errors), 'The drive could not read back some data. Keep a backup, and have the Mac looked at if this number grows.', tm);
  else add('errors', 'good', 'Data errors', 'None', 'Everything written could be read back.');
  add('spare', s.failing ? 'act' : 'good', 'Spare blocks', `${s.spare}% left`, 'Reserve parts that replace worn ones.');
  if (s.tempC !== null) {
    const hot = s.tempC >= 70;
    add('heat', hot ? 'look' : 'good', 'Temperature', `${s.tempC}°C`, hot ? 'Hot for an SSD, so it may slow itself down. Give the Mac room to breathe and close heavy apps.' : 'A normal temperature for an SSD.');
  }
  if (disk && disk.totalBytes) {
    const roomy = disk.freeBytes / disk.totalBytes >= 0.15 || disk.freeBytes >= 100 * GB;
    add('space', roomy ? 'good' : 'look', 'Free space', `${size(disk.freeBytes)} free`, roomy
      ? 'Enough room for the drive to spread its writes.'
      : 'A nearly full SSD is slower and wears faster, because it keeps rewriting the same few places.', roomy ? null : { label: 'See What Fills It', view: 'bubble' });
  }
  return out;
}

async function status(dir, now = Date.now()) {
  const [s, disk] = await Promise.all([log(), health.disk().catch(() => null)]);
  if (!s) return { ok: false };
  const history = daily.note(dir, FILE, daily.read(dir, FILE, (h) => h.written > 0), { written: s.written, usedPct: s.usedPct }, now);
  const days = perDay(history);
  return { ok: true, ...s, days, since: history[0].day, advice: advise(s, disk, yearsLeft(s, days)) };
}

// Bytes each app wrote since it was opened, helpers included.
function writesByApp(out, procs) {
  const groups = new Map();
  for (const [, pid, bytes] of out.matchAll(/^(\d+) (\d+)$/gm)) {
    const p = procs.get(+pid);
    if (!p) continue;
    const name = p.system ? 'macOS' : p.name;
    const g = groups.get(name) || { name, isApp: p.isApp && !p.system, system: p.system, bytes: 0 };
    g.bytes += +bytes;
    groups.set(name, g);
  }
  return [...groups.values()].filter((g) => g.bytes >= 50 * 1048576).sort((a, b) => b.bytes - a.bytes).slice(0, 8);
}

async function writes() {
  const [out, ps] = await Promise.all([run(HELPER, ['writes']), run('/bin/ps', ['-Ao', 'pid=,uid=,comm='])]);
  return { ok: !!out, apps: writesByApp(out, parseProcesses(ps)) };
}

module.exports = { status, writes, log, parseLog, perDay, yearsLeft, advise, writesByApp };
