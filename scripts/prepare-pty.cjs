const { chmodSync, existsSync } = require('node:fs');
const { dirname, join } = require('node:path');

function preparePty(directory) {
  for (const arch of ['x64', 'arm64']) {
    const helper = join(directory, 'prebuilds', 'darwin-' + arch, 'spawn-helper');
    if (existsSync(helper)) chmodSync(helper, 0o755);
  }
}

if (require.main === module && process.platform === 'darwin') {
  preparePty(dirname(require.resolve('node-pty/package.json')));
}
module.exports = { preparePty };
