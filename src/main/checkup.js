'use strict';

// LcinoCare — Checkup Report: the state of this Mac on one page.
// collect() only reads; evaluate() turns the readings into plain findings;
// reportHtml() lays the same findings out for the PDF. Something that could
// not be read is reported as "Not checked", never as fine.

const { execFile } = require('child_process');
const health = require('./health');
const protection = require('./protection');
const ssd = require('./ssd');

const { memSize } = require('./space');

const GB = 1e9;

function run(cmd, args, timeout = 10000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: `${stdout || ''}\n${stderr || ''}`.trim(), stdout: stdout || '' });
    });
  });
}

// ── reading ───────────────────────────────────────────────────────────────

// true = System Settings has a backup disk, false = none, null = unreadable
function parseBackupDisk(out) {
  if (/No destinations configured/i.test(out)) return false;
  return /^\s*(Name|ID)\s*:/m.test(out) ? true : null;
}

// Newest finished backup in Time Machine's own settings file.
function parseLastBackup(xml) {
  const dates = [...String(xml).matchAll(/<key>SnapshotDates<\/key>\s*<array>([\s\S]*?)<\/array>/g)]
    .flatMap((m) => [...m[1].matchAll(/<date>([^<]+)<\/date>/g)].map((d) => Date.parse(d[1])))
    .filter(Number.isFinite);
  return dates.length ? Math.max(...dates) : null;
}

const onOff = (out, on, off) => (on.test(out) ? true : off.test(out) ? false : null);

// diskutil says "Not Supported" when another program is asking the drive at the
// same moment, so anything but a real answer is asked again.
async function driveHealth(ask = () => run('/usr/sbin/diskutil', ['info', '/']), waitMs = 400) {
  let answer = null;
  for (let i = 0; i < 4; i++) {
    if (i) await new Promise((r) => setTimeout(r, waitMs));
    answer = ((await ask()).stdout.match(/SMART Status:\s*(.+)/) || [])[1]?.trim() || null;
    if (answer && !/not supported/i.test(answer)) break;
  }
  return answer;
}

async function collect(junkBytes = null) {
  const [snap, sec, sip, smart, pressure, auto, dest, tm, hw, os, wear] = await Promise.all([
    health.snapshot(junkBytes || 0).catch(() => null),
    protection.status().catch(() => null),
    run('/usr/bin/csrutil', ['status']),
    driveHealth(),
    run('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level']),
    run('/usr/sbin/softwareupdate', ['--schedule']),
    run('/usr/bin/tmutil', ['destinationinfo']),
    run('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', '/Library/Preferences/com.apple.TimeMachine.plist']),
    run('/usr/sbin/system_profiler', ['SPHardwareDataType', '-json'], 20000),
    run('/usr/bin/sw_vers', ['-productVersion']),
    ssd.log().catch(() => null)
  ]);
  // Model and chip only: the same answer holds the serial number, which has no
  // place in a report people may pass on.
  let model = {};
  try { model = JSON.parse(hw.stdout).SPHardwareDataType[0]; } catch { /* unknown Mac */ }
  return {
    at: Date.now(),
    mac: { model: model.machine_name || 'Mac', chip: model.chip_type || model.cpu_type || null, os: os.ok ? os.stdout.trim() : null },
    disk: snap && snap.disk.totalBytes ? snap.disk : null,
    memory: snap ? snap.memory : null,
    battery: snap ? snap.battery : null,
    uptimeSeconds: snap ? snap.uptimeSeconds : null,
    pressure: parseInt(pressure.stdout, 10) || null,
    smart,
    ssd: wear ? { usedPct: wear.usedPct, failing: wear.failing } : null,
    junkBytes,
    filevault: sec && sec.filevault.available ? sec.filevault.on : null,
    firewall: sec && sec.firewall.available ? sec.firewall.on : null,
    gatekeeper: sec && sec.gatekeeper.available ? sec.gatekeeper.on : null,
    xprotect: sec ? sec.xprotect.signatures : null,
    sip: onOff(sip.out, /status: enabled/i, /status: disabled/i),
    autoUpdate: onOff(auto.out, /turned on/i, /turned off/i),
    backupDisk: parseBackupDisk(dest.out),
    lastBackup: tm.ok ? parseLastBackup(tm.stdout) : null
  };
}

// ── judging ───────────────────────────────────────────────────────────────

