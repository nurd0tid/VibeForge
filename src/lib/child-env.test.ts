import assert from 'node:assert/strict';
import test from 'node:test';
import { childEnvironment } from './child-env.ts';
import { runOwnedCommand } from './owned-command.ts';

test('programs started in a project never receive VibeForge settings or credentials', () => {
  const env = childEnvironment({ CI: '1' }, { PATH: '/bin', HOME: '/h', NOCODB_API_TOKEN: 'x', VIBEFORGE_SECRET_KEY: 'x', ELECTRON_RUN_AS_NODE: '1', NODE_ENV: 'production', PORT: '3456', MY_API_URL: 'kept' });
  assert.deepEqual({ ...env }, { PATH: '/bin', HOME: '/h', MY_API_URL: 'kept', CI: '1' });
});

test('an agent command cannot print the NocoDB token', { skip: process.platform === 'win32' }, async () => {
  process.env.NOCODB_API_TOKEN = 'fixture-token';
  try {
    assert.equal((await runOwnedCommand('echo "[$NOCODB_API_TOKEN]"', process.cwd(), new AbortController().signal)).trim(), '[]');
  } finally { delete process.env.NOCODB_API_TOKEN; }
});
