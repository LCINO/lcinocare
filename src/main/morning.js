'use strict';

// LcinoCare — Morning Report: what piled up on the Mac, in one short note and
// one page. It only reads and adds up. Cleaning goes through the usual cleaner,
// after the user's own click.

const fs = require('fs');
const path = require('path');
const daily = require('./daily');

const FILE = 'morning.json';
const HISTORY = 'morning-history.json';
const INSTALLER = /\.(dmg|pkg|iso)$/i;

const JUNK_WORTH = 500e6; // less than this is not worth a note
const TRASH_WORTH = 1e9;

const size = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);
const sum = (list) => list.reduce((s, x) => s + (x.sizeBytes || 0), 0);

// What a finished scan says. `attention` is the list of things to look at.
function summarize(scan, attention = []) {
  const installers = scan.largeFiles.filter((f) => INSTALLER.test(f.path));
  return {
    junkBytes: scan.safeBytes,
    installers: installers.map((f) => f.path),
    installerBytes: sum(installers),
    trashBytes: scan.trash ? scan.trash.sizeBytes : 0,
    freeBytes: scan.disk ? scan.disk.freeBytes : null,
    attention
  };
}

// Checkup rows that need a look. Junk has its own place in the report.
function fromCheckup(report) {
  const rows = report.sections.flatMap((s) => s.items).filter((i) => i.id !== 'junk');
  return {
    attention: rows.filter((i) => i.status === 'look' || i.status === 'act'),
    fine: rows.filter((i) => i.status === 'good')
  };
}

const worthTelling = (s) => s.junkBytes >= JUNK_WORTH || s.installers.length > 0
  || s.trashBytes >= TRASH_WORTH || s.attention.length > 0;

// The notification. Short: macOS shows about two lines.
function message(s) {
  const parts = [];
  if (s.junkBytes >= JUNK_WORTH) parts.push(`${size(s.junkBytes)} of junk`);
  if (s.installers.length) parts.push(`${s.installers.length} installer file${s.installers.length === 1 ? '' : 's'} (${size(s.installerBytes)})`);
  if (s.trashBytes >= TRASH_WORTH) parts.push(`${size(s.trashBytes)} in the Trash`);
  if (s.attention.length) parts.push(`${s.attention.length} thing${s.attention.length === 1 ? '' : 's'} to look at`);
  return { title: 'Good morning — your Mac report is ready', body: `${parts.join(' · ')}. Click to see it.` };
}

// ── what is remembered ───────────────────────────────────────────────────

function load(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8')) || {}; } catch { return {}; }
}
function save(dir, state) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, FILE), JSON.stringify(state));
  } catch { /* the report still works without the note */ }
}

// A note was sent and not opened yet. The click may arrive after the process
// that sent it has quit, so the next start looks here.
const setWaiting = (dir, on, now = Date.now()) => save(dir, { waiting: on ? daily.dayOf(now) : null });
const isWaiting = (dir, now = Date.now()) => load(dir).waiting === daily.dayOf(now);

// Notes today's junk and returns how it moved since the last day noted.
function since(dir, junkBytes, now = Date.now()) {
  const list = daily.read(dir, HISTORY, (h) => Number.isFinite(h.junk));
  const before = list.filter((h) => h.day < daily.dayOf(now)).at(-1);
  daily.note(dir, HISTORY, list, { junk: junkBytes }, now);
  return before ? { day: before.day, bytes: junkBytes - before.junk } : null;
}

module.exports = { summarize, fromCheckup, worthTelling, message, setWaiting, isWaiting, since, INSTALLER };
