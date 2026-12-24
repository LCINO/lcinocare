'use strict';

// LcinoCare — Battery Therapy: how worn the battery is, how that changes over
// time, which apps use the most energy and what keeps the Mac awake.
// Read-only. The one thing written is a small daily note of the battery's
// health in LcinoCare's own folder. A Mac without a battery is a normal case.

const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const health = require('./health');

const KEEP_DAYS = 1100; // about three years of daily notes

function run(cmd, args, timeout = 10000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => resolve(err ? '' : String(stdout)));
  });
}

// ── the battery itself ────────────────────────────────────────────────────

// Picks single values out of ioreg's answer. It also holds the battery's
// serial number, which is never passed on.
function parseSmartBattery(out) {
  const raw = (key) => (out.match(new RegExp(`^\\s*"${key}" = (\\S+)\\s*$`, 'm')) || [])[1];
  // negative numbers are printed as huge unsigned ones
  const num = (key) => (/^-?\d+$/.test(raw(key) || '') ? Number(BigInt.asIntN(64, BigInt(raw(key)))) : null);
  const yes = (key) => (raw(key) === 'Yes' ? true : raw(key) === 'No' ? false : null);
  if (yes('BatteryInstalled') === false) return { installed: false };
  const design = num('DesignCapacity');
  const full = num('NominalChargeCapacity') || num('AppleRawMaxCapacity');
  const mV = num('Voltage');
  const mA = num('InstantAmperage') ?? num('Amperage');
  const temp = num('Temperature');
  const left = num('TimeRemaining');
  return {
    installed: yes('BatteryInstalled'),
    pluggedIn: yes('ExternalConnected'),
    charging: yes('IsCharging'),
    capacityPct: design > 0 && full > 0 ? Math.min(100, Math.round((full / design) * 100)) : null,
    cycles: num('CycleCount'),
    ratedCycles: num('DesignCycleCount9C') || null,
    tempC: temp > 0 && temp < 10000 ? Math.round(temp / 10) / 10 : null, // hundredths of a degree
    minutesLeft: left > 0 && left < 6000 ? left : null, // 65535 = still working it out
    watts: mV > 0 && mA !== null ? Math.round((mV * mA) / 100000) / 10 : null // minus = being used up
  };
}

// Low Power Mode, for battery and for mains. null = this Mac does not say.
function parseLowPower(out) {
  const mode = (title) => {
    const part = (out.split(new RegExp(`^${title}:`, 'm'))[1] || '').split(/^\S.*:$/m)[0];
    const m = part.match(/^\s*(?:lowpowermode|powermode)\s+(\d)/m);
    return m ? m[1] === '1' : null;
  };
  return { battery: mode('Battery Power'), mains: mode('AC Power') };
}

const dayOf = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const historyFile = (dir) => path.join(dir, 'battery-history.json');

function readHistory(dir) {
  try {
    const list = JSON.parse(fs.readFileSync(historyFile(dir), 'utf8'));
    return Array.isArray(list) ? list.filter((h) => h && /^\d{4}-\d\d-\d\d$/.test(h.day) && h.capacityPct > 0 && h.capacityPct <= 100) : [];
  } catch { return []; }
}

