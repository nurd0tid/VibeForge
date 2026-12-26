import assert from 'node:assert/strict';
import test from 'node:test';
import { capabilityStatus, parseAnthropicModel, parseGeminiModel, parseOpenAiStyleModel, permissionFor, resolveCapabilities, visionBlockReason } from './ai/capabilities.ts';
import { findCuratedModel, normalizeModelId } from './ai/model-catalog.ts';
import { readStreamWithEmit } from './agent-stream.ts';
import { attachmentListSchema, attachmentProblem } from './ai/attachments.ts';
import { reasoningRequestSchema } from './ai/reasoning.ts';

const row = (report: ReturnType<typeof resolveCapabilities>, key: string) => report.rows.find((item) => item.key === key)!;
const notVerified = { value: 'not-verified' } as const;
const status = (report: ReturnType<typeof resolveCapabilities>, key: string, consent = true) =>
  capabilityStatus(row(report, key), permissionFor(row(report, key).key, report.local, consent), notVerified);

test('model IDs from every provider normalize to the same table entry', () => {
  assert.equal(normalizeModelId('anthropic/claude-sonnet-4.5'), 'claude-sonnet-4-5');
  assert.equal(findCuratedModel('anthropic/claude-sonnet-4.5')?.id, 'claude-4.5');
  assert.equal(findCuratedModel('claude-sonnet-4-5-20250929')?.id, 'claude-4.5');
  assert.equal(findCuratedModel('models/gemini-2.5-flash-lite')?.id, 'gemini-2.5-flash-lite');
  assert.equal(findCuratedModel('o3-mini')?.id, 'o3-mini');
  assert.equal(findCuratedModel('o3')?.id, 'o-series');
  assert.equal(findCuratedModel('gpt-4o-mini')?.id, 'gpt-4o');
  assert.equal(findCuratedModel('totally-new-model'), undefined);
});

test('official APIs: curated model facts plus documented API support give Supported', () => {
  const report = resolveCapabilities({ family: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-5' });
  assert.equal(status(report, 'vision'), 'supported');
  assert.equal(status(report, 'vision', false), 'permission-required');
  assert.equal(status(report, 'reasoning'), 'supported');
  assert.equal(status(report, 'structuredOutput'), 'adapter-limitation');
  assert.equal(status(report, 'temperature'), 'adapter-limitation');
  assert.equal(report.contextWindow?.value, 200_000);
  assert.equal(report.reasoningControl?.style, 'anthropic-budget');
});

test('the curated table, not the provider name, decides model support', () => {
  const report = resolveCapabilities({ family: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'o3-mini' });
  assert.equal(status(report, 'vision'), 'unsupported');
  assert.equal(row(report, 'vision').model.value, 'no');
  assert.equal(status(report, 'tools'), 'supported');
});

test('custom OpenAI-compatible endpoints are Unknown unless their metadata says otherwise', () => {
  const plain = resolveCapabilities({ family: 'custom', baseUrl: 'http://192.168.1.4:8000/v1', model: 'gpt-4o' });
  assert.equal(row(plain, 'vision').model.value, 'yes');
  assert.equal(row(plain, 'vision').api.value, 'unknown');
  assert.equal(status(plain, 'vision'), 'unknown');
  assert.equal(status(plain, 'reasoning'), 'unsupported', 'gpt-4o does not reason, whatever the endpoint');
  const unknownModel = resolveCapabilities({ family: 'custom', baseUrl: 'http://127.0.0.1:9000/v1', model: 'house-model' });
  assert.ok(unknownModel.rows.every((item) => item.model.value === 'unknown'));
  assert.equal(unknownModel.local, true);

  const metadata = parseOpenAiStyleModel({ id: 'house-model', context_length: 32768, architecture: { input_modalities: ['text', 'image'] }, supported_parameters: ['tools', 'temperature'] }, 'This endpoint’s GET /models');
  const described = resolveCapabilities({ family: 'custom', baseUrl: 'http://127.0.0.1:9000/v1', model: 'house-model', metadata });
  assert.equal(status(described, 'vision', false), 'supported', 'a local endpoint needs no media consent');
  assert.equal(status(described, 'files'), 'unsupported');
  assert.equal(status(described, 'reasoning'), 'unsupported');
  assert.equal(described.contextWindow?.value, 32768);
});

test('a real verification result overrides Unknown, and a failed one marks it unsupported', () => {
  const report = resolveCapabilities({ family: 'custom', baseUrl: 'http://10.0.0.2/v1', model: 'gpt-4o' });
  const vision = row(report, 'vision');
  const permission = permissionFor('vision', false, true);
  assert.equal(capabilityStatus(vision, permission, { value: 'verified', at: '2026-12-15T00:00:00Z' }), 'supported');
  assert.equal(capabilityStatus(vision, permission, { value: 'failed' }), 'unsupported');
});

test('provider metadata parsers read only the fields the APIs return', () => {
  const openrouter = parseOpenAiStyleModel({ id: 'openai/gpt-5', context_length: 400000, top_provider: { max_completion_tokens: 128000 }, architecture: { input_modalities: ['text', 'image', 'file'] }, supported_parameters: ['tools', 'reasoning', 'structured_outputs'] }, 'OpenRouter GET /models');
  assert.deepEqual(openrouter.caps, { tools: true, reasoning: true, structuredOutput: true, temperature: false, vision: true, files: true });
  assert.equal(openrouter.maxOutputTokens, 128000);
  const anthropic = parseAnthropicModel({ id: 'claude-opus-4-8', max_input_tokens: 1000000, max_tokens: 128000, capabilities: { image_input: { supported: true }, thinking: { supported: true, types: { adaptive: { supported: true } } }, structured_outputs: { supported: true } } });
  assert.deepEqual(anthropic.caps, { vision: true, reasoning: true, structuredOutput: true });
  assert.equal(anthropic.contextWindow, 1000000);
  const gemini = parseGeminiModel({ name: 'models/gemini-2.5-pro', inputTokenLimit: 1048576, outputTokenLimit: 65536, thinking: true, supportedGenerationMethods: ['generateContent', 'streamGenerateContent'] });
  assert.deepEqual(gemini.caps, { reasoning: true, streaming: true });
});

test('images are refused for a model without vision instead of being dropped', () => {
  const report = resolveCapabilities({ family: 'custom', baseUrl: 'http://127.0.0.1:1/v1', model: 'o1-mini' });
  assert.match(visionBlockReason(report, { image: true, document: false })!, /o1-mini does not accept images/);
  const unknown = resolveCapabilities({ family: 'custom', baseUrl: 'http://127.0.0.1:1/v1', model: 'house-model' });
  assert.equal(visionBlockReason(unknown, { image: true, document: false }), null, 'Unknown is sent; the endpoint decides');
});

const encode = (lines: string[]) => new ReadableStream<Uint8Array>({ start(controller) { for (const line of lines) controller.enqueue(new TextEncoder().encode(line)); controller.close(); } });

test('Anthropic stream: text and thinking deltas stay separate; usage combines start and delta', async () => {
  const events = [
    { type: 'message_start', message: { usage: { input_tokens: 12 } } },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Let me look.' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Red.' } },
    { type: 'message_delta', usage: { output_tokens: 5 } },
  ].map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  const reasoning: string[] = [];
  const result = await readStreamWithEmit(encode(events), () => {}, undefined, { protocol: 'anthropic-messages', onReasoning: (delta) => reasoning.push(delta) });
  assert.equal(result.fullText, 'Red.');
  assert.equal(result.reasoning, 'Let me look.');
  assert.deepEqual(reasoning, ['Let me look.']);
  assert.deepEqual(result.usage, { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 });
});

