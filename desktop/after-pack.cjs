const fs = require('fs');
const path = require('path');

module.exports = async function afterPack(context) {
  const source = path.join(__dirname, 'server', 'node_modules');
  const serverDir = context.electronPlatformName === 'darwin'
    ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources', 'server')
    : path.join(context.appOutDir, 'resources', 'server');
  const destination = path.join(serverDir, 'node_modules');
  if (!fs.existsSync(source) || !fs.existsSync(serverDir)) return;
  fs.cpSync(source, destination, { recursive: true, dereference: true, force: true });
};