// One note per day; a later reading on the same day replaces the earlier one.
function note(dir, b, now = Date.now()) {
  const list = readHistory(dir);
  if (!b.hasBattery || b.capacityPct == null) return list;
  const day = dayOf(now);
  const last = list.at(-1);
  if (last && last.day === day && last.capacityPct === b.capacityPct && last.cycles === b.cycles) return list;
  const next = [...list.filter((h) => h.day !== day), { day, capacityPct: b.capacityPct, cycles: b.cycles }]
    .sort((x, y) => (x.day < y.day ? -1 : 1)).slice(-KEEP_DAYS);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${historyFile(dir)}.tmp`, JSON.stringify(next));
    fs.renameSync(`${historyFile(dir)}.tmp`, historyFile(dir));
  } catch { /* the page still works without the note */ }
  return next;
}

async function read() {
  const [io, macos, custom] = await Promise.all([
    run('/usr/sbin/ioreg', ['-rn', 'AppleSmartBattery']),
    health.battery().catch(() => null),
    run('/usr/bin/pmset', ['-g', 'custom'])
  ]);
  const s = parseSmartBattery(io);
  if (!macos || (!macos.hasBattery && s.installed)) return { ok: false };
  if (!macos.hasBattery) return { ok: true, hasBattery: false };
  return {
    ok: true,
    hasBattery: true,
    percent: macos.percent,
    pluggedIn: s.pluggedIn ?? macos.charging,
    charging: s.charging,
    // the number System Settings shows wins over our own sum
    capacityPct: macos.maxCapacityPct ?? s.capacityPct ?? null,
    condition: macos.condition || null,
    cycles: macos.cycleCount ?? s.cycles ?? null,
    ratedCycles: s.ratedCycles ?? null,
    tempC: s.tempC ?? null,
    minutesLeft: s.minutesLeft ?? null,
    watts: s.watts ?? null,
    lowPower: parseLowPower(custom)
  };
}

const SETTINGS = 'x-apple.systempreferences:com.apple.Battery-Settings.extension';

// The findings, in plain words. status: 'good' | 'look' | 'act' | 'info'.
function advise(b) {
  const out = [];
  const add = (id, status, title, value, detail, settings = false) => out.push({ id, status, title, value, detail, url: settings ? SETTINGS : null });
  const service = !!b.condition && b.condition !== 'Normal';
  const worn = b.capacityPct != null && b.capacityPct < 80;
  if (service) add('health', 'act', 'Battery health', 'Service recommended', 'macOS says this battery should be checked. An Apple service point can test and replace it.', true);
  else if (worn) add('health', 'look', 'Battery health', `${b.capacityPct}% of new`, 'It holds clearly less than when it was new, so a charge runs out sooner. Think about a new battery if that bothers you.', true);
  else if (b.capacityPct != null || b.condition) add('health', 'good', 'Battery health', b.capacityPct != null ? `${b.capacityPct}% of new` : 'Normal', 'It still holds its charge well.');
  else add('health', 'info', 'Battery health', 'Not reported', 'macOS did not say how worn this battery is.', true);

  if (b.cycles != null && b.ratedCycles) {
    const over = b.cycles >= b.ratedCycles;
    add('cycles', over ? 'look' : 'good', 'Charge cycles', `${b.cycles} of ${b.ratedCycles}`, over
      ? 'It has passed the number of full charges it was made for. It still works, but holds less.'
      : `One cycle is one full battery's worth of use. This battery is made for ${b.ratedCycles}.`);
  }
  if (b.tempC != null) {
    const hot = b.tempC >= 40;
    add('heat', hot ? 'look' : 'good', 'Temperature', `${b.tempC.toFixed(0)}°C`, hot
      ? 'Warm for a battery, and heat wears it out faster. Move the Mac to a hard surface, out of the sun, and close heavy apps.'
      : 'A comfortable temperature for a battery.');
  }
  if (b.pluggedIn && b.percent === 100) {
    add('full', 'info', 'Always plugged in?', 'Full at 100%', 'If this Mac stays on its charger most days, a charge limit of 80% slows the wear. You can set it in Battery settings on newer Macs.', true);
  }
  if (b.lowPower.battery === false && !b.pluggedIn && b.percent != null && b.percent <= 30) {
    add('lowpower', 'info', 'Low Power Mode', 'Off', 'Turning it on makes the charge that is left last longer. The Mac runs a little slower meanwhile.', true);
  }
  return out;
}

async function status(dir, now = Date.now()) {
  const b = await read();
  if (!b.ok || !b.hasBattery) return b;
  return { ...b, advice: advise(b), history: note(dir, b, now) };
}

// ── energy use and staying awake ──────────────────────────────────────────

const SYSTEM = /^\/(System|usr\/(libexec|sbin|bin|lib)|sbin|bin|Library\/Apple)\//;

// pid → who it is. Helpers count towards the app they sit in.
function parseProcesses(ps) {
  const map = new Map();
  for (const line of ps.split('\n')) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(.+)$/);
    if (!m) continue;
    const app = m[3].match(/^(.*?\/([^/]+)\.app)\/Contents\//);
    map.set(+m[1], {
      uid: +m[2],
      // a tool may rename itself to a whole sentence: keep its first word
      name: app ? app[2] : m[3].startsWith('/') ? m[3].split('/').pop() : m[3].split(' ')[0],
      main: !!app && !m[3].slice(app[1].length).includes('.app/') && /\/Contents\/MacOS\/[^/]+$/.test(m[3]),
      isApp: !!app,
      // Safari, Mail or Music also live in /System, but they are apps you use
      system: SYSTEM.test(m[3]) && !/^\/System\/(.+\/)?Applications\//.test(m[3])
    });
  }
  return map;
}

