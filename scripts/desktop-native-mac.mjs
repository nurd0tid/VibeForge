import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync, renameSync } from 'node:fs';
import path from 'node:path';

if (process.platform !== 'darwin' || !['x64', 'arm64'].includes(process.arch)) {
  throw new Error('Build the native installer on an Intel or Apple Silicon Mac using a matching Node.js architecture.');
}

const [output = `release/mac-${process.arch}`] = process.argv.slice(2);
const build = spawnSync('pnpm', ['exec', 'electron-builder', '--mac', 'dir', 'dmg', `--${process.arch}`, '--publish', 'never',
  `--config.directories.output=${output}`, '--config.mac.artifactName=VibeForge-${version}-mac-${arch}.DMG'], { stdio: 'inherit' });
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const expected = `VibeForge-${version}-mac-${process.arch}.DMG`;
const actual = readdirSync(output).find((file) => file.toLowerCase() === expected.toLowerCase());
if (!actual) throw new Error(`Native installer ${expected} was not generated.`);
if (actual !== expected) {
  // The DMG tool can normalize the extension. A temporary filename also works
  // on case-insensitive volumes where a direct case-only rename is a no-op.
  const temporary = path.join(output, `.native-dmg-${randomUUID()}`);
  renameSync(path.join(output, actual), temporary);
  renameSync(temporary, path.join(output, expected));
}
