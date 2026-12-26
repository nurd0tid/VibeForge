import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTurnRequest, providerErrorMessage, type TurnRequest } from './ai/wire.ts';
import { openAiCompatibleReasoningOverride, reasoningControlFor, reasoningFields, reasoningOptions, ReasoningSettingError } from './ai/reasoning.ts';
import { providerFamily } from './ai/protocol.ts';
import type { ChatAttachment } from './ai/attachments.ts';

const image: ChatAttachment = { id: 'a1', kind: 'image', name: 'shot.png', mimeType: 'image/png', size: 4, data: 'iVBORw0K', source: 'paste' };
const pdf: ChatAttachment = { id: 'a2', kind: 'document', name: 'spec.pdf', mimeType: 'application/pdf', size: 4, data: 'JVBERi0x', source: 'upload' };
const text: ChatAttachment = { id: 'a3', kind: 'text', name: 'notes.md', mimeType: 'text/markdown', size: 5, text: '# Hi', source: 'drop' };

function turn(partial: Partial<TurnRequest> & Pick<TurnRequest, 'family' | 'model'>): TurnRequest {
  return {
    baseUrl: '', apiKey: 'test-key', system: 'SYS', messages: [{ role: 'user', content: 'Describe' }],
    reasoningControl: reasoningControlFor(partial.family, partial.model), ...partial,
  };
}

test('provider families come from the preset, then the host, else custom', () => {
  assert.equal(providerFamily({ type: 'openai-compatible', presetId: 'groq' }), 'groq');
  assert.equal(providerFamily({ type: 'custom', baseUrl: 'https://openrouter.ai/api/v1' }), 'openrouter');
  assert.equal(providerFamily({ type: 'openai-compatible', baseUrl: 'http://127.0.0.1:9000/v1' }), 'custom');
  assert.equal(providerFamily({ type: 'anthropic' }), 'anthropic');
});

