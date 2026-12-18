import assert from 'node:assert/strict';
import test from 'node:test';
import { onAppCommand, queueCommand, runPageCommand, takeQueuedCommand } from './app-commands.ts';

test('the most recent page handler runs, and unregistering falls back', () => {
  const calls: string[] = [];
  const offA = onAppCommand('save', () => calls.push('a'));
  const offB = onAppCommand('save', () => calls.push('b'));
  assert.equal(runPageCommand({ action: 'save' }), true);
  offB();
  assert.equal(runPageCommand({ action: 'save' }), true);
  offA();
  assert.equal(runPageCommand({ action: 'save' }), false);
  assert.equal(runPageCommand({}), false);
  assert.deepEqual(calls, ['b', 'a']);
});

test('a queued command is taken once', () => {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  queueCommand({ action: 'show-terminal' }, storage);
  assert.deepEqual(takeQueuedCommand(storage), { action: 'show-terminal' });
  assert.equal(takeQueuedCommand(storage), null);
  store.set('vibeforge.pending-command', '{bad');
  assert.equal(takeQueuedCommand(storage), null);
});
