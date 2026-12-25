'use strict';

// LcinoCare — Email Cleanup: what email apps leave on this Mac.
//   copy     copies Mail made when an attachment was opened
//   changed  such a copy that was edited after it was opened
//   cache    made again by the email app
//   info     the emails themselves, only measured
// The emails (~/Library/Mail and the like) are never touched: an email that is
// not on a server any more exists only there.

const { execFile } = require('child_process');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const ignore = require('./ignore');
const { isProtected } = require('./cleaner');
const { duSize } = require('./scanner');

const DAY = 864e5;
const SMALL = 1048576;
const EDITED_AFTER = 120000; // Mail is still writing the file in its first moments
const COPIES = ['Containers/com.apple.mail/Data/Library/Mail Downloads', 'Mail Downloads'];
const BINS = /^(Deleted (Messages|Items)|Trash|Bin|Junk( E-?mail)?|Spam)( \(.*\))?\.mbox$/i;

const run = (cmd, args) => new Promise((resolve) => {
  execFile(cmd, args, { timeout: 90000, maxBuffer: 64 * 1048576 }, (err, out) => resolve(String(out || '')));
});
const isRefused = (err) => !!err && (err.code === 'EPERM' || err.code === 'EACCES');
const day = (ms) => new Date(ms).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
const gb = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);

// Mail puts each opened attachment in a folder of its own. The folder goes as
// a whole, so no empty ones stay behind.
async function openedCopies(root, now) {
  const out = [];
  for (const e of await fsp.readdir(root, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.isSymbolicLink()) continue;
    const p = path.join(root, e.name);
    const st = await fsp.stat(p).catch(() => null);
    if (!st) continue;
    let names = [e.name];
    let newest = st.mtimeMs;
    if (e.isDirectory()) {
      const inside = (await fsp.readdir(p, { recursive: true, withFileTypes: true }).catch(() => [])).filter((x) => !x.isDirectory() && x.name !== '.DS_Store');
      if (!inside.length) continue;
      const stats = await Promise.all(inside.map((x) => fsp.stat(path.join(x.parentPath || x.path, x.name)).catch(() => null)));
      names = inside.map((x) => x.name);
      newest = Math.max(...stats.map((s) => (s ? s.mtimeMs : now))); // not readable: treat as in use
    }
    if (now - Math.max(newest, st.birthtimeMs) < DAY) continue; // may still be open
    out.push({ path: p, name: names.length > 1 ? `${names[0]} and ${names.length - 1} more` : names[0], at: st.birthtimeMs, newest, changed: newest - st.birthtimeMs > EDITED_AFTER });
  }
  return out;
}

async function sumOf(paths) {
  let kb = 0;
  for (let i = 0; i < paths.length; i += 400) {
    for (const line of (await run('/usr/bin/du', ['-sk', ...paths.slice(i, i + 400)])).split('\n')) kb += parseInt(line, 10) || 0;
  }
  return kb * 1024;
}

// How much of Mail's own store is attachments, and how much deleted or junk email.
async function mailStore(root) {
  const dirs = (await run('/usr/bin/find', [root, '-type', 'd', '(', '-name', 'Attachments', '-prune', '-o', '-name', '*.mbox', ')', '-print'])).split('\n').filter(Boolean);
  const bins = dirs.filter((d) => BINS.test(path.basename(d)));
  const [total, attachments, binned] = await Promise.all([
    duSize(root, { timeoutMs: 90000 }),
    sumOf(dirs.filter((d) => path.basename(d) === 'Attachments')),
    sumOf(bins.filter((d) => !bins.some((o) => o !== d && d.startsWith(o + path.sep))))
  ]);
  return { total: total || 0, attachments, binned };
}

