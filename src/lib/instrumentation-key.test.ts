import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';

const child = `
  const { register } = await import(${JSON.stringify(new URL('../instrumentation.ts', import.meta.url).href)});
  await register();
  const { secretBoxAvailable, secretBoxState } = await import(${JSON.stringify(new URL('./secret-box.ts', import.meta.url).href)});
  process.send({ type: 'done', available: secretBoxAvailable(), state: secretBoxState(), leaked: process.env.VIBEFORGE_SECRET_KEY ?? null }, () => process.exit(0));
`;

async function start(key: string | null, locked = false) {
  const env: NodeJS.ProcessEnv = { ...process.env, NEXT_RUNTIME: 'nodejs', VIBEFORGE_SECRET_KEY: '', VIBEFORGE_SECRET_KEY_CHANNEL: '1' };
  delete env.VIBEFORGE_E2E_SECRET_KEY;
  // An unreferenced channel, as the packaged resource sampler leaves it, must not let the server exit while it waits.
  const server = spawn(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', `process.channel.unref();${child}`], {
    env, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const closed = new AbortController();
  server.once('exit', () => closed.abort());
  const signal = AbortSignal.any([closed.signal, AbortSignal.timeout(10_000)]);
  try {
    const [request] = await once(server, 'message', { signal });
    assert.equal(request.type, 'secret-key:request');
    await new Promise((resolve) => setTimeout(resolve, 300));
    const reply = once(server, 'message', { signal });
    server.send({ type: 'secret-key', key, locked });
    const [result] = await reply;
    return result as { available: boolean; state: string; leaked: string | null };
  } finally {
    if (server.exitCode === null && server.signalCode === null) server.kill();
  }
}

test('the packaged server waits for the desktop key and keeps it out of its environment', async () => {
  assert.deepEqual(await start('ab'.repeat(32)), { type: 'done', available: true, state: 'ready', leaked: null });
});

test('without an OS key store the server starts and reports that sealing is unavailable', async () => {
  assert.deepEqual(await start(null), { type: 'done', available: false, state: 'none', leaked: null });
});

test('a key that exists but cannot be unlocked is reported as locked, not as missing', async () => {
  assert.deepEqual(await start(null, true), { type: 'done', available: false, state: 'locked', leaked: null });
});
