import assert from 'node:assert/strict';
import test from 'node:test';
import { collectAgentChanges } from './agent-changes.ts';
import { decideAgentApproval, requestAgentApproval } from './pending-agent-approval.ts';

test('review keeps the first file snapshot and latest output across multiple edits', () => {
  const changes = collectAgentChanges([
    { path: 'test.ts', before: null, after: 'one' },
    { path: 'test.ts', before: 'one', after: 'two' },
  ]);
  assert.deepEqual(changes.get('test.ts'), { path: 'test.ts', before: null, after: 'two', conflicted: false });
});

test('a change from outside the agent prevents reversing the full edit sequence', () => {
  const changes = collectAgentChanges([
    { path: 'test.ts', before: 'one', after: 'two' },
    { path: 'test.ts', before: 'user edit', after: 'three' },
  ]);
  assert.equal(changes.get('test.ts')?.conflicted, true);
});

test('an approval can be decided once and expired when its run stops', async () => {
  const controller = new AbortController();
  const allowed = requestAgentApproval(controller.signal);
  assert.equal(decideAgentApproval(allowed.id, true), true);
  assert.equal(await allowed.decision, true);
  assert.equal(decideAgentApproval(allowed.id, false), false);

  const pending = requestAgentApproval(controller.signal);
  controller.abort();
  await assert.rejects(pending.decision, { name: 'AbortError' });
  assert.equal(decideAgentApproval(pending.id, true), false);
});
