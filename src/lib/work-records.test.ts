import test from 'node:test';
import assert from 'node:assert/strict';
import { createEach, requiredProjectId, scheduleStatus, taskPriority, taskStatus, taskType, TASK_STATUSES } from './work-records.ts';

test('every task status an agent or person writes lands in a Kanban column', () => {
  for (const status of TASK_STATUSES) assert.equal(taskStatus(status), status);
  assert.equal(taskStatus(undefined), 'todo');
  assert.equal(taskStatus('Completed'), 'done');
  assert.equal(taskStatus('In Progress'), 'in_progress');
  assert.equal(taskStatus('in-review'), 'review');
  assert.throws(() => taskStatus('archived'), /"archived" is not one of: backlog, todo/);
  assert.equal(taskPriority('Urgent'), 'critical');
  assert.equal(taskType(''), 'feature');
  assert.throws(() => taskType('epic'), /not one of/);
  assert.equal(scheduleStatus('todo'), 'planned');
  assert.equal(scheduleStatus('finished'), 'done');
});

test('a record is never filed under a guessed project', () => {
  assert.equal(requiredProjectId(undefined, '7'), 7);
  assert.equal(requiredProjectId('3', '7'), 3);
  // The agent used to fall back to project 1, which made orphans when project 1 was deleted.
  assert.throws(() => requiredProjectId(undefined, null), /No project is selected/);
  assert.throws(() => requiredProjectId('abc', '0'), /No project is selected/);
});

test('creating several records reports each failure instead of only counting successes', async () => {
  const answers = [new Response('{}', { status: 201 }), new Response(JSON.stringify({ error: 'Table tasks was not found.' }), { status: 500 }), null];
  const result = await createEach(['a', 'b', 'c'], async (item) => {
    const answer = answers.shift();
    if (!answer) throw new Error(`network down for ${item}`);
    return answer;
  });
  assert.equal(result.created, 1);
  assert.deepEqual(result.failed, [{ item: 'b', message: 'Table tasks was not found.' }, { item: 'c', message: 'network down for c' }]);
});
