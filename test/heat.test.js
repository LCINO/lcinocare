'use strict';

// Heat Check: reading the sensors, the verdicts and the 24-hour line.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const h = require('../src/main/heat');

const raw = (over = {}) => JSON.stringify({ chip: 35.9, slowed: 0, watts: 5.6, fanCount: 1, fans: [{ rpm: 1000, max: 4900 }], ...over });

test('sensors that are missing stay unknown', () => {
  assert.deepEqual(h.parse(raw()), { chip: 35.9, slowed: 0, watts: 5.6, fans: [{ rpm: 1000, max: 4900 }] });
  assert.equal(h.parse(raw({ chip: 0 })).chip, null);
  assert.equal(h.parse(raw({ slowed: -1 })).slowed, null);
  assert.equal(h.parse(raw({ watts: -1 })).watts, null);
  assert.equal(h.parse(raw({ fanCount: -1, fans: [] })).fans, null);
  assert.deepEqual(h.parse(raw({ fanCount: 0, fans: [] })).fans, []);
  for (const out of ['', 'x', raw({ chip: 0, slowed: -1 })]) assert.equal(h.parse(out), null);
});

test('each reading is judged at the right limit', () => {
  const get = (id, over) => h.advise({ ...h.parse(raw()), ...over }).find((a) => a.id === id);
  const status = (id, over) => get(id, over).status;
  assert.ok(h.advise(h.parse(raw())).every((a) => a.status === 'good'));
  assert.deepEqual([1, 2, 3, 4].map((slowed) => status('speed', { slowed })), ['look', 'act', 'act', 'act']);
  assert.equal(status('speed', { slowed: null }), 'info'); // unknown is never good
  assert.equal(status('chip', { chip: 94 }), 'good');
  assert.equal(status('chip', { chip: 95 }), 'look');
  assert.equal(status('chip', { chip: null }), 'info');
  assert.equal(status('fan', { fans: [{ rpm: 1000, max: 4900 }, { rpm: 4500, max: 4900 }] }), 'look'); // the busiest fan counts
  assert.equal(status('fan', { fans: [{ rpm: 0, max: 4900 }] }), 'good');
  assert.equal(status('fan', { chip: 99, fans: [{ rpm: 0, max: 4900 }] }), 'act');
  assert.equal(get('fan', { fans: [] }).value, 'No fan');
  assert.equal(status('fan', { fans: null }), 'info');
});

test('one reading per 5 minutes, for 24 hours, and a damaged file is no problem', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcino-heat-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const T = 1800000000000;
  const r = h.parse(raw());
  h.note(dir, r, T);
  assert.equal(h.note(dir, r, T + 60000).length, 1);
  assert.equal(h.note(dir, { ...r, slowed: 2 }, T + h.EVERY).length, 2);
  assert.equal(h.note(dir, { ...r, chip: null }, T + 3 * h.EVERY).length, 2);
  assert.deepEqual(h.readHistory(dir, T + 86400000).map((x) => x.slowed), [2]);
  fs.writeFileSync(path.join(dir, 'heat-history.json'), '[{');
  assert.equal(h.note(dir, r, T).length, 1);
});

test('this Mac answers for real', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcino-heat-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const s = await h.status(dir);
  if (!s.ok) return t.skip('this Mac keeps its sensors to itself');
  assert.equal(s.advice.length, 3);
  assert.ok(s.chip === null || (s.chip > 5 && s.chip < 125));
});
