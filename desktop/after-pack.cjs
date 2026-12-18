const fs = require('fs');
const path = require('path');
const { buildVisualCore } = require('../scripts/build-visual-core.cjs');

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
  const arch = typeof context.arch === 'string' ? context.arch : ['ia32', 'x64', 'armv7l', 'arm64'][context.arch];
  const binary = buildVisualCore(context.electronPlatformName, arch);
  fs.copyFileSync(binary, path.join(serverDir, path.basename(binary)));
  fs.cpSync(source, destination, { recursive: true, dereference: true, force: true });
  materializeSymlinks(destination, new Set());
  for (const name of fs.readdirSync(serverDir)) {
    if (name === '.vibeforge' || /^\.env(?:\.|$)/.test(name)) {
      throw new Error('Local project state was included in the desktop resources.');
    }
  }

  // Keep both native architectures when building on macOS so a universal app
  // can still merge the two bundles. The node-pty loader selects the active ABI.
  const platform = context.electronPlatformName;
  pruneForeignPrebuilds(path.join(destination, 'node-pty'), platform);
  const traced = path.join(serverDir, '.next', 'node_modules');
  if (fs.existsSync(traced)) {
    for (const name of fs.readdirSync(traced)) {
      if (name === 'node-pty' || name.startsWith('node-pty-')) pruneForeignPrebuilds(path.join(traced, name), platform);
      if (platform === 'darwin' && /^prettier-[a-f0-9]+$/.test(name)) {
        const alias = path.join(traced, name);
        const formatter = path.join(destination, 'prettier');
        // stage-server plants this runtime from the same package into both
        // roots. Compare before redirecting the traced name to the shared copy.
        if (fs.existsSync(formatter) && sameFiles(alias, formatter)) {
          fs.rmSync(alias, { recursive: true });
          fs.symlinkSync(path.relative(traced, formatter), alias, 'dir');
        }
      }
    }
  }
};

function sameFiles(left, right) {
  const root = fs.lstatSync(left);
  const other = fs.lstatSync(right);
  if (root.isFile() && other.isFile()) {
    return root.size === other.size && fs.readFileSync(left).equals(fs.readFileSync(right));
  }
  if (!root.isDirectory() || !other.isDirectory()) return false;
  const leftNames = fs.readdirSync(left).sort();
  const rightNames = fs.readdirSync(right).sort();
  return leftNames.length === rightNames.length && leftNames.every((name, index) =>
    name === rightNames[index] && sameFiles(path.join(left, name), path.join(right, name)));
}

function pruneForeignPrebuilds(modulePath, platform) {
  const prebuilds = path.join(modulePath, 'prebuilds');
  if (!fs.existsSync(prebuilds)) return;
  for (const entry of fs.readdirSync(prebuilds, { withFileTypes: true })) {
    if (entry.isDirectory() && /^(darwin|win32|linux)-/.test(entry.name) && !entry.name.startsWith(`${platform}-`)) {
      fs.rmSync(path.join(prebuilds, entry.name), { recursive: true, force: true });
    }
  }
}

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
