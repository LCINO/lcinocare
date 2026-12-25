'use strict';

// LcinoCare — light, dark, or whatever macOS uses. The choice is kept in
// appearance.json and applied through nativeTheme, so every window, menu and
// dialog follows it.

const fs = require('fs');
const path = require('path');

const MODES = ['light', 'dark', 'system'];
const file = (dir) => path.join(dir, 'appearance.json');

function read(dir) {
  try {
    const { mode } = JSON.parse(fs.readFileSync(file(dir), 'utf8'));
    return MODES.includes(mode) ? mode : 'system';
  } catch { return 'system'; }
}

function write(dir, mode) {
  if (!MODES.includes(mode)) return false;
  try { fs.writeFileSync(file(dir), JSON.stringify({ mode })); return true; } catch { return false; }
}

module.exports = { MODES, read, write };
