'use strict';

// The CPU number must not depend on how many pages ask for it at once.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const health = require('../src/main/health');

const core = (user, idle) => ({ times: { user, nice: 0, sys: 0, idle, irq: 0 } });

test('busy share is worked out over all cores', () => {
  assert.equal(health.busyPct([core(0, 0), core(0, 0)], [core(50, 50), core(0, 100)]), 25);
  assert.equal(health.busyPct([core(5, 5)], [core(5, 5)]), 0); // no time passed
  assert.equal(health.busyPct([], [core(5, 5)]), 0);
});

test('questions close together share one real measurement', async (ctx) => {
  let t = 1e6, looks = 0;
  ctx.mock.method(Date, 'now', () => t);
  ctx.mock.method(os, 'cpus', () => { looks += 1; return [core(looks * 10, looks * 90)]; });
  const [a, b] = await Promise.all([health.cpuPercent(), health.cpuPercent()]);
  assert.deepEqual([a, b, looks], [10, 10, 2]);
  t += 200;
  assert.equal(await health.cpuPercent(), 10);
  assert.equal(looks, 2);
  t += 3000; // the regular 3-second look measures from the last one
  await health.cpuPercent();
  assert.equal(looks, 3);
  t += 3600000; // after an hour closed: fresh, not the average of the hour
  await health.cpuPercent();
  assert.equal(looks, 5);
});
