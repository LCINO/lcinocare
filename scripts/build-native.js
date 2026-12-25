'use strict';

// Builds the small helpers in src/native with Apple's own compiler. Runs
// before the tests, `npm start` and every packaging.

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const from = path.join(__dirname, '..', 'src', 'native');
const to = path.join(__dirname, '..', 'build', 'native');

function build() {
  fs.mkdirSync(to, { recursive: true });
  for (const file of fs.readdirSync(from).filter((f) => /\.[cm]$/.test(f))) {
    const src = path.join(from, file);
    const out = path.join(to, path.parse(file).name);
    if (fs.existsSync(out) && fs.statSync(out).mtimeMs > fs.statSync(src).mtimeMs) continue;
    execFileSync('/usr/bin/clang', ['-Wall', '-Wextra', '-Werror', '-Wno-four-char-constants', '-Os', '-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=12.0',
      ...(file.endsWith('.m') ? ['-fobjc-arc', '-framework', 'AppKit', '-framework', 'ApplicationServices'] : ['-framework', 'IOKit', '-framework', 'CoreFoundation']), '-o', out, src], { stdio: 'inherit' });
  }
}

exports.default = async () => build(); // electron-builder's beforePack
if (require.main === module) build();
