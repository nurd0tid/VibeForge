// Starts the development server for end-to-end tests with every external store pointed away from the owner's data:
// no NocoDB connection, and provider, connection, MCP, settings and local data files in a throwaway folder.
// Usage: VIBEFORGE_E2E_PORT=3457 node scripts/e2e-server.mjs [data-dir]
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const root = path.resolve(import.meta.dirname, '..');
const port = Number(process.env.VIBEFORGE_E2E_PORT || 3456);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('VIBEFORGE_E2E_PORT must be an integer between 1024 and 65535.');
const dataDir = path.resolve(process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'vibeforge-e2e-data-')));
fs.mkdirSync(dataDir, { recursive: true });
const envFile = path.join(dataDir, '.env.local');
if (!fs.existsSync(envFile)) fs.writeFileSync(envFile, '# Isolated end-to-end settings. Never the owner\'s .env.local.\n');

// Saved secrets are sealed with a throwaway key kept beside the test data, so no OS credential store is involved and a
// restarted server can still read them.
const keyFile = path.join(dataDir, 'secret-key');
if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, randomBytes(32).toString('hex'), { mode: 0o600 });

// Next.js loads .env.local but never overrides a variable that is already set, so empty values here keep the owner's
// NocoDB credentials out of this server even though the file sits in the repository.
const env = {
  ...process.env,
  NOCODB_BASE_URL: '',
  NOCODB_WORKSPACE_ID: '',
  NOCODB_BASE_ID: '',
  NOCODB_API_TOKEN: '',
  VIBEFORGE_E2E_ISOLATED: '1',
  VIBEFORGE_E2E_SECRET_KEY: fs.readFileSync(keyFile, 'utf8').trim(),
  VIBEFORGE_ENV_FILE: envFile,
  VIBEFORGE_DATA_DIR: path.join(dataDir, 'data'),
  VIBEFORGE_PROVIDER_CONFIG_FILE: path.join(dataDir, 'providers.local.json'),
  VIBEFORGE_CONNECTIONS_FILE: path.join(dataDir, 'connections.local.json'),
  VIBEFORGE_MCP_CONFIG_FILE: path.join(dataDir, 'mcp.json'),
};
console.log(`Isolated e2e data: ${dataDir}`);
const windows = process.platform === 'win32';
// Windows exposes pnpm through a command shim. Run the installed Next CLI with Node to avoid a shell.
const command = windows ? process.execPath : 'pnpm';
const args = windows ? [createRequire(import.meta.url).resolve('next/dist/bin/next')] : ['exec', 'next'];
const server = spawn(command, [...args, 'dev', '-H', '127.0.0.1', '-p', String(port)], { cwd: root, env, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  if (windows && server.pid && server.exitCode === null) {
    // Next forks a worker that owns the listening socket.
    spawn(path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'), ['/PID', String(server.pid), '/T', '/F'], { windowsHide: true });
  } else server.kill(signal);
});
server.on('exit', (code) => process.exit(code ?? 0));