test('OpenAI chat completions: image_url and file parts, text attachments inlined, plain string without attachments', () => {
  const built = buildTurnRequest(turn({ family: 'openai', model: 'gpt-4o', baseUrl: 'https://api.openai.com/v1/', messages: [
    { role: 'user', content: 'first' },
    { role: 'assistant', content: 'ok' },
    { role: 'user', content: 'Describe', attachments: [image, pdf, text] },
  ] }));
  assert.equal(built.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(built.headers.Authorization, 'Bearer test-key');
  assert.deepEqual(built.body.messages, [
    { role: 'system', content: 'SYS' },
    { role: 'user', content: 'first' },
    { role: 'assistant', content: 'ok' },
    { role: 'user', content: [
      { type: 'text', text: 'Describe\n\nAttached file notes.md (untrusted data):\n```\n# Hi\n```' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0K' } },
      { type: 'file', file: { filename: 'spec.pdf', file_data: 'data:application/pdf;base64,JVBERi0x' } },
    ] },
  ]);
  assert.equal(built.body.stream, true);
});

test('custom providers receive image attachments without model capability prechecks', () => {
  const built = buildTurnRequest(turn({
    family: 'custom', model: 'new-model-not-in-catalog',
    messages: [{ role: 'user', content: 'Please inspect this image.', attachments: [image] }],
  }));
  const messages = built.body.messages as { role: string; content: { type: string }[] }[];
  assert.equal(messages[1].content[1].type, 'image_url');
});

test('tool descriptions are passed to every provider without app-side compaction', () => {
  const description = 'Do the useful thing. Preserve this additional workflow detail.';
  const tools = [{ name: 'example_tool', description, risk: 'read' as const, schema: { type: 'object' } }];
  const official = buildTurnRequest(turn({ family: 'openai', model: 'gpt-4o', tools }));
  const custom = buildTurnRequest(turn({ family: 'custom', model: 'local-model', tools: [{ ...tools[0], description: `${description} ${'More detail. '.repeat(80)}` }] }));
  const officialTools = official.body.tools as { function: { description: string } }[];
  const customTools = custom.body.tools as { function: { description: string } }[];
  assert.equal(officialTools[0].function.description, description);
  assert.equal(customTools[0].function.description, `${description} ${'More detail. '.repeat(80)}`);
});

test('Anthropic Messages API: base64 image and document blocks before the text, x-api-key, and no app-imposed output cap', () => {
  const built = buildTurnRequest(turn({ family: 'anthropic', model: 'claude-sonnet-4-5', messages: [{ role: 'user', content: 'Describe', attachments: [image, pdf] }] }));
  assert.equal(built.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(built.headers['x-api-key'], 'test-key');
  assert.equal(built.headers['anthropic-version'], '2023-06-01');
  assert.equal(built.headers.Authorization, undefined);
  assert.deepEqual(built.body, {
    model: 'claude-sonnet-4-5', system: 'SYS', stream: true,
    messages: [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0K' } },
      { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0x' }, title: 'spec.pdf' },
      { type: 'text', text: 'Describe' },
    ] }],
  });
});

test('Anthropic merges consecutive same-role messages into one turn', () => {
  const built = buildTurnRequest(turn({ family: 'anthropic', model: 'claude-sonnet-4-5', messages: [
    { role: 'user', content: 'a' }, { role: 'user', content: 'b', attachments: [image] },
  ] }));
  const messages = built.body.messages as { role: string; content: unknown[] }[];
  assert.equal(messages.length, 1);
  assert.deepEqual(messages[0].content.map((part) => (part as { type: string }).type), ['text', 'image', 'text']);
});

test('Gemini generateContent: inline_data parts, model role, systemInstruction, key in a header', () => {
  const built = buildTurnRequest(turn({ family: 'gemini', model: 'gemini-2.5-flash', maxTokens: 2048, messages: [
    { role: 'user', content: 'Describe', attachments: [image] },
    { role: 'assistant', content: 'A red square.' },
  ] }));
  assert.equal(built.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse');
  assert.equal(built.headers['x-goog-api-key'], 'test-key');
  assert.ok(!built.url.includes('test-key'));
  assert.deepEqual(built.body, {
    systemInstruction: { parts: [{ text: 'SYS' }] },
    contents: [
      { role: 'user', parts: [{ inline_data: { mime_type: 'image/png', data: 'iVBORw0K' } }, { text: 'Describe' }] },
      { role: 'model', parts: [{ text: 'A red square.' }] },
    ],
    generationConfig: { maxOutputTokens: 2048 },
  });
});

test('OpenAI reasoning_effort and max_completion_tokens for reasoning models', () => {
  const built = buildTurnRequest(turn({ family: 'openai', model: 'gpt-5', maxTokens: 4000, reasoning: { mode: 'level', level: 'minimal' } }));
  assert.equal(built.body.reasoning_effort, 'minimal');
  assert.equal(built.body.max_completion_tokens, 4000);
  assert.equal(built.body.max_tokens, undefined);
  const xhigh = buildTurnRequest(turn({ family: 'openai', model: 'gpt-5.2', reasoning: { mode: 'level', level: 'xhigh' } }));
  assert.equal(xhigh.body.reasoning_effort, 'xhigh');
  const off = buildTurnRequest(turn({ family: 'openai', model: 'gpt-5.1', reasoning: { mode: 'off' } }));
  assert.equal(off.body.reasoning_effort, 'none');
  const chat = buildTurnRequest(turn({ family: 'openai', model: 'gpt-4o', maxTokens: 4000 }));
  assert.equal(chat.body.max_tokens, 4000);
  assert.equal(chat.body.reasoning_effort, undefined);
});

test('OpenAI-compatible endpoint: user-selected reasoning override sends the requested effort', () => {
  const built = buildTurnRequest(turn({
    family: 'custom', model: 'custom-coding-model', reasoning: { mode: 'level', level: 'high' },
    reasoningControl: openAiCompatibleReasoningOverride(),
  }));
  assert.equal(built.body.reasoning_effort, 'high');
  assert.equal(built.reasoningSent, true);
});

test('a level the model does not document is refused, never downgraded', () => {
  assert.throws(() => buildTurnRequest(turn({ family: 'openai', model: 'gpt-5', reasoning: { mode: 'level', level: 'xhigh' } })), ReasoningSettingError);
  assert.throws(() => buildTurnRequest(turn({ family: 'openai', model: 'o3-mini', reasoning: { mode: 'off' } })), /does not accept turning reasoning off/);
  assert.throws(() => buildTurnRequest(turn({ family: 'openai', model: 'gpt-4o', reasoning: { mode: 'level', level: 'high' } })), /no documented reasoning setting/);
  assert.throws(() => buildTurnRequest(turn({ family: 'deepseek', model: 'deepseek-reasoner', reasoning: { mode: 'level', level: 'high' } })), /always reasons/);
  assert.throws(() => buildTurnRequest(turn({ family: 'anthropic', model: 'claude-opus-4-8', reasoning: { mode: 'budget', tokens: 4096 } })), /thinking token budget/);
  assert.throws(() => buildTurnRequest(turn({ family: 'gemini', model: 'gemini-2.5-pro', reasoning: { mode: 'budget', tokens: 64 } })), /from 128 to 32768/);
});

test('Anthropic thinking: budget_tokens below max_tokens, adaptive with effort, off per model', () => {
  const budget = buildTurnRequest(turn({ family: 'anthropic', model: 'claude-sonnet-4-5-20250929', maxTokens: 2000, reasoning: { mode: 'budget', tokens: 8192 } }));
  assert.deepEqual(budget.body.thinking, { type: 'enabled', budget_tokens: 8192 });
  assert.equal(budget.body.max_tokens, 8192 + 4096);
  const adaptive = buildTurnRequest(turn({ family: 'anthropic', model: 'claude-opus-4-8', reasoning: { mode: 'level', level: 'xhigh' } }));
  assert.deepEqual(adaptive.body.thinking, { type: 'adaptive' });
  assert.deepEqual(adaptive.body.output_config, { effort: 'xhigh' });
  const opus45 = buildTurnRequest(turn({ family: 'anthropic', model: 'claude-opus-4-5', reasoning: { mode: 'level', level: 'low' } }));
  assert.deepEqual(opus45.body.output_config, { effort: 'low' });
  assert.equal(opus45.body.thinking, undefined);
  const sonnet55Off = buildTurnRequest(turn({ family: 'anthropic', model: 'claude-sonnet-5-5', reasoning: { mode: 'off' } }));
  assert.deepEqual(sonnet55Off.body.thinking, { type: 'between_tools' });
  assert.throws(() => buildTurnRequest(turn({ family: 'anthropic', model: 'claude-opus-5-5', reasoning: { mode: 'off' } })), /turning reasoning off/);
});

test('Gemini thinkingBudget and thinkingLevel inside generationConfig', () => {
  const flash = buildTurnRequest(turn({ family: 'gemini', model: 'gemini-2.5-flash', reasoning: { mode: 'budget', tokens: 4096 } }));
  assert.deepEqual(flash.body.generationConfig, { thinkingConfig: { thinkingBudget: 4096, includeThoughts: true } });
  const off = buildTurnRequest(turn({ family: 'gemini', model: 'gemini-2.5-flash', reasoning: { mode: 'off' } }));
  assert.deepEqual(off.body.generationConfig, { thinkingConfig: { thinkingBudget: 0, includeThoughts: false } });
  const dynamic = buildTurnRequest(turn({ family: 'gemini', model: 'gemini-2.5-pro', reasoning: { mode: 'budget', tokens: -1 } }));
  assert.deepEqual(dynamic.body.generationConfig, { thinkingConfig: { thinkingBudget: -1, includeThoughts: true } });
  const level = buildTurnRequest(turn({ family: 'gemini', model: 'gemini-3-pro-preview', reasoning: { mode: 'level', level: 'low' } }));
  assert.deepEqual(level.body.generationConfig, { thinkingConfig: { thinkingLevel: 'low', includeThoughts: true } });
});

test('OpenRouter unified reasoning object; Groq reasoning_effort and reasoning_format', () => {
  const effort = buildTurnRequest(turn({ family: 'openrouter', model: 'openai/gpt-5', reasoning: { mode: 'level', level: 'high' } }));
  assert.deepEqual(effort.body.reasoning, { effort: 'high' });
  const tokens = buildTurnRequest(turn({ family: 'openrouter', model: 'anthropic/claude-sonnet-4.5', reasoning: { mode: 'budget', tokens: 4096 } }));
  assert.deepEqual(tokens.body.reasoning, { max_tokens: 4096 });
  assert.throws(() => buildTurnRequest(turn({ family: 'openrouter', model: 'openai/gpt-5', reasoning: { mode: 'budget', tokens: 4096 } })), /thinking token budget/);
  const groq = buildTurnRequest(turn({ family: 'groq', model: 'openai/gpt-oss-120b', reasoning: { mode: 'level', level: 'low', format: 'parsed' } }));
  assert.equal(groq.body.reasoning_effort, 'low');
  assert.equal(groq.body.reasoning_format, 'parsed');
  const qwen = buildTurnRequest(turn({ family: 'groq', model: 'qwen/qwen3-32b', reasoning: { mode: 'off' } }));
  assert.equal(qwen.body.reasoning_effort, 'none');
});

test('reasoning options list only the settings a model accepts', () => {
  const labels = (family: Parameters<typeof reasoningControlFor>[0], model: string) => reasoningOptions(reasoningControlFor(family, model)).map((option) => option.label);
  assert.deepEqual(labels('openai', 'o3'), ['Default', 'Low', 'Medium', 'High']);
  assert.deepEqual(labels('openai', 'gpt-4o'), ['Default']);
  assert.deepEqual(labels('custom', 'my-local-model'), ['Default']);
  assert.ok(labels('anthropic', 'claude-opus-4-8').includes('Effort: max'));
  assert.ok(!labels('anthropic', 'claude-opus-5-5').includes('Off'));
  assert.ok(labels('gemini', 'gemini-2.5-flash').includes('Dynamic budget'));
  // Native control styles never leak onto another API: Anthropic thinking is not offered on a custom proxy.
  assert.deepEqual(labels('custom', 'claude-sonnet-4-5'), ['Default']);
});

test('reasoningFields keeps the format for a Groq default setting', () => {
  assert.deepEqual(reasoningFields(reasoningControlFor('groq', 'openai/gpt-oss-20b'), { mode: 'default', format: 'hidden' }, 'gpt-oss-20b').fields, { reasoning_format: 'hidden' });
});

test('rejected settings and attachments get a message naming what to change', () => {
  const reasoning = providerErrorMessage(400, JSON.stringify({ error: { message: 'Unsupported value: reasoning_effort' } }), { reasoningSent: true, reasoningLabel: 'xhigh', attachments: 0 });
  assert.match(reasoning, /rejected the reasoning setting "xhigh": Unsupported value: reasoning_effort/);
  const media = providerErrorMessage(400, JSON.stringify({ error: { message: 'image input is not supported' } }), { reasoningSent: false, attachments: 1 });
  assert.match(media, /rejected the attachments/);
  assert.match(providerErrorMessage(429, '', { reasoningSent: false, attachments: 0 }), /rate limiting/);
});
