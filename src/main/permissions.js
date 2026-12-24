'use strict';

// LcinoCare — Full Disk Access check.
// macOS guards a few home folders. Without Full Disk Access, opening them
// fails with EPERM, while `du` still prints a size of 0 for them, so sizes
// alone can't tell "empty" from "blocked". Opening one is the reliable test.
// These folders never raise a permission dialog; macOS just refuses.

const fsp = require('fs/promises');
const os = require('os');
const path = require('path');

const GUARDED = ['.Trash', 'Library/Safari', 'Library/Mail', 'Library/Messages'];

async function isBlocked(dir, readdir = fsp.readdir) {
  try { await readdir(dir); return false; } catch (err) { return !!err && err.code === 'EPERM'; }
}

// The guarded home folders macOS refuses to open. Folders that don't exist
// (or fail for another reason) are not counted.
async function blockedFolders({ home = os.homedir(), readdir } = {}) {
  const dirs = GUARDED.map((d) => path.join(home, d));
  const blocked = await Promise.all(dirs.map((d) => isBlocked(d, readdir)));
  return dirs.filter((_, i) => blocked[i]);
}

module.exports = { blockedFolders, isBlocked };