async function scan({ home = os.homedir(), now = Date.now() } = {}) {
  const lib = path.join(home, 'Library');
  const items = [];
  let blocked = false;
  const file = (p, sizeBytes, app) => ({ path: p, sizeBytes, processNames: [app], appDisplayName: app });

  let copies = [];
  for (const dir of COPIES) {
    try { copies.push(...await openedCopies(path.join(lib, dir), now)); } catch (err) { blocked = blocked || isRefused(err); }
  }
  copies = copies.filter((c) => !ignore.touches(c.path) && !isProtected(c.path));
  for (const c of copies) c.sizeBytes = (await duSize(c.path)) || 0;
  const small = [];
  for (const c of copies) {
    if (!c.changed && c.sizeBytes < SMALL) { small.push(c); continue; }
    items.push({
      id: c.path, app: 'Mail', kind: c.changed ? 'changed' : 'copy', label: c.name, sizeBytes: c.sizeBytes, reveal: c.path, files: [file(c.path, c.sizeBytes, 'Mail')],
      where: c.changed ? `Opened ${day(c.at)} · changed ${day(c.newest)}` : `Opened ${day(c.at)}`,
      note: c.changed ? 'Your changes are in this copy, not in the email.' : 'The email still has its own attachment, unless you deleted that email.'
    });
  }
  if (small.length) {
    items.push({
      id: 'mail#small', app: 'Mail', kind: 'copy', label: small.length === 1 ? small[0].name : 'Small attachments', where: 'Under 1 MB each',
      note: 'The emails still have their own attachments, unless you deleted those emails.', sizeBytes: small.reduce((s, c) => s + c.sizeBytes, 0),
      reveal: small[0].path, files: small.map((c) => file(c.path, c.sizeBytes, 'Mail'))
    });
  }

  const birdCache = path.join(lib, 'Caches', 'Thunderbird');
  const birdBytes = ignore.touches(birdCache) || isProtected(birdCache) ? 0 : (await duSize(birdCache)) || 0;
  if (birdBytes >= SMALL) items.push({ id: birdCache, app: 'Thunderbird', kind: 'cache', label: 'Thunderbird cache', where: '~/Library/Caches/Thunderbird', note: 'Your emails and settings stay.', sizeBytes: birdBytes, reveal: birdCache, files: [file(birdCache, birdBytes, 'Thunderbird')] });

  const mail = path.join(lib, 'Mail');
  const canOpen = await fsp.readdir(mail).then(() => true, (err) => { blocked = blocked || isRefused(err); return false; });
  if (canOpen) {
    const { total, attachments, binned } = await mailStore(mail);
    if (total >= SMALL) {
      items.push({
        id: 'mail#store', app: 'Mail', kind: 'info', label: 'Emails in Mail', sizeBytes: total, reveal: null, files: [],
        where: [attachments >= SMALL && `Attachments ${gb(attachments)}`, binned >= SMALL && `deleted and junk email ${gb(binned)}`].filter(Boolean).join(' · ') || 'Mostly text',
        note: `${binned >= SMALL ? 'In Mail, open the Mailbox menu to erase deleted and junk email. ' : ''}To keep fewer attachments on this Mac, open Settings in Mail, then Accounts, and change Download Attachments.`
      });
    }
  }
  for (const [app, dir, note] of [
    ['Outlook', 'Group Containers/UBF8T346G9.Office/Outlook', 'Outlook decides what it keeps here. Empty Deleted Items and Junk in Outlook first.'],
    ['Thunderbird', 'Application Support/Thunderbird/Profiles', 'In Thunderbird, empty the Trash, then use Compact Folders in the File menu.']
  ]) {
    const sizeBytes = (await duSize(path.join(lib, dir)).catch(() => 0)) || 0;
    if (sizeBytes >= SMALL) items.push({ id: `${app}#store`, app, kind: 'info', label: `Emails in ${app}`, where: 'With their attachments', note, sizeBytes, reveal: null, files: [] });
  }

  items.sort((a, b) => b.sizeBytes - a.sizeBytes || a.label.localeCompare(b.label));
  return { ok: true, items, blocked, totalBytes: items.filter((i) => i.files.length).reduce((s, i) => s + i.sizeBytes, 0) };
}

module.exports = { scan };
