import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { decodeMappings, logpointCondition, SourceMap } from './debug-sourcemap.ts';

test('source map mappings decode and map both ways', () => {
  // gen line 0: col 0 -> src 0 line 0 col 0; col 4 -> line 0 col 6. gen line 1: col 2 -> line 2 col 2. gen line 2 has no mapping.
  const lines = decodeMappings('AAAA,IAAM;EAEJ;');
  assert.deepEqual(lines[0], [[0, 0, 0, 0], [4, 0, 0, 6]]);
  assert.deepEqual(lines[1], [[2, 0, 2, 2]]);
  const sourceRoot = path.resolve('/project/src');
  const sourceFile = path.join(sourceRoot, 'a.ts');
  const map = new SourceMap({ sources: ['a.ts'], mappings: 'AAAA,IAAM;EAEJ;' }, sourceRoot);
  assert.equal(map.sources[0], sourceFile);
  assert.deepEqual(map.generatedFor(0, 2), { line: 1, column: 2, originalLine: 2 });
  assert.deepEqual(map.generatedFor(0, 1), { line: 1, column: 2, originalLine: 2 }, 'a line without code snaps to the next mapped line');
  assert.equal(map.generatedFor(0, 50), null);
  assert.deepEqual(map.originalFor(0, 5), { path: sourceFile, line: 0, column: 6 });
  assert.equal(map.originalFor(2, 0), null);
  assert.throws(() => decodeMappings('A!'), /invalid/);
});

test('a logpoint message becomes a condition that logs and never pauses', () => {
  const condition = logpointCondition('value `x` is {x} and ${ \\ end');
  const logs: string[] = [];
  const result = new Function('x', 'console', `return ${condition};`)(4, { log: (text: string) => logs.push(text) });
  assert.equal(result, false);
  assert.deepEqual(logs, ['value `x` is 4 and ${ \\ end'], 'backticks, ${ and backslashes stay literal');
  const dollar: string[] = [];
  new Function('x', 'console', `return ${logpointCondition('cost ${x}')};`)(4, { log: (text: string) => dollar.push(text) });
  assert.deepEqual(dollar, ['cost $4'], 'a "$" before an expression stays a literal dollar');
  const guarded = logpointCondition('hit {n}', 'n > 1');
  const out: string[] = [];
  for (const n of [1, 2]) new Function('n', 'console', `return ${guarded};`)(n, { log: (text: string) => out.push(text) });
  assert.deepEqual(out, ['hit 2']);
  const failing = logpointCondition('bad {missing.value}');
  const errors: string[] = [];
  new Function('console', `return ${failing};`)({ log: (text: string) => errors.push(text) });
  assert.match(errors[0], /^bad <.*missing/);
});

test('hit conditions: number, comparisons and modulo; counted only when the condition holds; invalid text refused', async () => {
  const { breakpointExpression, hitConditionCheck } = await import('./debug-sourcemap.ts');
  assert.equal(hitConditionCheck('3'), 'n === 3');
  assert.equal(hitConditionCheck('>= 5'), 'n >= 5');
  assert.equal(hitConditionCheck('%2'), 'n % 2 === 0');
  assert.throws(() => hitConditionCheck('soon'), /not a hit count/);
  assert.throws(() => hitConditionCheck('%0'), /above 0/);
  const run = (expression: string, values: number[]) => {
    const scope = globalThis as { __vibeforgeHits?: unknown };
    delete scope.__vibeforgeHits;
    const logs: string[] = [];
    const pauses = values.map((i) => new Function('i', 'console', `return ${expression};`)(i, { log: (text: string) => logs.push(text) }));
    return { pauses, logs };
  };
  assert.deepEqual(run(breakpointExpression({ hitCondition: '3' }, 'k')!, [0, 1, 2, 3]).pauses, [false, false, true, false]);
  assert.deepEqual(run(breakpointExpression({ hitCondition: '%2', condition: 'i > 1' }, 'k')!, [0, 1, 2, 3, 4, 5]).pauses, [false, false, false, true, false, true], 'only hits where i > 1 are counted');
  const logged = run(breakpointExpression({ hitCondition: '>= 2', logMessage: 'i={i}' }, 'k')!, [7, 8, 9]);
  assert.deepEqual(logged.pauses, [false, false, false]);
  assert.deepEqual(logged.logs, ['i=8', 'i=9']);
  assert.equal(breakpointExpression({ condition: 'i > 1' }, 'k'), 'i > 1');
  assert.equal(breakpointExpression({}, 'k'), undefined);
});