const size = (b) => (b >= 100 * GB ? `${Math.round(b / GB)} GB` : b >= GB ? `${(b / GB).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);
const days = (n) => `${n} day${n === 1 ? '' : 's'}`;
const settings = (pane) => ({ label: 'Open Settings', url: `x-apple.systempreferences:${pane}` });
const PRIVACY = 'com.apple.settings.PrivacySecurity.extension';

// status: 'good' | 'look' (worth a look) | 'act' (deal with it) | 'unknown'
// 'info' = nothing to judge. Only 'look' and 'act' get a button that fixes.
function evaluate(r) {
  const item = (id, title, status, value, detail, fix = null) => ({ id, title, status, value, detail, fix });
  const notChecked = (id, title, detail, fix = null) => item(id, title, 'unknown', 'Not checked', detail, fix);
  const toggle = (id, title, on, good, bad, fix, badStatus = 'look') => (on === null || on === undefined
    ? notChecked(id, title, 'macOS did not answer.', fix)
    : on ? item(id, title, 'good', 'On', good) : item(id, title, badStatus, 'Off', bad, fix));

  const storage = [];
  if (r.disk) {
    const pct = Math.round((r.disk.freeBytes / r.disk.totalBytes) * 100);
    const roomy = pct >= 20 || r.disk.freeBytes >= 100 * GB;
    const status = roomy ? 'good' : pct >= 10 ? 'look' : 'act';
    storage.push(item('space', 'Free space', status, `${size(r.disk.freeBytes)} free`,
      `${pct}% of ${size(r.disk.totalBytes)} is free. ${{
        good: 'Plenty of room for updates and big files.',
        look: 'Getting full. Clearing some space keeps updates and apps running well.',
        act: 'Almost full. A Mac this full slows down, and updates can fail.'
      }[status]}`, roomy ? null : { label: 'See What Fills It', view: 'bubble' }));
  } else storage.push(notChecked('space', 'Free space', 'The disk size could not be read.'));

  if (r.junkBytes === null || r.junkBytes === undefined) {
    storage.push(item('junk', 'Junk files', 'info', 'Not scanned yet', 'Run a Cleanup scan to see how much junk there is.', { label: 'Go to Cleanup', view: 'cleanup' }));
  } else {
    const heavy = r.junkBytes >= 5 * GB;
    storage.push(item('junk', 'Junk files', heavy ? 'look' : 'good', size(r.junkBytes),
      heavy ? 'Caches and leftovers that are safe to remove, from your last scan.' : 'Little to clean, going by your last scan.',
      heavy ? { label: 'Go to Cleanup', view: 'cleanup' } : null));
  }

  const failing = (r.smart && /fail/i.test(r.smart)) || r.ssd?.failing;
  const lifeLeft = r.ssd ? Math.max(0, 100 - r.ssd.usedPct) : null;
  const wear = { label: 'See SSD Health', view: 'ssd' };
  if (!failing && lifeLeft !== null && lifeLeft <= 20) storage.push(item('drive', 'Drive health', 'look', `${lifeLeft}% life left`, 'The SSD has used up most of the wear it was built for. Keep a backup.', wear));
  else if (r.smart === 'Verified' && !failing) storage.push(item('drive', 'Drive health', 'good', 'Healthy', `The drive's own self-check reports no problem.${lifeLeft !== null ? ` ${lifeLeft}% of its life is left.` : ''}`));
  else if (failing) storage.push(item('drive', 'Drive health', 'act', 'Failing', 'The drive reports that it is failing. Back up your files now and have the Mac looked at.', settings('com.apple.Time-Machine-Settings.extension')));
  else storage.push(notChecked('drive', 'Drive health', 'The drive did not report its health.'));

  const power = [];
  const b = r.battery;
  if (!b) power.push(notChecked('battery', 'Battery', 'The battery could not be read.'));
  else if (!b.hasBattery) power.push(item('battery', 'Battery', 'info', 'No battery', 'This Mac runs on mains power, so there is nothing to check.'));
  else if (!b.condition && b.maxCapacityPct == null) power.push(notChecked('battery', 'Battery health', 'macOS did not report its condition.', settings('com.apple.Battery-Settings.extension')));
  else {
    const service = !!b.condition && b.condition !== 'Normal';
    const worn = b.maxCapacityPct != null && b.maxCapacityPct < 80;
    const cycles = b.cycleCount != null ? ` ${b.cycleCount} charge cycles so far.` : '';
    power.push(item('battery', 'Battery health', service ? 'act' : worn ? 'look' : 'good',
      b.maxCapacityPct != null ? `${b.maxCapacityPct}% of new` : service ? 'Needs service' : 'Normal',
      (service ? 'macOS recommends having the battery serviced.' : worn ? 'It holds clearly less than when it was new, so expect shorter time between charges.' : 'It holds its charge well.') + cycles,
      service || worn ? settings('com.apple.Battery-Settings.extension') : null));
  }

  const memory = [];
  const m = r.memory;
  const inUse = m ? `${memSize(m.usedBytes)} of ${memSize(m.totalBytes)} is in use${m.swapBytes ? `, with ${memSize(m.swapBytes)} moved to the disk` : ''}.` : '';
  const speed = { label: 'See What Uses It', view: 'speed' };
  if (r.pressure === 1) memory.push(item('memory', 'Memory', 'good', 'Enough', `Your apps have the memory they need. ${inUse}`.trim()));
  else if (r.pressure === 2) memory.push(item('memory', 'Memory', 'look', 'Tight', `Apps are asking for more memory than is free right now, which can slow things down. ${inUse}`.trim(), speed));
  else if (r.pressure === 4) memory.push(item('memory', 'Memory', 'act', 'Very low', `Memory has nearly run out, so the Mac will feel slow. Quit an app you don't need. ${inUse}`.trim(), speed));
  else memory.push(notChecked('memory', 'Memory', inUse || 'Memory could not be read.', speed));
  if (r.uptimeSeconds != null) {
    const up = Math.floor(r.uptimeSeconds / 86400);
    memory.push(up >= 14
      ? item('restart', 'Last restart', 'look', `${days(up)} ago`, 'A restart clears stuck memory and finishes updates. Use Restart in the Apple menu when it suits you.')
      : item('restart', 'Last restart', 'good', up < 1 ? 'Within a day' : `${days(up)} ago`, 'Restarted recently enough.'));
  }

  const security = [
    toggle('filevault', 'FileVault', r.filevault, 'If this Mac is lost or stolen, nobody can read your files.', 'If this Mac is lost or stolen, your files could be read. Turning it on encrypts the disk.', settings(`${PRIVACY}?FileVault`)),
    toggle('firewall', 'Firewall', r.firewall, 'Unwanted incoming connections are blocked.', 'Other devices on the same network can try to connect. Worth turning on if you use public Wi-Fi.', settings('com.apple.Network-Settings.extension?Firewall')),
    toggle('gatekeeper', 'Gatekeeper', r.gatekeeper, 'macOS checks apps before they open for the first time.', 'macOS is not checking new apps before they open.', settings(PRIVACY), 'act'),
    toggle('sip', 'System protection', r.sip, 'Apps cannot change the files macOS depends on (System Integrity Protection).', 'System Integrity Protection is off, so malware could change macOS itself. Turn it back on from macOS Recovery.', null, 'act'),
    r.xprotect
      ? item('xprotect', 'Malware protection', 'good', 'Active', `Apple's built-in protection (XProtect ${r.xprotect}) is present.`)
      : notChecked('xprotect', 'Malware protection', 'The XProtect version could not be read.')
  ];

  const tm = settings('com.apple.Time-Machine-Settings.extension');
  const upkeep = [toggle('updates', 'Update checks', r.autoUpdate, `macOS looks for updates by itself.${r.mac.os ? ` You have macOS ${r.mac.os}.` : ''}`, 'macOS is not looking for updates, so you could miss security fixes.', settings('com.apple.Software-Update-Settings.extension'))];
  if (r.backupDisk === false) upkeep.push(item('backup', 'Backup', 'look', 'Not set up', 'Time Machine has no backup disk. If the drive fails, files that exist only on this Mac are gone.', tm));
  else if (r.backupDisk === true) {
    const age = r.lastBackup ? Math.max(0, Math.floor((r.at - r.lastBackup) / 86400000)) : null;
    if (age === null) upkeep.push(notChecked('backup', 'Backup', 'Time Machine is set up, but the date of the last backup could not be read.', tm));
    else upkeep.push(item('backup', 'Backup', age > 10 ? 'look' : 'good', age < 1 ? 'Within a day' : `${days(age)} ago`,
      age > 10 ? 'The last Time Machine backup is getting old. Connect the backup disk.' : 'Time Machine has a recent backup.', age > 10 ? tm : null));
  } else upkeep.push(notChecked('backup', 'Backup', 'Time Machine did not answer.', tm));

  const sections = [
    { id: 'storage', title: 'Storage', items: storage },
    { id: 'battery', title: 'Battery', items: power },
    { id: 'memory', title: 'Memory & Speed', items: memory },
    { id: 'security', title: 'Security', items: security },
    { id: 'upkeep', title: 'Updates & Backup', items: upkeep }
  ];
  const all = sections.flatMap((s) => s.items);
  const count = (s) => all.filter((i) => i.status === s).length;
  const counts = { good: count('good'), look: count('look'), act: count('act'), unknown: count('unknown') };
  const need = counts.act + counts.look;
  const missed = counts.unknown ? ` ${counts.unknown} could not be checked.` : '';
  return {
    at: r.at,
    mac: r.mac,
    sections,
    counts,
    status: counts.act ? 'act' : counts.look ? 'look' : 'good',
    headline: need === 0 ? 'Your Mac is in good shape' : `${need} thing${need === 1 ? '' : 's'} to look at`,
    summary: `${counts.good} check${counts.good === 1 ? '' : 's'} came out fine.${counts.act ? ` ${counts.act} should be dealt with soon.` : ''}${missed}`
  };
}

