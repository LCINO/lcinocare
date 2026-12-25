'use strict';

// LcinoCare — disk space and sizes, counted the way macOS counts them, so our
// numbers match System Settings and Finder: 1 GB is 1,000,000,000 bytes, and
// free space includes what macOS clears by itself when it is needed. Memory is
// the exception: macOS counts that in steps of 1024 (a "16 GB" Mac).

const { execFile } = require('child_process');
const native = require('./native');

const DATA = '/System/Volumes/Data';

const df = (at) => new Promise((resolve) => {
  execFile('/bin/df', ['-k', at], { timeout: 15000 }, (err, out) => {
    const cols = err ? [] : String(out).trim().split('\n').pop().match(/\s(\d+)\s+(\d+)\s+(\d+)\s+\d+%/) || [];
    resolve(cols.length ? [cols[1] * 1024, cols[3] * 1024] : null);
  });
});

function shape(pair) {
  const [totalBytes, freeBytes] = pair || [0, 0];
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  return {
    totalBytes, freeBytes, usedBytes,
    usedPct: totalBytes ? Math.round((usedBytes / totalBytes) * 100) : 0,
    freePct: totalBytes ? freeBytes / totalBytes : 0
  };
}

async function disk(at = DATA, ask = native) {
  const m = /^(\d+) (\d+)$/.exec((await ask('space', [at])).trim());
  return shape(m && Number(m[1]) > 0 ? [Number(m[1]), Number(m[2])] : await df(at));
}

const text = (step) => (b) => {
  if (b >= step ** 4) return `${(b / step ** 4).toFixed(1)} TB`;
  if (b >= step ** 3) return `${(b / step ** 3).toFixed(1)} GB`;
  if (b >= step ** 2) return `${(b / step ** 2).toFixed(0)} MB`;
  return `${(b / step).toFixed(0)} KB`;
};

module.exports = { disk, size: text(1000), memSize: text(1024) };
