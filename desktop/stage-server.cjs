const fs = require('fs');
const path = require('path');
const { preparePty } = require('../scripts/prepare-pty.cjs');

const root = path.join(__dirname, '..');
const standalone = path.join(root, '.next', 'standalone');
const dest = path.join(__dirname, 'server');

if (!fs.existsSync(path.join(standalone, 'server.js'))) {
  console.error('Missing .next/standalone. Run pnpm build first.');
  process.exit(1);
}

fs.rmSync(dest, { recursive: true, force: true });
fs.cpSync(standalone, dest, { recursive: true });
fs.cpSync(path.join(root, '.next', 'static'), path.join(dest, '.next', 'static'), { recursive: true });
fs.cpSync(path.join(root, 'public'), path.join(dest, 'public'), { recursive: true });
// These are read from the server folder at runtime. Next leaves them as links
// inside the pnpm store, and that store is removed below.
plantPackage('material-icon-theme');
plantPackage('prettier');
plantPackage('mysql2');
hoistNodeModules(path.join(dest, 'node_modules'));
// Next also links external packages from .next/node_modules back to the
// standalone pnpm store. Those links resolve to different relative paths in
// the Intel and Apple Silicon apps, so the universal merge rejects the build.
materializeEscapingLinks(dest);
preparePty(path.join(dest, 'node_modules', 'node-pty'));
const tracedModules = path.join(dest, '.next', 'node_modules');
if (fs.existsSync(tracedModules)) {
  for (const name of fs.readdirSync(tracedModules)) {
    if (name.startsWith('node-pty')) preparePty(path.join(tracedModules, name));
  }
}
pointServerAtItself(path.join(dest, 'server.js'));
console.log('Staged the desktop server.');

const planted = new Set();

function plantPackage(name) {
  if (planted.has(name)) return;
  planted.add(name);
  const source = fs.realpathSync(path.join(root, 'node_modules', name));
  const destination = path.join(dest, 'node_modules', name);
  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.cpSync(source, destination, { recursive: true, dereference: true });
  const traced = path.join(dest, '.next', 'node_modules');
  if (fs.existsSync(traced)) {
    for (const entry of fs.readdirSync(traced)) {
      if (entry !== name && !entry.startsWith(`${name}-`)) continue;
      const full = path.join(traced, entry);
      fs.rmSync(full, { recursive: true, force: true });
      fs.cpSync(source, full, { recursive: true, dereference: true });
    }
  }
  // A copied package does not bring the pnpm siblings it requires.
  // Those have to sit in the server node_modules or the installed app
  // crashes while loading the driver.
  const manifest = path.join(source, 'package.json');
  if (!fs.existsSync(manifest)) return;
  const dependencies = JSON.parse(fs.readFileSync(manifest, 'utf8')).dependencies || {};
  for (const dependency of Object.keys(dependencies)) plantPackage(dependency);
}

function packageEntries(directory) {
  if (!fs.existsSync(directory)) return [];
  const entries = [];
  for (const name of fs.readdirSync(directory)) {
    if (name === '.bin' || name === '.pnpm') continue;
    const full = path.join(directory, name);
    let listed;
    try {
      listed = fs.lstatSync(full);
    } catch {
      continue;
    }
    if (listed.isDirectory() && !listed.isSymbolicLink() && name.startsWith('@')) {
      for (const child of fs.readdirSync(full)) {
        entries.push({ name: `${name}/${child}`, full: path.join(full, child) });
      }
      continue;
    }
    entries.push({ name, full });
  }
  return entries;
}

// Next's standalone folder points each package at a pnpm store folder.
// Copying only the package, without the dependencies beside it, makes
// require() fail after the app is installed. Lift every dependency into
// one real node_modules directory and drop the store links.
function hoistNodeModules(nodeModules) {
  if (!fs.existsSync(nodeModules)) return;
  const seen = new Set();
  const queue = [nodeModules];
  while (queue.length) {
    const directory = queue.shift();
    let realDirectory;
    try {
      realDirectory = fs.realpathSync(directory);
    } catch {
      continue;
    }
    if (seen.has(realDirectory)) continue;
    seen.add(realDirectory);
    for (const entry of packageEntries(directory)) {
      let realPackage;
      try {
        realPackage = fs.realpathSync(entry.full);
      } catch {
        continue;
      }
      const destination = path.join(nodeModules, entry.name);
      let destinationStat = null;
      try {
        destinationStat = fs.lstatSync(destination);
      } catch {
        destinationStat = null;
      }
      if (!destinationStat || destinationStat.isSymbolicLink()) {
        fs.rmSync(destination, { recursive: true, force: true });
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.cpSync(realPackage, destination, { recursive: true, dereference: true });
      }
      const parent = path.dirname(realPackage);
      const siblingModules = path.basename(parent).startsWith('@') ? path.dirname(parent) : parent;
      if (path.basename(siblingModules) === 'node_modules') queue.push(siblingModules);
    }
  }
  fs.rmSync(path.join(nodeModules, '.pnpm'), { recursive: true, force: true });
  const leftover = [];
  walk(nodeModules, (full, listed) => {
    if (listed.isSymbolicLink()) leftover.push(full);
  });
  if (leftover.length) {
    console.error(`The desktop server still has links that would break after install:\n${leftover.join('\n')}`);
    process.exit(1);
  }
}

function materializeEscapingLinks(rootDir) {
  const rootReal = fs.realpathSync(rootDir);
  let previous = '';
  for (;;) {
    const escaping = [];
    walk(rootDir, (full, listed) => {
      if (!listed.isSymbolicLink()) return;
      let real = '';
      try {
        real = fs.realpathSync(full);
      } catch {
        escaping.push(full);
        return;
      }
      if (real !== rootReal && !real.startsWith(rootReal + path.sep)) escaping.push(full);
    });
    const signature = escaping.sort().join('\n');
    if (!signature) return;
    if (signature === previous) {
      console.error(`Could not copy these desktop server links into the app:\n${signature}`);
      process.exit(1);
    }
    previous = signature;
    for (const full of escaping) {
      let real = '';
      try {
        real = fs.realpathSync(full);
      } catch {
        fs.rmSync(full, { force: true });
        continue;
      }
      fs.rmSync(full, { recursive: true, force: true });
      fs.cpSync(real, full, { recursive: true, dereference: true });
    }
  }
}

function pointServerAtItself(serverJs) {
  const source = fs.readFileSync(serverJs, 'utf8');
  const needle = 'process.env.__NEXT_PRIVATE_STANDALONE_CONFIG = JSON.stringify(nextConfig)';
  if (!source.includes(needle)) {
    console.error('Standalone server.js did not contain the expected config line.');
    process.exit(1);
  }
  const patched = source.replace(
    needle,
    `nextConfig.outputFileTracingRoot = dir\nif (nextConfig.turbopack) nextConfig.turbopack.root = dir\n${needle}`,
  );
  fs.writeFileSync(serverJs, patched);
}

function walk(directory, visit) {
  for (const name of fs.readdirSync(directory)) {
    const full = path.join(directory, name);
    let listed;
    try {
      listed = fs.lstatSync(full);
    } catch {
      continue;
    }
    visit(full, listed);
    if (listed.isDirectory() && !listed.isSymbolicLink()) walk(full, visit);
  }
}
