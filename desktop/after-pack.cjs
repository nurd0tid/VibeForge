const fs = require('fs');
const path = require('path');

module.exports = async function afterPack(context) {
  // The universal app is assembled from the x64 and arm64 packs, which already
  // received this copy. Copying again into the merged app hits EEXIST on pnpm links.
  if (context.arch === 4 || context.arch === 'universal') return;
  const source = path.join(__dirname, 'server', 'node_modules');
  const serverDir = context.electronPlatformName === 'darwin'
    ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources', 'server')
    : path.join(context.appOutDir, 'resources', 'server');
  const destination = path.join(serverDir, 'node_modules');
  if (!fs.existsSync(source) || !fs.existsSync(serverDir)) return;
  fs.cpSync(source, destination, { recursive: true, dereference: true, force: true });
  materializeSymlinks(destination, new Set());
};

function materializeSymlinks(dir, seen) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    let listed;
    try {
      listed = fs.lstatSync(full);
    } catch {
      continue;
    }
    if (listed.isSymbolicLink()) {
      let real;
      try {
        real = fs.realpathSync(full);
      } catch {
        fs.rmSync(full, { force: true });
        continue;
      }
      if (seen.has(real)) {
        fs.rmSync(full, { force: true });
        continue;
      }
      seen.add(real);
      const target = fs.statSync(real);
      fs.rmSync(full, { recursive: true, force: true });
      fs.cpSync(real, full, { recursive: true, dereference: true });
      if (target.isDirectory()) materializeSymlinks(full, seen);
      continue;
    }
    if (listed.isDirectory()) materializeSymlinks(full, seen);
  }
}
