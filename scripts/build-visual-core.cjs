const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const crate = path.join(__dirname, '..', 'crates', 'visual-core');
const targets = {
  darwin: { x64: 'x86_64-apple-darwin', arm64: 'aarch64-apple-darwin' },
  win32: { x64: 'x86_64-pc-windows-msvc', arm64: 'aarch64-pc-windows-msvc' },
  linux: { x64: 'x86_64-unknown-linux-gnu', arm64: 'aarch64-unknown-linux-gnu' },
};

function buildVisualCore(platform = process.platform, arch = process.arch) {
  const target = targets[platform]?.[arch];
  if (!target) throw new Error(`No visual core build for ${platform}/${arch}.`);
  const targetDir = path.join(crate, 'target');
  const extension = process.platform === 'win32' ? '.exe' : '';
  const cargoHome = process.env.CARGO_HOME || path.join(os.homedir(), '.cargo');
  const localCargo = path.join(cargoHome, 'bin', `cargo${extension}`);
  const cargo = fs.existsSync(localCargo) ? localCargo : 'cargo';
  const cross = platform !== process.platform || arch !== process.arch;
  const args = ['build', '--release', '--locked', '--manifest-path', path.join(crate, 'Cargo.toml'), '--target-dir', targetDir];
  if (cross) args.push('--target', target);
  const binary = path.join(targetDir, ...(cross ? [target] : []), 'release', platform === 'win32' ? 'vibeforge-visual-core.exe' : 'vibeforge-visual-core');
  const result = spawnSync(cargo, args, { stdio: 'inherit', windowsHide: true });
  if (result.error?.code === 'ENOENT') {
    // Without Cargo, a release binary built after every crate source changed is still exact for this target.
    // Reusing a prebuilt binary is opt-in, and only for one built from the current sources for this exact target.
    if (process.env.VIBEFORGE_ALLOW_PREBUILT_VISUAL_CORE === '1') {
      const problem = prebuiltProblem(binary, platform, arch);
      if (problem) throw new Error(`Install Cargo to build the VibeForge visual core. The prebuilt binary cannot be used: ${problem}`);
      console.warn(`Cargo is not installed; VIBEFORGE_ALLOW_PREBUILT_VISUAL_CORE=1 reuses ${binary}, built after every crate source change for ${target}.`);
      return binary;
    }
    throw new Error('Install Cargo to build the VibeForge visual core. (VIBEFORGE_ALLOW_PREBUILT_VISUAL_CORE=1 reuses a binary built from the current sources, if there is one.)');
  }
  if (result.error || result.status !== 0) throw new Error(`Visual core build failed for ${target}.`, { cause: result.error });
  return binary;
}

/** Why a prebuilt binary can't stand in for a fresh build, or null: missing, wrong architecture, or older than a source. */
function prebuiltProblem(binary, platform, arch) {
  if (!fs.existsSync(binary)) return `${binary} does not exist.`;
  if (platform === 'darwin') {
    const info = spawnSync('lipo', ['-archs', binary], { encoding: 'utf8' });
    const want = arch === 'arm64' ? 'arm64' : 'x86_64';
    if (info.status !== 0 || !info.stdout.split(/\s+/).includes(want)) return `it is not a ${want} binary.`;
  }
  if (!isCurrent(binary)) return 'a crate source, Cargo.toml or Cargo.lock changed after it was built.';
  return null;
}

/** True when the binary is newer than every crate source, manifest and lockfile. */
function isCurrent(binary) {
  const built = fs.statSync(binary).mtimeMs;
  const newest = (entry) => {
    const stat = fs.statSync(entry);
    if (!stat.isDirectory()) return stat.mtimeMs;
    return Math.max(0, ...fs.readdirSync(entry).map((name) => newest(path.join(entry, name))));
  };
  return ['src', 'Cargo.toml', 'Cargo.lock'].every((name) => {
    const entry = path.join(crate, name);
    return !fs.existsSync(entry) || newest(entry) < built;
  });
}

if (require.main === module) console.log(buildVisualCore());
module.exports = { buildVisualCore };
