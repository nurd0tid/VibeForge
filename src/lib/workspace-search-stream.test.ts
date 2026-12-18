import assert from 'node:assert/strict';
import test from 'node:test';
import { createSearchStream } from './workspace-search-stream.ts';

function ndjson(lines: unknown[], delays: number[] = []) {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const [index, line] of lines.entries()) {
        if (delays[index]) await new Promise((resolve) => setTimeout(resolve, delays[index]));
        controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
      }
      controller.close();
    },
  });
}

test('search stream: debounced, newest request wins, results and summary published, null clears', async () => {
  const bodies: string[] = [];
  const store = createSearchStream({
    debounceMs: 20, flushMs: 0,
    fetcher: async (_url, init) => {
      bodies.push(String(init.body));
      const query = JSON.parse(String(init.body)).query;
      return new Response(ndjson([{ type: 'file', file: `${query}.ts`, hash: 'h', matches: [] }, { type: 'done', files: 1, matches: 0, searched: 3, truncated: false, durationMs: 1 }]));
    },
  });
  let notified = 0;
  store.subscribe(() => { notified++; });
  store.request({ query: 'a' });
  store.request({ query: 'ab' });
  assert.equal(store.getSnapshot().busy, true);
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(bodies.length, 1, 'the first request was cancelled during the debounce');
  const done = store.getSnapshot();
  assert.deepEqual(done.results.map((result) => result.file), ['ab.ts']);
  assert.equal(done.summary?.searched, 3);
  assert.equal(done.busy, false);
  assert.equal(done.generation, 1);
  assert.ok(notified > 0);
  store.request(null);
  assert.deepEqual(store.getSnapshot().results, []);
  assert.equal(store.getSnapshot().summary, null);
});

test('search stream: a server error and a failed response show a message; an aborted run publishes nothing late', async () => {
  const store = createSearchStream({ debounceMs: 0, fetcher: async () => new Response(JSON.stringify({ error: 'Bad pattern.' }), { status: 400 }) });
  store.request({ query: '(' });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(store.getSnapshot().message, 'Bad pattern.');
  assert.equal(store.getSnapshot().busy, false);

  const slow = createSearchStream({ debounceMs: 0, flushMs: 0, fetcher: async () => new Response(ndjson([{ type: 'file', file: 'late.ts', hash: 'h', matches: [] }], [80])) });
  slow.request({ query: 'x' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  slow.request(null);
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.deepEqual(slow.getSnapshot().results, [], 'late results of a cancelled search are dropped');
  assert.equal(slow.getSnapshot().busy, false);
});