// The second round of `top`: the first one has no time span to measure over.
function parseTop(out) {
  const last = out.split(/^PID\s+POWER.*$/m).slice(2).pop() || '';
  return [...last.matchAll(/^\s*(\d+)\s+([\d.]+)/gm)].map((m) => ({ pid: +m[1], power: +m[2] }));
}

function energyByApp(top, procs, { uid, self = [] }) {
  const groups = new Map();
  let total = 0;
  let system = 0;
  for (const { pid, power } of top) {
    const p = procs.get(pid);
    if (!p || !(power > 0)) continue;
    total += power;
    if (p.system) { system += power; continue; }
    if (!groups.has(p.name)) groups.set(p.name, { name: p.name, isApp: p.isApp, power: 0 });
    groups.get(p.name).power += power;
  }
  const own = new Set(self.map((pid) => procs.get(pid)?.name));
  const share = (v) => (total ? Math.round((v / total) * 100) : 0);
  const apps = [...groups.values()].filter((g) => share(g.power) >= 1).sort((a, b) => b.power - a.power).slice(0, 8).map((g) => ({
    name: g.name,
    isApp: g.isApp,
    share: share(g.power),
    own: own.has(g.name),
    // the app itself, not its helpers: they close with it, and it can save first
    pids: g.isApp && !own.has(g.name) ? [...procs].filter(([, p]) => p.main && !p.system && p.name === g.name && p.uid === uid).map(([pid]) => pid) : []
  }));
  return { apps, systemShare: share(system) };
}

const AWAKE = /^(PreventUserIdleSystemSleep|PreventSystemSleep|NoIdleSleepAssertion|PreventUserIdleDisplaySleep|NoDisplaySleepAssertion)$/;
const SCREEN = /Display/;

// Apps that hold off sleep. macOS does it for sound on behalf of an app, and
// then names that app on the next line.
function parseAwake(out, procs) {
  const found = new Map();
  const lines = out.split('\n');
  lines.forEach((line, i) => {
    const m = line.match(/^\s*pid (\d+)\((.+?)\): \[\w+\] (\d+):(\d\d):(\d\d) (\w+) named:/);
    if (!m || !AWAKE.test(m[6])) return;
    let next = '';
    for (let j = i + 1; j < lines.length && !/^\s*pid \d+\(/.test(lines[j]); j++) next += lines[j];
    const pid = +((next.match(/Created for PID: (\d+)/) || [])[1] || m[1]);
    const p = procs.get(pid);
    const name = p ? p.name : pid === +m[1] ? m[2] : null;
    if (!name || (p && p.system && name !== 'caffeinate')) return;
    const minutes = +m[3] * 60 + +m[4];
    if (minutes < 1) return; // a sound or a short task
    const old = found.get(name);
    found.set(name, { name, minutes: Math.max(minutes, old?.minutes || 0), screen: SCREEN.test(m[6]) || !!old?.screen, command: name === 'caffeinate' });
  });
  return [...found.values()].sort((a, b) => b.minutes - a.minutes);
}

async function energy() {
  const [top, assertions] = await Promise.all([
    run('/usr/bin/top', ['-l', '2', '-s', '4', '-stats', 'pid,power'], 20000),
    run('/usr/bin/pmset', ['-g', 'assertions'])
  ]);
  const procs = parseProcesses(await run('/bin/ps', ['-Ao', 'pid=,uid=,comm=']));
  const list = parseTop(top);
  return {
    ok: list.length > 0,
    ...energyByApp(list, procs, { uid: process.getuid(), self: [process.pid] }),
    awakeKnown: /Assertion status/.test(assertions),
    awake: parseAwake(assertions, procs)
  };
}

module.exports = { status, energy, advise, note, readHistory, parseSmartBattery, parseLowPower, parseProcesses, parseTop, energyByApp, parseAwake };
