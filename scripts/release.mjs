import { readFileSync } from 'fs';
import { execSync } from 'child_process';

function run(command) {
  return execSync(command, { encoding: 'utf8' }).trim();
}

const app = JSON.parse(readFileSync('package.json', 'utf8'));
const desktop = JSON.parse(readFileSync('desktop/package.json', 'utf8'));

if (app.version !== desktop.version) {
  console.error('The version in package.json and desktop/package.json must match.');
  console.error('Change both to the same higher number, commit, push, then run pnpm release again.');
  process.exit(1);
}

console.log('Checking typecheck, lint, tests, and the production build before tagging.');
execSync('pnpm typecheck', { stdio: 'inherit' });
execSync('pnpm lint', { stdio: 'inherit' });
execSync('pnpm test', { stdio: 'inherit' });
execSync('pnpm build', { stdio: 'inherit' });

if (run('git status --porcelain')) {
  console.error('Commit your changes first. pnpm release only publishes a version that is already committed.');
  process.exit(1);
}

const branch = run('git status -sb');
if (branch.includes('[ahead')) {
  console.error('Push main first: git push');
  process.exit(1);
}

const tag = `v${app.version}`;
try {
  run(`git rev-parse --verify refs/tags/${tag}`);
  console.error(`${tag} already exists.`);
  console.error('Raise the version in package.json and desktop/package.json, commit, push, then run pnpm release again.');
  process.exit(1);
} catch {
  // The tag is free.
}

execSync(`git tag ${tag}`, { stdio: 'inherit' });
execSync(`git push origin ${tag}`, { stdio: 'inherit' });
console.log('');
console.log(`Pushed ${tag}.`);
console.log('GitHub is building four downloads and will publish them on the release page:');
console.log(`  VibeForge-${app.version}-mac.dmg`);
console.log(`  VibeForge-${app.version}-mac.zip`);
console.log(`  VibeForge-${app.version}-mac.tar.gz`);
console.log(`  VibeForge-${app.version}-windows.exe`);
console.log('Mac users open the dmg. Windows users open the exe.');
