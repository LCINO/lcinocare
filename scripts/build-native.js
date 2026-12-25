'use strict';

// Builds the small SSD helper (src/native) with Apple's own compiler. Runs
// before the tests, `npm start` and every packaging.

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const from = path.join(root, 'src', 'native', 'ssd-health.c');
const to = path.join(root, 'build', 'native', 'ssd-health');

function build() {
  if (fs.existsSync(to) && fs.statSync(to).mtimeMs > fs.statSync(from).mtimeMs) return;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  execFileSync('/usr/bin/clang', ['-Wall', '-Wextra', '-Werror', '-Os', '-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=12.0',
    '-framework', 'IOKit', '-framework', 'CoreFoundation', '-o', to, from], { stdio: 'inherit' });
}

exports.default = async () => build(); // electron-builder's beforePack
if (require.main === module) build();
