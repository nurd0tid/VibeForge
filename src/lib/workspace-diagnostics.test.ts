import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWorkspaceProblem } from './workspace-diagnostics.ts';

test('parses Flutter, Dart machine output, and TypeScript diagnostics', () => {
  const root = '/tmp/project';
  assert.deepEqual(parseWorkspaceProblem('ERROR|COMPILE_TIME_ERROR|UNDEFINED_IDENTIFIER|/tmp/project/a.dart|6|9|1|Undefined name', root), { file: '/tmp/project/a.dart', severity: 'error', source: 'Dart', line: 6, column: 9, message: 'Undefined name' });
  assert.equal(parseWorkspaceProblem('src/example.ts(2,7): error TS2322: Wrong type', root)?.source, 'TS2322');
  assert.equal(parseWorkspaceProblem('   info • Avoid print • lib/main.dart:4:15 • avoid_print', root)?.line, 4);
  assert.equal(parseWorkspaceProblem('../other.ts(1,1): error TS1000: Error', root), undefined);
});
