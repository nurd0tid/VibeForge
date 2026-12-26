import test from 'node:test';
import assert from 'node:assert/strict';
import { assistantTurnWireContent } from './agent-turn.ts';

test('assistant turn: preserves normal assistant content', () => {
  assert.equal(assistantTurnWireContent('  Done.  ', 0), '  Done.  ');
});

test('assistant turn: tool-only turn does not create a fake no-reply message', () => {
  assert.equal(assistantTurnWireContent('', 2), undefined);
});

test('assistant turn: empty final turn is surfaced as an error instead of a fake reply', () => {
  assert.throws(() => assistantTurnWireContent('  ', 0), /empty response.*prompt is still in the conversation/i);
});
