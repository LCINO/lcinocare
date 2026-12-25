'use strict';

// LcinoCare — runs one of our own small helpers (src/native). The packaged app
// has them in Resources/native, a checkout in build/native. An empty answer
// means it is missing or failed.

const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const DIRS = [process.resourcesPath && path.join(process.resourcesPath, 'native'), path.join(__dirname, '..', '..', 'build', 'native')].filter(Boolean);

module.exports = function native(name, args = []) {
  const cmd = DIRS.map((d) => path.join(d, name)).find((p) => fs.existsSync(p));
  return new Promise((resolve) => {
    if (!cmd) return resolve('');
    execFile(cmd, args, { timeout: 15000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => resolve(err ? '' : String(stdout)));
  });
};
