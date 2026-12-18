// DEP-0005 against a GitHub-shaped fixture on this computer. The real GitHub is never contacted and no real token is read.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startGithubFixture } from '../../scripts/github-fixture.mjs';

const data = mkdtempSync(path.join(os.tmpdir(), 'vf-ci-'));
const project = mkdtempSync(path.join(os.tmpdir(), 'vf-ci-project-'));
process.env.VIBEFORGE_E2E_ISOLATED = '1';
process.env.VIBEFORGE_DATA_DIR = data;
delete process.env.VIBEFORGE_E2E_SECRET_KEY;
const ci = await import('./remote/ci.ts');
let github: Awaited<ReturnType<typeof startGithubFixture>>;
const signal = () => AbortSignal.timeout(10000);

before(async () => {
  github = await startGithubFixture({ repository: 'vf-fixture/app', token: 'fixture-token-123' });
  execFileSync('git', ['-C', project, 'init', '-q']);
  execFileSync('git', ['-C', project, 'remote', 'add', 'origin', 'git@github.com:vf-fixture/app.git']);
});
after(async () => { await github.stop(); for (const dir of [data, project]) rmSync(dir, { recursive: true, force: true }); });

test('only github.com remotes are recognised', () => {
  for (const url of ['https://github.com/a/b.git', 'https://user:secret@github.com/a/b', 'git@github.com:a/b.git', 'ssh://git@github.com/a/b.git']) assert.equal(ci.parseGithubRemote(url), 'a/b', url);
  for (const url of ['https://github.com.evil.test/a/b', 'https://gitlab.com/a/b.git', 'https://github.com/a/..', 'https://github.com/a/b/../../x', '']) assert.equal(ci.parseGithubRemote(url), null, url);
});

test('an isolated server refuses GitHub without a loopback fixture', () => {
  assert.equal(ci.githubApi({} as NodeJS.ProcessEnv), 'https://api.github.com');
  assert.throws(() => ci.githubApi(), /not contacted/);
  writeFileSync(path.join(data, 'github-api.json'), '{"url":"https://api.github.com"}');
  assert.throws(() => ci.githubApi(), /not contacted/);
  writeFileSync(path.join(data, 'github-api.json'), JSON.stringify({ url: github.url }));
  assert.equal(ci.githubApi(), github.url);
});

test('status is read-only, keeps links inside the repository and shows a run that waits for approval', async () => {
  writeFileSync(path.join(data, 'github.json'), JSON.stringify({ token: 'fixture-token-123' }));
  const status = await ci.ciStatus(project, signal());
  assert.equal(status.repository, 'vf-fixture/app');
  assert.deepEqual(status.runs.map((run) => [run.status, run.conclusion]), [['waiting', null], ['completed', 'success'], ['completed', 'failure']]);
  assert.equal(status.runs[2].url, 'https://github.com/vf-fixture/app/actions', 'a foreign link is replaced');
  assert.ok(github.requests.every((request) => request.method === 'GET'));
  assert.ok(!JSON.stringify(status).includes('fixture-token-123'));
});

test('a workflow starts only with the exact confirmation, once', async () => {
  const request = { workflow: 11, ref: 'main' };
  await assert.rejects(ci.dispatchWorkflow(project, { ...request, confirmed: '' }, signal()), /Confirm the exact workflow/);
  await assert.rejects(ci.dispatchWorkflow(project, { ...request, confirmed: 'vf-fixture/app .github/workflows/ci.yml other' }, signal()), /Confirm the exact workflow/);
  await assert.rejects(ci.dispatchWorkflow(project, { ...request, ref: '../x', confirmed: '' }, signal()), /branch or tag/);
  assert.equal(github.dispatches.length, 0);
  await ci.dispatchWorkflow(project, { ...request, confirmed: 'vf-fixture/app .github/workflows/ci.yml main' }, signal());
  assert.deepEqual(github.dispatches, [{ workflow: 11, ref: 'main' }]);
  await assert.rejects(ci.dispatchWorkflow(project, { workflow: 12, ref: 'main', confirmed: 'vf-fixture/app .github/workflows/release.yml main' }, signal()), /no manual trigger/);
});

test('a refused token is explained without showing it', async () => {
  writeFileSync(path.join(data, 'github.json'), JSON.stringify({ token: 'wrong-token-456' }));
  await assert.rejects(ci.ciStatus(project, signal()), (error: Error) => /did not accept the saved token/.test(error.message) && !error.message.includes('wrong-token-456'));
  rmSync(path.join(data, 'github.json'));
  await assert.rejects(ci.dispatchWorkflow(project, { workflow: 11, ref: 'main', confirmed: 'x' }, signal()), /Connect GitHub/);
});
