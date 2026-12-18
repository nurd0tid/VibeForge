import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkedTimer, formatWorked } from './workspace-worked-timer.ts';

test('worked timer: label only after a run ends, listeners told once per change', () => {
  const timer = createWorkedTimer();
  let calls = 0;
  const stop = timer.subscribe(() => { calls++; });
  timer.running(false, 0);
  assert.equal(timer.getSnapshot(), '', 'no run yet: no label');
  timer.running(true, 1000);
  timer.running(true, 3000);
  timer.running(false, 66_000);
  assert.equal(timer.getSnapshot(), 'Worked for 1m 5s');
  assert.equal(calls, 1);
  timer.running(true, 70_000);
  assert.equal(timer.getSnapshot(), '', 'a new run clears the label');
  stop();
  timer.running(false, 70_200);
  assert.equal(calls, 2, 'no calls after unsubscribe');
  assert.equal(formatWorked(200), 'Worked for 1s');
});
