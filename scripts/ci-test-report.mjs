import { spawn } from 'node:child_process';

const command = 'pnpm';
const child = spawn(command, ['test'], {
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
