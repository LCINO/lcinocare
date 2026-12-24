'use strict';

// LcinoCare — real maintenance tasks, straight from the macOS toolbox.
// Every task here runs a genuine system mechanism; tasks that need
// administrator rights go through osascript's admin prompt (the same dialog
// you get when an installer asks for a password). Nothing is simulated —
// if a task fails, the app says so.

const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findRunningApps } = require('./cleaner');
const { isBlocked } = require('./permissions');

function run(cmd, args, timeout = 60000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout }, (err, stdout, stderr) => {
      resolve({ err: err ? String(err.message || err) : null, stdout: (stdout || '').trim(), stderr: (stderr || '').trim() });
    });
  });
}

// Run a shell line with administrator privileges via the macOS auth dialog.
function runAdmin(shellLine, timeout = 120000) {
  return new Promise((resolve) => {
    const script = `do shell script ${JSON.stringify(shellLine)} with administrator privileges`;
    execFile('osascript', ['-e', script], { timeout }, (err, stdout, stderr) => {
      resolve({ err: err ? String(err.message || err) : null, stdout: (stdout || '').trim(), stderr: (stderr || '').trim() });
    });
  });
}

// Compact Mail's message database (~/Library/Mail/V10/MailData/Envelope Index).
async function compactMail({ mailDir = path.join(os.homedir(), 'Library', 'Mail'), mailRunning = null } = {}) {
  if (await isBlocked(mailDir)) return { ok: false, reason: 'macOS is guarding Mail’s data. Allow LcinoCare under System Settings → Privacy & Security → Full Disk Access.' };
  const running = mailRunning === null ? (await findRunningApps(['Mail'])).length > 0 : mailRunning;
  if (running) return { ok: false, reason: 'Mail is running. Quit it first.' };
  const versions = await fs.promises.readdir(mailDir).catch(() => []);
  const databases = versions.filter((v) => /^V\d+$/.test(v))
    .map((v) => path.join(mailDir, v, 'MailData', 'Envelope Index'))
    .filter((p) => fs.existsSync(p)); // sqlite3 would create a missing file
  if (!databases.length) return { ok: false, reason: 'No Mail database found (Mail may not be set up on this Mac).' };
  let done = 0;
  let lastErr = null;
  for (const db of databases) {
    // No shell here: the path goes to sqlite3 as it is, spaces included.
    const r = await run('/usr/bin/sqlite3', [db, 'vacuum;'], 120000);
    if (r.err) lastErr = r.stderr || r.err; else done += 1;
  }
  if (!done) return { ok: false, reason: lastErr };
  return { ok: true, detail: `${done} Mail database${done === 1 ? '' : 's'} compacted.` };
}

const PERIODIC = '/usr/sbin/periodic';

const TASKS = [
  {
    id: 'flush-dns',
    label: 'Flush DNS Cache',
    needsAdmin: true,
    description: 'Clears the local DNS lookup cache. Speeds up name resolution after network or hosts changes.',
    run: async () => {
      const a = await run('dscacheutil', ['-flushcache']);
      const b = await runAdmin('killall -HUP mDNSResponder');
      if (a.err && b.err) return { ok: false, reason: b.err || a.err };
      return { ok: true, detail: 'DNS cache flushed.' };
    }
  },
  {
    id: 'free-ram',
    label: 'Free Up RAM',
    needsAdmin: true,
    description: 'Asks macOS to purge inactive memory and purgeable disk caches (the `purge` command).',
    run: async () => {
      const r = await runAdmin('purge');
      return r.err ? { ok: false, reason: r.err } : { ok: true, detail: 'Inactive memory purged.' };
    }
  },
  {
    id: 'maintenance-scripts',
    label: 'Run Maintenance Scripts',
    needsAdmin: true,
    description: 'Runs macOS\'s own daily, weekly, and monthly housekeeping scripts (/etc/periodic).',
    available: () => fs.existsSync(PERIODIC), // newer macOS versions no longer ship it
    run: async () => {
      const r = await runAdmin(`${PERIODIC} daily weekly monthly`, 300000);
      return r.err ? { ok: false, reason: r.err } : { ok: true, detail: 'Daily, weekly and monthly scripts completed.' };
    }
  },
  {
    id: 'reindex-spotlight',
    label: 'Reindex Spotlight',
    needsAdmin: true,
    description: 'Erases and rebuilds the Spotlight index on the startup volume. Search may take a little while to rebuild afterwards.',
    run: async () => {
      const r = await runAdmin('mdutil -E /', 180000);
      return r.err ? { ok: false, reason: r.err } : { ok: true, detail: 'Spotlight reindex started.' };
    }
  },
  {
    id: 'speed-up-mail',
    label: 'Speed Up Mail',
    needsAdmin: false,
    description: 'Compacts (vacuums) Mail\'s local message database so it loads faster. Quit Mail first — LcinoCare will check.',
    requiresAppQuit: ['Mail'],
    run: () => compactMail()
  },
  {
    id: 'verify-disk',
    label: 'Verify Startup Disk',
    needsAdmin: false,
    description: 'Read-only integrity check of the startup volume\'s file system.',
    run: async () => {
      const r = await run('diskutil', ['verifyVolume', '/'], 180000);
      const out = `${r.stdout} ${r.stderr}`;
      if (r.err) return { ok: false, reason: r.err };
      if (/appears to be OK/i.test(out)) return { ok: true, detail: 'Startup disk appears to be OK.' };
      if (/invalid|corrupt|repair/i.test(out)) return { ok: true, detail: 'Issues detected — run First Aid from Disk Utility to repair.' };
      return { ok: true, detail: out.slice(0, 220) || 'Verification finished.' };
    }
  }
];

// The tasks this version of macOS can actually run.
const available = () => TASKS.filter((t) => !t.available || t.available());

module.exports = { TASKS, available, compactMail };