// ── PDF ───────────────────────────────────────────────────────────────────

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STATUS_TEXT = { good: 'Good', look: 'Worth a look', act: 'Needs action', unknown: 'Not checked', info: 'Info' };

// t turns a text into the language of the app.
function reportHtml(rep, appVersion, t = (s) => s) {
  const tx = (s) => esc(t(String(s)));
  const when = new Date(rep.at).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const mac = [rep.mac.model, rep.mac.chip, rep.mac.os && `macOS ${rep.mac.os}`].filter(Boolean).join(' · ');
  return `<!DOCTYPE html><html lang="${t('Info') === 'Info' ? 'en' : 'bn'}"><head><meta charset="utf-8"><title>LcinoCare Checkup Report</title><style>
  * { box-sizing: border-box; margin: 0; }
  body { font: 11px/1.45 -apple-system, system-ui, sans-serif; color: #1d1d1f; -webkit-print-color-adjust: exact; }
  header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #c81d8a; padding-bottom: 10px; }
  .brand { font-size: 19px; font-weight: 800; } .brand i { font-style: normal; color: #c81d8a; }
  .meta { text-align: right; color: #6e6e73; }
  h1 { font-size: 21px; margin-top: 16px; } .sum { color: #55555a; margin: 2px 0 6px; font-size: 12px; }
  section { break-inside: avoid; margin-top: 13px; }
  h2 { font-size: 12.5px; margin-bottom: 3px; }
  .row { display: grid; grid-template-columns: 92px 118px 1fr; gap: 12px; padding: 6px 0; border-top: 1px solid #e5e5ea; }
  .st { font-weight: 700; } .good { color: #1c7c38; } .look { color: #a85b00; } .act { color: #c4221a; } .unknown, .info { color: #6e6e73; }
  .row b { display: block; } .row span { color: #55555a; }
  footer { margin-top: 16px; color: #8e8e93; font-size: 9.5px; }
</style></head><body>
<header><div class="brand">Lcino<i>Care</i></div><div class="meta">${tx('Checkup Report')}<br>${tx(when)}<br>${esc(mac)}</div></header>
<h1>${tx(rep.headline)}</h1><p class="sum">${tx(rep.summary)}</p>
${rep.sections.map((s) => `<section><h2>${tx(s.title)}</h2>${s.items.map((i) => `<div class="row"><div class="st ${i.status}">${tx(STATUS_TEXT[i.status])}</div><div><b>${tx(i.title)}</b><span>${tx(i.value)}</span></div><span>${tx(i.detail)}</span></div>`).join('')}</section>`).join('\n')}
<footer>${tx(`Made on this Mac by LcinoCare ${appVersion}. It shows the state at the time above; nothing was changed or sent anywhere.`)}</footer>
</body></html>`;
}

module.exports = { collect, driveHealth, evaluate, reportHtml, parseBackupDisk, parseLastBackup };
