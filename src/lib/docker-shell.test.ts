// Container shell (DK-CTR-0013): a real node-pty running the real `docker exec -it` against the FAKE Engine API server
// in scripts/docker-engine-fixture.mjs (not Docker). The user's Docker context and engine are never used.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createTerminal, dockerShellArgs, terminalAction, terminalStream } from './remote/terminal.ts';
import { startDockerEngineFixture } from '../../scripts/docker-engine-fixture.mjs';
import { assertCredentialIsolation, isolateCredentials } from '../../scripts/credential-guard.mjs';

const hasCli = spawnSync('docker', ['--version']).status === 0;
let fixture: Awaited<ReturnType<typeof startDockerEngineFixture>>;
let restore = () => {};
before(async () => {
  if (!hasCli) return;
  fixture = await startDockerEngineFixture();
  // Standing rule: the pty's docker CLI must not reach an OS credential store, SSH agent or real config.
  const saved = { ...process.env };
  const isolated = isolateCredentials(process.env, { dockerConfig: fixture.config });
  for (const key of Object.keys(process.env)) if (!(key in isolated.env)) delete process.env[key];
  Object.assign(process.env, isolated.env);
  assertCredentialIsolation(process.env);
  restore = () => { for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); isolated.cleanup(); };
});
after(async () => { restore(); await fixture?.stop(); });

test('shell arguments only target a local engine socket, a container id and a known shell', { skip: hasCli ? false : 'no Docker CLI' }, () => {
  assert.deepEqual(dockerShellArgs({ endpoint: fixture.endpoint, container: fixture.shellId, shell: 'sh' }).slice(2), ['container', 'exec', '--interactive', '--tty', '--env', 'TERM=xterm-256color', fixture.shellId, 'sh']);
  assert.throws(() => dockerShellArgs({ endpoint: 'tcp://10.0.0.1:2375', container: fixture.shellId, shell: 'sh' }), /local Docker engine/);
  assert.throws(() => dockerShellArgs({ endpoint: 'unix:///tmp/not-a-socket', container: fixture.shellId, shell: 'sh' }), /socket is not available/);
  assert.throws(() => dockerShellArgs({ endpoint: fixture.endpoint, container: 'abc;rm', shell: 'sh' }), /valid container/);
  assert.throws(() => dockerShellArgs({ endpoint: fixture.endpoint, container: fixture.shellId, shell: 'python' }), /Choose sh/);
});

test('an interactive TTY runs commands, follows resize, reports the exit code and leaves the container running', { skip: hasCli ? false : 'no Docker CLI' }, async () => {
  const id = await createTerminal({ docker: { endpoint: fixture.endpoint, container: fixture.shellId, shell: 'sh' }, cols: 80, rows: 24 }, AbortSignal.timeout(10000));
  const controller = new AbortController();
  const reader = terminalStream(id, controller.signal)!.getReader();
  let output = '';
  const pump = (async () => {
    const decoder = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      for (const line of decoder.decode(value).split('\n').filter(Boolean)) output += JSON.parse(line);
    }
  })();
  const waitFor = async (pattern: RegExp) => {
    for (let wait = 0; wait < 100 && !pattern.test(output); wait++) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.match(output, pattern);
  };
  // Windows ConPTY represents the prompt's trailing space as a cursor move;
  // the terminal UI renders both forms identically.
  await waitFor(/\/ #(?: |\u001b\[1C)/);
  terminalAction(id, 'write', { data: 'echo vf-tty-ok\r', cols: 80, rows: 24 });
  await waitFor(/vf-tty-ok\r\n/);
  terminalAction(id, 'write', { data: 'tty\r', cols: 80, rows: 24 });
  await waitFor(/\/dev\/pts\/0/);
  terminalAction(id, 'resize', { cols: 132, rows: 40 });
  for (let wait = 0; wait < 50 && !fixture.state.resizes.some((size: { h: number; w: number }) => size.w === 132); wait++) await new Promise((resolve) => setTimeout(resolve, 100));
  terminalAction(id, 'write', { data: 'stty size\r', cols: 132, rows: 40 });
  await waitFor(/40 132/);
  terminalAction(id, 'write', { data: 'exit 3\r', cols: 132, rows: 40 });
  await waitFor(/Shell exited \(3\)/);
  controller.abort();
  await pump.catch(() => {});
  terminalAction(id, 'close', { cols: 80, rows: 24 });
  assert.equal(fixture.state.containers.get(fixture.shellId).State, 'running', 'closing the shell does not stop the container');
  const exec = [...fixture.state.execs.values()].at(-1);
  assert.equal(exec.tty, true);
});