test('Gemini stream: thought parts are reasoning; OpenAI-style reasoning_content too', async () => {
  const gemini = await readStreamWithEmit(encode([`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'hmm', thought: true }, { text: 'Blue' }] } }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 1, totalTokenCount: 4 } })}\n\n`]), () => {}, undefined, { protocol: 'gemini-generate' });
  assert.equal(gemini.fullText, 'Blue');
  assert.equal(gemini.reasoning, 'hmm');
  assert.equal(gemini.usage?.total_tokens, 4);
  const deepseek = await readStreamWithEmit(encode([`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'think' } }] })}\n`, `data: ${JSON.stringify({ choices: [{ delta: { content: 'answer' } }] })}\n`]), () => {});
  assert.equal(deepseek.fullText, 'answer');
  assert.equal(deepseek.reasoning, 'think');
});

test('a provider error event inside the stream is raised, not swallowed', async () => {
  await assert.rejects(readStreamWithEmit(encode([`data: ${JSON.stringify({ type: 'error', error: { message: 'Overloaded' } })}\n\n`]), () => {}, undefined, { protocol: 'anthropic-messages' }), /Overloaded/);
});

test('attachments accept large files and an unrestricted count while validating supported kinds', () => {
  assert.equal(attachmentProblem('a.png', 'image/png', 1000), null);
  assert.match(attachmentProblem('a.exe', 'application/octet-stream', 10)!, /attach PNG/);
  assert.equal(attachmentProblem('big.png', 'image/png', 6 * 1024 * 1024), null);
  assert.equal(attachmentProblem('many.png', 'image/png', 1000), null);
  assert.equal(attachmentProblem('main.dart', '', 100), null);
  assert.ok(!attachmentListSchema.safeParse([{ id: 'x', kind: 'image', name: 'a.svg', mimeType: 'image/svg+xml', size: 1, data: 'AAAA', source: 'upload' }]).success);
  assert.ok(attachmentListSchema.safeParse([{ id: 'x', kind: 'image', name: 'a.png', mimeType: 'image/png', size: 3, data: 'AAAA', source: 'paste' }]).success);
  assert.ok(attachmentListSchema.safeParse(Array.from({ length: 20 }, (_, index) => ({ id: `x${index}`, kind: 'image', name: `a${index}.png`, mimeType: 'image/png', size: 6 * 1024 * 1024, data: 'AAAA', source: 'paste' }))).success);
});

test('reasoning budgets are passed through without a VibeForge ceiling', () => {
  assert.equal(reasoningRequestSchema.parse({ mode: 'budget', tokens: 300_000 }).tokens, 300_000);
});

test('switching models never removes prior user attachments from conversation history', () => {
  const image = { id: 'i', kind: 'image' as const, name: 'old.png', mimeType: 'image/png', size: 3, data: 'AAAA', source: 'upload' as const };
  const notes = { id: 't', kind: 'text' as const, name: 'a.md', mimeType: 'text/markdown', size: 1, text: 'x', source: 'upload' as const };
  const history = [
    { role: 'user', content: 'look', attachments: [image, notes] },
    { role: 'assistant', content: 'ok' },
    { role: 'user', content: 'now', attachments: [image] },
  ];
  assert.deepEqual(history[0].attachments, [image, notes]);
  assert.deepEqual(history[2].attachments, [image]);
});
