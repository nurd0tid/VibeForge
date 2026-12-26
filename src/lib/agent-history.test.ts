import assert from 'node:assert/strict';
import test from 'node:test';
import { needsPermission, sendable, shareWith, withhold, withholdPrivate, type KeptMessage } from './agent-history.ts';

const chat: KeptMessage[] = [
  { role: 'user', content: 'list layers', private: false },
  { role: 'assistant', content: 'Title, Price', private: true },
  { role: 'user', content: 'next question', private: false },
];

test('earlier private messages need permission once per provider, and unmarked ones count as private', () => {
  assert.equal(needsPermission(chat.slice(0, 2), '7'), true);
  assert.equal(needsPermission(chat.slice(0, 1), '7'), false);
  assert.equal(needsPermission([{ role: 'assistant', content: 'from an older version' }], '7'), true);
  const held = withhold(chat, 2, '7');
  assert.equal(needsPermission(held.slice(0, 2), '7'), false);
  assert.equal(needsPermission(held.slice(0, 2), '8'), true, 'another provider is asked about separately');
});

test('withheld messages do not reach that provider until it is allowed, and the marks never leave', () => {
  const held = withhold(chat, 2, '7');
  const sent = sendable(held, '7', false);
  assert.equal(sent.length, 1);
  assert.match(sent[0].content, /^\[Earlier messages.*\]\n\nnext question$/);
  assert.doesNotMatch(JSON.stringify(sent), /Price|private|withheldFrom/);
  assert.equal(sendable(held, '8', false).length, 3);
  assert.deepEqual(sendable(held, '7', true).map(({ content }) => content), chat.map(({ content }) => content));
});

test('provider history keeps all user and assistant turns in order', () => {
  const wire: KeptMessage[] = [
    { role: 'user', content: 'Fix the hero and categories.' },
    { role: 'assistant', content: 'I inspected the Figma frames.' },
    { role: 'user', content: 'Edit only the hero and categories, preserve everything else.' },
  ];
  assert.deepEqual(sendable(wire, '7', true).map((message) => message.content), [
    'Fix the hero and categories.',
    'I inspected the Figma frames.',
    'Edit only the hero and categories, preserve everything else.',
  ]);
});

test('provider approval follows the session across workbenches without exposing it to another provider', () => {
  const approved = shareWith([
    { role: 'user', content: 'Understand this design', private: false },
    { role: 'assistant', content: 'The page has a hero and six cards.', private: true },
    { role: 'assistant', content: 'handoff tool result', private: true },
  ], 3, 'design-provider');

  assert.equal(needsPermission(approved, 'design-provider'), false);
  assert.equal(needsPermission(approved, 'other-provider'), true);
  assert.deepEqual(sendable(approved, 'design-provider', false).map(({ content }) => content), [
    'Understand this design', 'The page has a hero and six cards.', 'handoff tool result',
  ]);
  const otherProviderHistory = sendable(withholdPrivate(approved, 3, 'other-provider'), 'other-provider', false);
  assert.equal(otherProviderHistory.length, 1);
  assert.match(otherProviderHistory[0].content, /Understand this design$/);
});

test('denying private context keeps the user prompt available for a workbench handoff', () => {
  const wire: KeptMessage[] = [
    { role: 'user', content: 'Build this design in the project', private: false },
    { role: 'assistant', content: 'Private design inspection', private: true },
    { role: 'assistant', content: 'Open the workspace', private: true },
  ];
  const held = withholdPrivate(wire, wire.length, 'workspace-provider');
  const handoffHistory = sendable(held, 'workspace-provider', false);
  assert.equal(handoffHistory.length, 1);
  assert.match(handoffHistory[0].content, /Build this design in the project$/);
});
