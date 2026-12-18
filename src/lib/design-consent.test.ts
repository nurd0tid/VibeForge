import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { askConsent, remoteTarget, type ConsentState } from './design-consent.ts';

const rows = [
  { Id: 1, name: 'Here', base_url: 'http://127.0.0.1:11434/v1', is_active: true },
  { Id: 2, name: 'Cloud A', base_url: 'https://a.example/v1' },
  { Id: 3, name: 'Cloud B', base_url: 'https://b.example/v1' },
];
function makeStore() {
  let state: ConsentState = { allowed: {} };
  const shown: string[] = [];
  return { shown, getState: () => state, setState: (change: (state: ConsentState) => Partial<ConsentState>) => { state = { ...state, ...change(state) }; if (state.pending) shown.push(state.pending.name); } };
}
const open = new AbortController().signal;

test('two runs at once with different providers are asked about one after the other, each for its own provider', async () => {
  const store = makeStore();
  const [a, b] = ['2', '3'].map((id) => remoteTarget(rows, id)!);
  assert.equal(remoteTarget(rows, '1'), undefined, 'a provider on this computer needs no question, whatever else runs');
  const answers: Record<string, boolean> = {};
  const runs = [askConsent(store, a, open).then((value) => { answers.a = value; }), askConsent(store, b, open).then((value) => { answers.b = value; }), askConsent(store, a, open, true).then((value) => { answers.again = value; })];
  await turn();
  assert.deepEqual([store.shown, answers], [['Cloud A'], {}], 'the second question does not answer or replace the first');
  store.getState().pending!.answer(true);
  await turn();
  assert.equal(store.getState().pending?.name, 'Cloud B');
  assert.deepEqual(answers, { a: true });
  store.getState().pending!.answer(false);
  await Promise.all(runs);
  assert.deepEqual(answers, { a: true, b: false, again: true });
  assert.deepEqual([store.shown, store.getState().allowed, store.getState().pending], [['Cloud A', 'Cloud B'], { 2: true }, undefined], 'allowing one provider does not allow the other');
});

test('stopping a run withdraws its question, on screen or still waiting, and leaves the other one', async () => {
  const store = makeStore();
  const [first, second] = [new AbortController(), new AbortController()];
  const one = askConsent(store, remoteTarget(rows, '2')!, first.signal);
  const two = askConsent(store, remoteTarget(rows, '3')!, second.signal);
  second.abort();
  assert.equal(await two, false);
  assert.equal(store.getState().pending?.name, 'Cloud A');
  first.abort();
  assert.equal(await one, false);
  assert.deepEqual([store.shown, store.getState()], [['Cloud A'], { allowed: {}, pending: undefined }]);
});
