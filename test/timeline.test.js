'use strict';

// Health Timeline: the daily note, the forecast and the list of events.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const t = require('../src/main/timeline');
const daily = require('../src/main/daily');

const GB = 1073741824;
const temp = (ctx) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcino-tl-'));
  ctx.after(() => fs.rmSync(dir, { recursive: true }));
  return dir;
};
const at = (d, h) => new Date(2026, 11, d, h).getTime();
const disk = (free) => ({ totalBytes: 200 * GB, freeBytes: free * GB });
const heat = (dir, list) => fs.writeFileSync(path.join(dir, 'heat-history.json'), JSON.stringify(list));

test('a day keeps its latest free space and its hottest moment', async (ctx) => {
  const dir = temp(ctx);
  heat(dir, [{ at: at(1, 8), chip: 80, slowed: 1 }, { at: at(1, 9), chip: 50, slowed: 0 }]);
  await t.note(dir, at(1, 10), disk(50));
  heat(dir, [{ at: at(1, 12), chip: 60, slowed: 0 }]); // the 80 has dropped out of the 24 hours
  const [day] = await t.note(dir, at(1, 13), disk(40));
  assert.deepEqual([day.day, day.free / GB, day.hot, day.slow], ['2026-12-01', 40, 80, true]);
});

test('an evening peak still reaches the day it belongs to', async (ctx) => {
  const dir = temp(ctx);
  await t.note(dir, at(1, 10), disk(50));
  heat(dir, [{ at: at(1, 23), chip: 91, slowed: 0 }, { at: at(2, 7), chip: 40, slowed: 0 }]);
  const list = await t.note(dir, at(2, 8), disk(45));
  assert.deepEqual(list.map((d) => [d.day, d.free / GB, d.hot]), [['2026-12-01', 50, 91], ['2026-12-02', 45, 40]]);
});

const run = (frees) => frees.map((f, i) => ({ day: daily.dayOf(new Date(2026, 10, 1 + i, 12).getTime()), free: f * GB, total: 200 * GB }));

test('the forecast speaks up only when free space shrinks steadily', () => {
  assert.equal(t.daysToFull(run([50, 48, 46, 44, 42, 40, 38, 36])), 18);
  assert.equal(t.daysToFull(run([50, 48, 46, 44, 42, 40])), null); // under a week
  assert.equal(t.daysToFull(run([30, 32, 34, 36, 38, 40, 42])), null); // growing
  assert.equal(t.daysToFull(run([40, 40, 40, 40, 40, 40, 40])), null); // the same
  assert.equal(t.daysToFull(run([40, 30, 45, 28, 44, 31, 39, 35])), null); // up and down
  assert.equal(t.daysToFull(run([100, 99.99, 99.98, 99.97, 99.96, 99.95, 99.94])), null); // years away
});

test('events are newest first, with macOS updates in between', () => {
  const list = t.events([{ at: '2026-11-03T10:00:00Z', kind: 'clean', count: 2, freedBytes: 5, paths: ['/x'] }, { at: 'broken', kind: 'clean' }],
    [{ day: '2026-11-01', os: '27.2' }, { day: '2026-11-02', os: null }, { day: '2026-11-04', os: '27.2' }, { day: '2026-11-05', os: '27.3' }]);
  assert.deepEqual(list.map((e) => [e.kind, e.bytes]), [['macos', 0], ['clean', 5]]);
  assert.ok(!('paths' in list[1]));
});

test('this Mac answers for real, also with a damaged file', async (ctx) => {
  const dir = temp(ctx);
  fs.writeFileSync(path.join(dir, 'timeline.json'), '{');
  const r = await t.get(dir);
  assert.ok(r.ok && r.days.length === 1 && r.days[0].free > 0);
  assert.deepEqual([r.events, r.writes, r.battery], [[], [], []]);
});
