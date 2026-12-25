'use strict';

// LcinoCare — afterSign notarization hook (electron-builder).
// Notarization runs ONLY when credentials are present in the environment,
// so unsigned/local builds never fail. Set these before `npm run dist`:
//   export APPLE_ID="your@apple.id"
//   export APPLE_APP_SPECIFIC_PASSWORD="xxxx-xxxx-xxxx-xxxx"  (appleid.apple.com → App-Specific Passwords)
//   export APPLE_TEAM_ID="XXXXXXXXXX"
// (Alternative: `xcrun notarytool store-credentials lcino-notary` once, and
//  set APPLE_KEYCHAIN_PROFILE=lcino-notary instead.)

const { execFileSync, spawnSync } = require('child_process');
const path = require('path');

exports.default = async function notarizing(context) {
  const { electronPlatformName, appOutDir } = context;
  if (electronPlatformName !== 'darwin') return;

  const appName = context.packager.appInfo.productFilename;
  const appPath = `${appOutDir}/${appName}.app`;

  // Without a Developer ID, electron-builder leaves Electron's bare linker
  // signature, which names the app "Electron" and seals nothing; macOS then
  // refuses its notifications. An ad-hoc signature is free and fixes that. It
  // does not replace a Developer ID: Gatekeeper still warns on other Macs.
  // macOS ties permissions such as Full Disk Access to the signature, and an
  // ad-hoc one changes with every build. LCINO_SIGN_IDENTITY names a certificate
  // in this Mac's keychain that keeps them across builds of one's own.
  const signature = spawnSync('/usr/bin/codesign', ['-dv', appPath], { encoding: 'utf8' }).stderr || '';
  const identity = process.env.LCINO_SIGN_IDENTITY || '-';
  if (!/^TeamIdentifier=[A-Z0-9]{10}$/m.test(signature)) {
    execFileSync('/usr/bin/codesign', ['--force', '--deep', '--options', 'runtime',
      '--entitlements', path.join(__dirname, 'entitlements.mac.plist'), '--sign', identity, appPath], { stdio: 'pipe' });
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'pipe' });
    console.log(identity === '-' ? '  • ad-hoc signed (no Developer ID certificate)' : `  • signed with ${identity}`);
  }

  const hasEnvCreds = !!process.env.APPLE_ID && !!process.env.APPLE_APP_SPECIFIC_PASSWORD && !!process.env.APPLE_TEAM_ID;
  const hasKeychainProfile = !!process.env.APPLE_KEYCHAIN_PROFILE;
  if (!hasEnvCreds && !hasKeychainProfile) {
    console.log('  • skipping notarization: no APPLE_ID credentials in environment (unsigned dev build)');
    return;
  }
  if (!process.env.APPLE_TEAM_ID && hasEnvCreds) {
    console.log('  • skipping notarization: APPLE_TEAM_ID missing');
    return;
  }

  console.log('  • notarizing with Apple — this can take a few minutes…');

  const { notarize } = require('@electron/notarize');
  const options = hasKeychainProfile
    ? { tool: 'notarytool', appPath, keychainProfile: process.env.APPLE_KEYCHAIN_PROFILE }
    : {
        tool: 'notarytool',
        appPath,
        appleId: process.env.APPLE_ID,
        appleIdPassword: process.env.APPLE_APP_SPECIFIC_PASSWORD,
        teamId: process.env.APPLE_TEAM_ID
      };

  await notarize(options);
  console.log('  • notarization complete ✓');
};
