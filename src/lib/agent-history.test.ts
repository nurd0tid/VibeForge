import assert from 'node:assert/strict';
import test from 'node:test';
import { needsPermission, sendable, withhold, withoutHandoffPrompts, type KeptMessage } from './agent-history.ts';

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

test('legacy generated handoff prompts are omitted while the actual user request remains', () => {
  const wire: KeptMessage[] = [
    { role: 'user', content: 'Fix the hero and categories.' },
    { role: 'assistant', content: 'I inspected the Figma frames.' },
    { role: 'user', content: 'Edit only the hero and categories, preserve everything else.' },
  ];
  const transcript = [
    { role: 'user', text: 'Fix the hero and categories.' },
    { role: 'assistant', text: 'I inspected the Figma frames.' },
    { role: 'user', text: 'Edit only the hero and categories, preserve everything else.', handoff: { from: 'Design Studio', to: 'Code Workspace' } },
  ];
  assert.deepEqual(withoutHandoffPrompts(wire, transcript).map((message) => message.content), [
    'Fix the hero and categories.',
    'I inspected the Figma frames.',
  ]);
});
