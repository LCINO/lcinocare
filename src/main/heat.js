'use strict';

// LcinoCare — Heat Check: how warm the chip is, what the fans do, and whether
// macOS slows the Mac down because of heat. Read-only, apart from the readings
// of the last 24 hours in LcinoCare's own folder.

const fs = require('fs');
const path = require('path');
const native = require('./native');

const DAY = 86400000;
const EVERY = 5 * 60000; // one reading in the 24-hour line
const FILE = 'heat-history.json';

function parse(out) {
  let r;
  try { r = JSON.parse(out); } catch { return null; }
  const chip = r.chip > 0 ? r.chip : null;
  const slowed = r.slowed >= 0 && r.slowed <= 4 ? r.slowed : null;
  if (chip === null && slowed === null) return null;
  return {
    chip,
    slowed,
    watts: r.watts > 0 ? r.watts : null,
    // null = could not be read, [] = a Mac without fans
    fans: r.fanCount < 0 ? null : r.fans.filter((f) => f.rpm >= 0 && f.max > 0)
  };
}

// The findings, in plain words. status: 'good' | 'look' | 'act' | 'info'.
function advise(r) {
  const out = [];
  const add = (id, status, title, value, detail) => out.push({ id, status, title, value, detail });
  const cool = 'Put it on a hard surface with room around it, out of the sun, and quit a heavy app below.';

  if (r.slowed === null) add('speed', 'info', 'Speed', 'Not reported', 'macOS did not say whether it slows the Mac down.');
  else if (r.slowed === 0) add('speed', 'good', 'Speed', 'Full speed', 'Heat is not slowing your Mac down.');
  else if (r.slowed === 1) add('speed', 'look', 'Speed', 'Slightly slowed', `macOS holds the Mac back a little so it can cool down. ${cool}`);
  else add('speed', 'act', 'Speed', 'Slowed by heat', `Your Mac is too hot to run at full speed. ${cool}`);

  if (r.chip !== null) {
    const hot = r.chip >= 95;
    add('chip', hot ? 'look' : 'good', 'Chip temperature', `${Math.round(r.chip)}°C`, hot
      ? 'Hot. That happens for a while during heavy work, such as exporting a video. If you are doing nothing heavy, look at the apps below.'
      : r.chip >= 75 ? 'Warm, which is normal while the Mac works hard.' : 'Cool. There is plenty of room for heavy work.');
  } else add('chip', 'info', 'Chip temperature', 'Not reported', 'This Mac does not share the temperature of its chip.');

  if (r.fans === null) add('fan', 'info', 'Fan', 'Not reported', 'The fan speed could not be read.');
  else if (!r.fans.length) add('fan', 'info', 'Fan', 'No fan', 'This Mac cools itself without a fan, so it stays silent and slows down a little sooner.');
  else {
    const top = r.fans.reduce((a, b) => (b.rpm / b.max > a.rpm / a.max ? b : a));
    const pct = Math.min(100, Math.round((top.rpm / top.max) * 100));
    const name = r.fans.length > 1 ? 'Fans' : 'Fan';
    const value = top.rpm < 100 ? 'Off' : `${Math.round(top.rpm).toLocaleString('en-US')} rpm`;
    if (top.rpm < 100 && r.chip >= 95) add('fan', 'act', name, value, 'The chip is hot but the fan does not turn. Restart the Mac, and have it looked at if this stays.');
    else if (pct >= 80) add('fan', 'look', name, value, `Running at ${pct}% of its top speed to get rid of the heat. Dust or a blocked vent makes it work harder.`);
    else add('fan', 'good', name, value, top.rpm < 100 ? 'Off, because the Mac is cool enough.' : `Running at ${pct}% of its top speed.`);
  }
  return out;
}

// ── the last 24 hours ─────────────────────────────────────────────────────

function readHistory(dir, now = Date.now()) {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8'));
    return Array.isArray(list) ? list.filter((h) => h && h.at > now - DAY && h.at <= now && h.chip > 0) : [];
  } catch { return []; }
}

function note(dir, r, now = Date.now()) {
  const list = readHistory(dir, now);
  if (r.chip === null || (list.length && now - list.at(-1).at < EVERY - 5000)) return list;
  list.push({ at: now, chip: r.chip, slowed: r.slowed || 0 });
  const to = path.join(dir, FILE);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${to}.tmp`, JSON.stringify(list));
    fs.renameSync(`${to}.tmp`, to);
  } catch { /* the page still works without it */ }
  return list;
}

const now = async () => parse(await native('heat')); // a reading alone, without a note

async function status(dir, now = Date.now()) {
  const r = parse(await native('heat'));
  return r ? { ok: true, at: now, ...r, advice: advise(r), history: note(dir, r, now) } : { ok: false };
}

module.exports = { status, now, parse, advise, note, readHistory, EVERY };
