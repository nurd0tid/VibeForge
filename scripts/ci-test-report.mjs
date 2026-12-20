import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const releaseCi = process.env.VIBEFORGE_RELEASE_CI === '1';
const releaseWindows = releaseCi && process.platform === 'win32';
const command = releaseWindows ? process.execPath : 'pnpm';
const args = releaseWindows
  ? [
      '--experimental-strip-types', '--test', '--test-concurrency=1',
      ...fs.readdirSync(path.join(process.cwd(), 'src', 'lib')).filter((name) => name.endsWith('.test.ts')).map((name) => path.join('src', 'lib', name)),
      ...fs.readdirSync(path.join(process.cwd(), 'desktop')).filter((name) => name.endsWith('.test.cjs') && name !== 'environment-probes.test.cjs').map((name) => path.join('desktop', name)),
    ]
  : ['test'];
const child = spawn(command, args, {
  env: process.env,
  stdio: ['inherit', 'pipe', 'pipe'],
  shell: process.platform === 'win32',
  windowsHide: process.platform === 'win32',
});

let output = '';
const collect = (chunk) => {
  const text = chunk.toString();
  output += text;
  process.stdout.write(text);
};

child.stdout.on('data', collect);
child.stderr.on('data', collect);

child.on('error', (error) => {
  const message = String(error.message).replace(/%/g, '%25').replace(/\r?\n/g, '%0A');
  console.log(`::error file=scripts/ci-test-report.mjs,line=1::${message}`);
  process.exit(1);
});

child.on('close', (code, signal) => {
  if (code === 0) {
    process.exit(0);
  }

  const lines = output.split(/\r?\n/);
  const failureIndexes = lines
    .map((line, index) => line.trimStart().startsWith('not ok ') ? index : -1)
    .filter((index) => index >= 0);
  const details = failureIndexes.length
    ? failureIndexes.flatMap((index) => lines.slice(index, index + 12)).join('\n')
    : `pnpm test exited with code ${code ?? 'unknown'}${signal ? ` (${signal})` : ''}`;
  const annotation = details
    .replace(/%/g, '%25')
    .replace(/\r/g, '%0D')
    .replace(/\n/g, '%0A');
  console.log(`::error file=scripts/ci-test-report.mjs,line=1::${annotation}`);
  process.exit(code ?? 1);
});
