const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');
const { preparePty } = require('../scripts/prepare-pty.cjs');

const root = path.join(__dirname, '..');
const standalone = path.join(root, '.next', 'standalone');
const dest = path.join(__dirname, 'server');
const planted = new Set();

/**
 * File tracing copies much of the repository. The compiled server reads none of these: source code, test scripts, the
 * Rust crate, build settings and internal project records. The guides stay, because the Docs page shows them.
 */
function isDevelopmentFile([top, second]) {
  if (['src', 'scripts', 'crates', 'perf', 'examples', 'AGENTS.md', 'INDEX.md', 'CONTRIBUTING.md', 'components.json', 'package-template.json', 'next.config.ts', 'eslint.config.mjs', 'postcss.config.mjs', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.json', 'tsconfig.tsbuildinfo'].includes(top)) return true;
  if (top === 'desktop' && second && /\.test\.cjs$|-fixtures\.cjs$|^(?:stage-server|after-pack|prepare-build)\.cjs$|^installer\.nsh$|^pnpm-lock\.yaml$/.test(second)) return true;
  return top === 'docs' && ['agent', 'overview', 'prompts'].includes(second);
}

if (!fs.existsSync(path.join(standalone, 'server.js'))) {
  console.error('Missing .next/standalone. Run pnpm build first.');
  process.exit(1);
}

fs.rmSync(dest, { recursive: true, force: true });
fs.cpSync(standalone, dest, { recursive: true, filter: (source) => {
  const parts = path.relative(standalone, source).split(path.sep);
  return !isDevelopmentFile(parts) && !parts.includes('.vibeforge') && !/^\.env(?:\.|$)/.test(parts[0]);
} });
fs.cpSync(path.join(root, '.next', 'static'), path.join(dest, '.next', 'static'), { recursive: true });
fs.cpSync(path.join(root, 'public'), path.join(dest, 'public'), { recursive: true });
fs.mkdirSync(path.join(dest, 'desktop'), { recursive: true });
fs.copyFileSync(path.join(__dirname, 'server-resource-sampler.cjs'), path.join(dest, 'desktop', 'server-resource-sampler.cjs'));
// These are read from the server folder at runtime. Next leaves them as links
// inside the pnpm store, and that store is removed below.
plantPackage('material-icon-theme');
plantPackage('prettier');
// Next's standalone trace can omit this package under pnpm even though next/config
// requires it at runtime. Keep the packaged server self-contained on Windows too.
plantPackage('@next/env', root, true);
plantPackage('mysql2', root, true);
// pg-types keeps its protocol parsers as pnpm siblings. Plant the full PostgreSQL
// dependency graph too so packaged database checks do not resolve back to the
// repository's store after installation.
plantPackage('pg', root, true);
// The workspace starts the TypeScript language server from here on demand (src/lib/language-server.ts). It is one
// bundled file with no dependencies; its source map is for its own debugging only.
plantPackage('typescript-language-server');
fs.rmSync(path.join(dest, 'node_modules', 'typescript-language-server', 'lib', 'cli.mjs.map'), { force: true });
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

function locatePackage(name, from) {
  const base = from ? path.join(from, 'package.json') : path.join(root, 'package.json');
  try {
    const entry = createRequire(base).resolve(name);
    let dir = path.dirname(entry);
    while (true) {
      const manifest = path.join(dir, 'package.json');
      if (fs.existsSync(manifest) && JSON.parse(fs.readFileSync(manifest, 'utf8')).name === name) return dir;
      const parent = path.dirname(dir);
      if (parent === dir) return null;
      dir = parent;
    }
  } catch {
    // pnpm keeps Next's private @next/env dependency under the Next package's
    // virtual store directory, so it is not resolvable from the workspace root.
    if (name === '@next/env') {
      const store = path.join(root, 'node_modules', '.pnpm');
      const nextEntry = fs.readdirSync(store).find((entry) => entry.startsWith('next@'));
      const nested = nextEntry && path.join(store, nextEntry, 'node_modules', '@next', 'env');
      if (nested && fs.existsSync(path.join(nested, 'package.json'))) return nested;
    }
    // A CLI-only package (no "main" or "exports", such as typescript-language-server) still resolves by its manifest.
    try {
      return path.dirname(createRequire(base).resolve(`${name}/package.json`));
    } catch {
      return null;
    }
  }
}

function plantPackage(name, from, nested) {
  if (planted.has(name)) return;
  const source = locatePackage(name, from) || locatePackage(name, root);
  if (!source) {
    console.error(`Could not find ${name} to include in the desktop server.`);
    process.exit(1);
  }
  planted.add(name);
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
  if (!nested) return;
  // A copied package does not bring the pnpm siblings it requires.
  const dependencies = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8')).dependencies || {};
  for (const dependency of Object.keys(dependencies)) plantPackage(dependency, source, true);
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
