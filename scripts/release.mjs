import { readFileSync } from 'fs';
import { execSync } from 'child_process';

function run(command) {
  return execSync(command, { encoding: 'utf8' }).trim();
}

const releaseEnvironment = {
  ...process.env,
  NODE_OPTIONS: [process.env.NODE_OPTIONS, '--max-old-space-size=8192']
    .filter(Boolean)
    .join(' '),
};

function publishedRelease(tag) {
  try {
    const raw = execSync(`gh release view ${tag} --json isDraft`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    return !JSON.parse(raw).isDraft;
  } catch (error) {
    const message = String(error.stderr || '');
    if (/release not found/i.test(message)) return false;
    console.error('Could not check whether this version was already published.');
    if (message.trim()) console.error(message.trim());
    process.exit(1);
  }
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
execSync('pnpm lint', { stdio: 'inherit', env: releaseEnvironment });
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
const hasLocalTag = () => {
  try {
    execSync(`git rev-parse --verify --quiet refs/tags/${tag}`, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};
const hasRemoteTag = () => Boolean(run(`git ls-remote --tags origin refs/tags/${tag}`));
if (hasLocalTag() || hasRemoteTag()) {
  if (publishedRelease(tag)) {
    console.error(`${tag} is already published.`);
    console.error('Raise the version in package.json and desktop/package.json, commit, push, then run pnpm release again.');
    process.exit(1);
  }
  console.log(`${tag} did not publish. Replacing that tag with the current commit.`);
  if (hasRemoteTag()) execSync(`git push origin :refs/tags/${tag}`, { stdio: 'inherit' });
  if (hasLocalTag()) execSync(`git tag -d ${tag}`, { stdio: 'inherit' });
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
