'use strict';

// LcinoCare — Health Timeline: how this Mac changes over weeks and months.
// Writes one small note a day (free space, the hottest moment, the macOS
// version) and puts it next to the SSD, battery and cleanup records that
// LcinoCare keeps already.

const battery = require('./battery');
const cleaner = require('./cleaner');
const daily = require('./daily');
const health = require('./health');
const heat = require('./heat');
const ssd = require('./ssd');

const FILE = 'timeline.json';
const DAY = 86400000;
const readDays = (dir) => daily.read(dir, FILE, (d) => d.free >= 0 && d.total > 0);

// The hottest reading per day, from the 24 hours Heat Check keeps.
function peaks(readings) {
  const out = {};
  for (const r of readings) {
    const p = (out[daily.dayOf(r.at)] ||= { hot: 0, slow: false });
    p.hot = Math.max(p.hot, r.chip);
    p.slow = p.slow || r.slowed > 0;
  }
  return out;
}

async function note(dir, now = Date.now(), disk = null) {
  const d = disk || await health.disk().catch(() => null);
  let list = readDays(dir);
  if (!d || !d.totalBytes) return list;
  const hot = peaks(heat.readHistory(dir, now));
  const heatOf = (day) => {
    const old = list.find((x) => x.day === day) || {};
    const top = Math.max(old.hot || 0, hot[day]?.hot || 0);
    return { hot: top || null, slow: !!(old.slow || hot[day]?.slow) };
  };
  // yesterday may have got warmer after its last note
  const before = list.find((x) => x.day === daily.dayOf(now - DAY));
  if (before) {
    const { day, ...rest } = before;
    list = daily.note(dir, FILE, list, { ...rest, ...heatOf(day) }, now - DAY);
  }
  const today = daily.dayOf(now);
  return daily.note(dir, FILE, list, { free: d.freeBytes, total: d.totalBytes, ...heatOf(today), os: process.getSystemVersion?.() || null }, now);
}

// In how many days the disk is full, when free space has been shrinking
// steadily. null = no clear answer, or more than a year away.
function daysToFull(days) {
  const last = days.slice(-30);
  if (last.length < 7) return null;
  const x = last.map((d) => daily.dayMs(d.day) / DAY);
  const mx = x.reduce((a, b) => a + b, 0) / x.length;
  const my = last.reduce((a, d) => a + d.free, 0) / last.length;
  let xy = 0, xx = 0, yy = 0;
  last.forEach((d, i) => { xy += (x[i] - mx) * (d.free - my); xx += (x[i] - mx) ** 2; yy += (d.free - my) ** 2; });
  const slope = xy / xx;
  // a big clean-up or download in between makes a line meaningless
  if (!(slope < 0) || (xy * xy) / (xx * yy) < 0.6) return null;
  const left = Math.round(last.at(-1).free / -slope);
  return left <= 365 ? left : null;
}

function events(history, days) {
  const list = history.filter((h) => Number.isFinite(Date.parse(h.at)))
    .map((h) => ({ at: Date.parse(h.at), kind: h.kind, count: h.count, bytes: h.freedBytes || 0 }));
  days.forEach((d, i) => {
    const was = days[i - 1]?.os;
    if (was && d.os && was !== d.os) list.push({ at: daily.dayMs(d.day), kind: 'macos', from: was, to: d.os, count: 1, bytes: 0 });
  });
  return list.sort((a, b) => b.at - a.at);
}

async function get(dir, now = Date.now()) {
  const days = await note(dir, now);
  const wear = ssd.readHistory(dir);
  return {
    ok: days.length > 0,
    now,
    days,
    daysToFull: daysToFull(days),
    wear,
    writes: ssd.perDay(wear, 366),
    battery: battery.readHistory(dir),
    events: events(cleaner.readHistory(dir), days)
  };
}

module.exports = { get, note, peaks, daysToFull, events };
