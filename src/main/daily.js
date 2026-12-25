'use strict';

// LcinoCare — one small note a day (battery health, SSD wear), kept in
// LcinoCare's own folder so a page can show how a value changes.

const fs = require('fs');
const path = require('path');

const KEEP_DAYS = 1100; // about three years

const dayOf = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// midnight at the start of a noted day
const dayMs = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };

function read(dir, file, valid) {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    return Array.isArray(list) ? list.filter((h) => h && /^\d{4}-\d\d-\d\d$/.test(h.day) && valid(h)) : [];
  } catch { return []; }
}

// A later reading on the same day replaces the earlier one.
function note(dir, file, list, values, now = Date.now()) {
  const entry = { day: dayOf(now), ...values };
  const last = list.at(-1);
  if (last && JSON.stringify(last) === JSON.stringify(entry)) return list;
  const next = [...list.filter((h) => h.day !== entry.day), entry].sort((a, b) => (a.day < b.day ? -1 : 1)).slice(-KEEP_DAYS);
  const to = path.join(dir, file);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${to}.tmp`, JSON.stringify(next));
    fs.renameSync(`${to}.tmp`, to);
  } catch { /* the page still works without the note */ }
  return next;
}

module.exports = { read, note, dayOf, dayMs };
