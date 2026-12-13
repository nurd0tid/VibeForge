import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAheadBehind, parseCommitLog, parseGitGraph, parsePorcelain } from './git-parse.ts';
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

test('NUL-delimited status preserves literal paths and both sides of a rename', () => {
  const status = ['R  folder/renamed → file.ts', 'folder/old file.ts', ' M multi\nline.ts', '?? new -> example.ts', ''].join('\0');
  assert.deepEqual(parsePorcelain(status), [
    { status: 'R ', file: 'folder/renamed → file.ts', originalFile: 'folder/old file.ts' },
    { status: ' M', file: 'multi\nline.ts', originalFile: undefined },
    { status: '??', file: 'new -> example.ts', originalFile: undefined },
  ]);
});

test('commit log keeps parents for the graph', () => {
  const commits = parseCommitLog('abc1234\tparent1 parent2\tMerge branch\ndef5678\t\tStart\n');
  assert.equal(commits[0].hash, 'abc1234');
  assert.deepEqual(commits[0].parents, ['parent1', 'parent2']);
  assert.equal(commits[0].subject, 'Merge branch');
  assert.deepEqual(commits[1].parents, []);
});

test('graph keeps junction rows and commit lane positions', () => {
  const [merge, junction, branch] = parseGitGraph('*   \x1fabc1234\tfirst second\tMerge branch\n|\\  \n| * \x1fsecond\tfirst\tFeature\n');
  assert.deepEqual(merge.commit?.parents, ['first', 'second']);
  assert.deepEqual(junction, { lanes: '|\\  ' });
  assert.equal(branch.lanes, '| * ');
  assert.equal(branch.commit?.subject, 'Feature');
});

test('manual mode holds file edits and terminal commands', () => {
  assert.equal(requiresApproval('manual', 'edit_file'), true);
  assert.equal(requiresApproval('manual', 'write_file'), true);
  assert.equal(requiresApproval('manual', 'run_command'), true);
  assert.equal(requiresApproval('manual', 'read_file'), false);
  assert.equal(requiresApproval('auto', 'run_command'), false);
});
