import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAheadBehind, parseCommitLog, parsePorcelain } from './git-parse.ts';
import { requiresApproval } from './agent-approval.ts';

test('porcelain keeps rename paths and untracked files', () => {
  const changes = parsePorcelain(' M src/app.ts\n?? docs/new.md\nR  old.ts -> new.ts\n');
  assert.equal(changes.length, 3);
  assert.equal(changes[0].status, ' M');
  assert.equal(changes[0].file, 'src/app.ts');
  assert.equal(changes[1].file, 'docs/new.md');
  assert.equal(changes[2].file, 'old.ts -> new.ts');
});

test('ahead and behind counts come from rev-list', () => {
  assert.deepEqual(parseAheadBehind('2\t1\n'), { ahead: 2, behind: 1 });
  assert.deepEqual(parseAheadBehind(''), { ahead: 0, behind: 0 });
});

test('commit log keeps parents for the graph', () => {
  const commits = parseCommitLog('abc1234\tparent1 parent2\tMerge branch\ndef5678\t\tStart\n');
  assert.equal(commits[0].hash, 'abc1234');
  assert.deepEqual(commits[0].parents, ['parent1', 'parent2']);
  assert.equal(commits[0].subject, 'Merge branch');
  assert.deepEqual(commits[1].parents, []);
});

test('manual mode holds file edits and terminal commands', () => {
  assert.equal(requiresApproval('manual', 'edit_file'), true);
  assert.equal(requiresApproval('manual', 'write_file'), true);
  assert.equal(requiresApproval('manual', 'run_command'), true);
  assert.equal(requiresApproval('manual', 'read_file'), false);
  assert.equal(requiresApproval('auto', 'run_command'), false);
});
