import assert from 'node:assert/strict';
import test from 'node:test';
import { parseToolCalls, readStreamWithEmit } from './agent-stream.ts';

function sse(content: string) {
  return `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n`;
}

function streamFrom(parts: string[]) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(new TextEncoder().encode(part));
      controller.close();
    },
  });
}

test('a streamed reply emits prose and keeps the tool call separate', async () => {
  const tool = '<tool_use><name>read_file</name><args>{"path":"src/app.ts"}</args></tool_use>';
  const emitted: string[] = [];
  const tools: string[] = [];
  const result = await readStreamWithEmit(
    streamFrom([sse('Hello '), sse(tool), sse(' Done')]),
    (delta) => emitted.push(delta),
    async (xml) => { tools.push(xml); },
  );

  const prose = emitted.join('');
  assert.equal(result.fullText, `Hello ${tool} Done`);
  assert.equal(prose.includes('<tool_use>'), false);
  assert.match(prose, /Hello/);
  assert.match(prose, /Done/);
  assert.equal(tools.length, 1);
  assert.equal(parseToolCalls(tools[0])[0].name, 'read_file');
  assert.equal(parseToolCalls(tools[0])[0].args.path, 'src/app.ts');
});

test('tool calls in a fenced block are parsed too', () => {
  const calls = parseToolCalls('```tool\n{"name":"edit_file","args":{"path":"a.ts"}}\n```');
  assert.equal(calls[0].name, 'edit_file');
  assert.equal(calls[0].args.path, 'a.ts');
});

test('shorthand XML tool calls from OpenAI-compatible models are parsed and hidden', async () => {
  const shorthand = '<app_open_workbench><workbench>Flutter</workbench><instruction>Import the design.</instruction></app_open_workbench>';
  const emitted: string[] = [];
  const result = await readStreamWithEmit(streamFrom([sse('Before '), sse(shorthand), sse(' after')]), (delta) => emitted.push(delta));
  assert.equal(emitted.join(''), 'Before  after');
  assert.deepEqual(parseToolCalls(result.fullText), [{ name: 'app_open_workbench', args: { workbench: 'Flutter', instruction: 'Import the design.' } }]);
});

test('mixed tool formats are hidden from the transcript and parsed in response order', async () => {
  const fenced = '```tool\n{"name":"read_file","args":{"path":"first.ts"}}\n```';
  const xml = '<tool_use><name>read_file</name><args>{"path":"second.ts"}</args></tool_use>';
  const emitted: string[] = [];
  const result = await readStreamWithEmit(
    streamFrom([sse('Start '), sse(fenced.slice(0, 5)), sse(fenced.slice(5)), sse(xml), sse('finish.')]),
    (delta) => emitted.push(delta),
  );
  assert.equal(emitted.join(''), 'Start finish.');
  assert.deepEqual(parseToolCalls(result.fullText).map((call) => call.args.path), ['first.ts', 'second.ts']);
});
