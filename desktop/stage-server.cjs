const fs = require('fs');
const path = require('path');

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
console.log('Staged the desktop server.');
