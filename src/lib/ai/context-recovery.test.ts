import assert from 'node:assert/strict';
import test from 'node:test';
import { compactAgentHistoryToCurrentRequest, compactOlderAgentHistory, recoverOversizedAgentContext, isContextWindowRejection } from './context-recovery.ts';

test('compacts old tool payloads only in the provider view and preserves every message', () => {
  const messages = [
    { role: 'user' as const, content: 'Keep this user request.' },
    { role: 'assistant' as const, content: '<tool_use><name>read_file</name></tool_use>' },
    { role: 'user' as const, content: `<tool_result><name>read_file</name><result>${'x'.repeat(2000)}</result></tool_result>` },
    ...Array.from({ length: 8 }, (_, index) => ({ role: (index % 2 ? 'assistant' : 'user') as 'assistant' | 'user', content: `recent ${index}` })),
  ];
  const recovered = recoverOversizedAgentContext(messages);
  assert.equal(recovered.length, messages.length);
  assert.equal(recovered[0].content, messages[0].content);
  assert.match(recovered[2].content, /Older tool output omitted/);
  assert.equal(recovered.at(-1)?.content, messages.at(-1)?.content);
  assert.ok(messages[2].content.length > recovered[2].content.length);
});

test('does nothing when there is no older payload to compact', () => {
  const messages = [{ role: 'user' as const, content: 'current prompt' }];
  assert.equal(recoverOversizedAgentContext(messages), messages);
});

test('recognizes explicit context-size errors, not unrelated provider errors', () => {
  assert.equal(isContextWindowRejection(new Error('Your input exceeds the context window of this model.')), true);
  assert.equal(isContextWindowRejection(new Error('invalid JSON body')), false);
});

test('compacts repeated older conversation only in the provider view and keeps the latest exchange exact', () => {
  const messages = [
    ...Array.from({ length: 18 }, (_, index) => ({
      role: (index % 2 ? 'assistant' : 'user') as 'assistant' | 'user',
      content: `${index % 2 ? 'Old response' : 'Old request'} ${index}: ${'detail '.repeat(70)}`,
    })),
    { role: 'user' as const, content: 'Current design change request must remain whole.' },
    { role: 'assistant' as const, content: 'Current tool call result must remain whole.' },
  ];
  const compacted = compactOlderAgentHistory(messages);
  assert.ok(compacted.length < messages.length);
  assert.match(compacted[0].content, /Earlier conversation summary/);
  assert.equal(compacted.at(-2)?.content, messages.at(-2)?.content);
  assert.equal(compacted.at(-1)?.content, messages.at(-1)?.content);
  assert.equal(messages.length, 20);
  assert.match(messages[0].content, /detail detail/);
});

test('last-resort recovery preserves the latest user request and its attachment while summarizing old tool output', () => {
  const prompt = 'Tolong sesuaikan bagian hero dengan frame Figma ini, pertahankan asset aslinya.';
  const messages = [
    { role: 'user' as const, content: `Permintaan lama ${'detail '.repeat(500)}` },
    { role: 'assistant' as const, content: '<tool_use><name>design_read_images</name></tool_use>' },
    { role: 'user' as const, content: `<tool_result><name>design_read_images</name><result>${'pixels '.repeat(800)}</result></tool_result>` },
    { role: 'user' as const, content: prompt, attachments: [{ kind: 'image' as const, name: 'reference.png', mimeType: 'image/png', data: 'image-bytes' }] },
  ];

  const compacted = compactAgentHistoryToCurrentRequest(messages);
  assert.equal(compacted.length, 1);
  assert.match(compacted[0]!.content, /Current user request, preserved verbatim/);
  assert.ok(compacted[0]!.content.endsWith(prompt));
  assert.equal(compacted[0]!.attachments?.[0]?.name, 'reference.png');
  assert.ok(compacted[0]!.content.length < messages[0]!.content.length + messages[2]!.content.length);
  assert.equal(messages.length, 4);
  assert.equal(messages[3]!.content, prompt);
});
