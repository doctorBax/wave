// electron-builder afterPack hook: ad-hoc sign the macOS app (and the bundled core binary).
// Builds carry no Apple Developer ID; users approve the first launch via "Open Anyway".
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const CODESIGN = '/usr/bin/codesign';

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${appName}.app`);
  const core = path.join(appPath, 'Contents', 'Resources', 'bin', 'sing-box');
  if (!fs.existsSync(core)) throw new Error(`[after-pack-mac] bundled core not found: ${core}`);

  console.log(`[after-pack-mac] ad-hoc signing ${core}`);
  execFileSync(CODESIGN, ['--force', '--sign', '-', '--timestamp=none', core], { stdio: 'inherit' });

  try {
    execFileSync('/usr/bin/xattr', ['-cr', appPath], { stdio: 'inherit' });
  } catch {
    /* best effort */
  }

  console.log(`[after-pack-mac] ad-hoc signing ${appPath}`);
  execFileSync(CODESIGN, ['--force', '--deep', '--sign', '-', '--timestamp=none', appPath], {
    stdio: 'inherit',
  });
  execFileSync(CODESIGN, ['--verify', '--deep', '--strict', appPath], { stdio: 'inherit' });
  console.log('[after-pack-mac] signature verified');
};
