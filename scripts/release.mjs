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

function githubRepository() {
  const remote = run('git config --get remote.origin.url');
  const match = remote.match(/github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?$/i);
  if (!match) throw new Error(`The origin remote is not a GitHub repository: ${remote}`);
  return `${match[1]}/${match[2]}`;
}

async function publishedRelease(tag) {
  const response = await fetch(`https://github.com/${githubRepository()}/releases/tag/${encodeURIComponent(tag)}`, {
    headers: { 'User-Agent': 'VibeForge-release-check' },
    redirect: 'follow',
  });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`GitHub release check failed with HTTP ${response.status}.`);
  const page = await response.text();
  return /Published by/.test(page) && page.includes('github-actions');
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
  if (await publishedRelease(tag)) {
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
