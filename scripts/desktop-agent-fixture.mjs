import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

const tool = (name, args) => `<tool_use><name>${name}</name><args>${JSON.stringify(args)}</args></tool_use>`;
const fencedTool = (name, args) => '```tool\n' + JSON.stringify({ name, args }) + '\n```';
const before = "export const greeting = 'before';";
const changeGreeting = (value) => ({ path: 'fixture.ts', old_string: before, new_string: `export const greeting = '${value}';` });
const read = tool('read_file', { path: 'fixture.ts' });
const plan = '## Objective\nUpdate the fixture greeting\n\n## Steps\n1. Change the exported greeting.\n2. Add a review note.\n\n## Files\n- fixture.ts\n- review-note.ts\n\n## Risks\nKeep unrelated lines.';

function replyFor(scenario, results) {
  switch (scenario) {
    case 'BUILD':
      return results.length ? 'Build finished with both file changes.' : 'Applying the reviewed plan.\n' +
        tool('edit_file', changeGreeting('built')) +
        tool('write_file', { path: 'review-note.ts', content: "export const review = 'created';\n" });
    case 'ASK':
      return results.length ? 'Ask read the fixture and left it unchanged.' : read +
        fencedTool('edit_file', changeGreeting('ask-must-not-write')) +
        tool('run_command', { command: 'printf blocked > ask-must-not-run.txt' });
    case 'PLAN':
      return results.length ? plan : read +
        fencedTool('write_file', { path: 'plan-must-not-write.txt', content: 'blocked' });
    case 'DEBUG':
      if (results.length === 0) {
        return 'Reproducing the failure.\n' + read +
          fencedTool('run_command', { command: 'printf "fixture failure\\n" >&2; exit 7' });
      }
      if (results.length === 1) return fencedTool('edit_file', changeGreeting('debugged'));
      return 'Debug found the fixture failure and applied the correction.';
    case 'MANUAL':
      return results.length ? 'Manual run continued after Allow and Skip.' :
        tool('edit_file', changeGreeting('approved')) +
        tool('write_file', { path: 'manual-skip.ts', content: 'should stay absent' });
    case 'CONFLICT':
      return results.length ? 'Conflict fixture edit finished.' : tool('edit_file', changeGreeting('conflict'));
    case 'MISSING':
      return results.length ? 'The attempted edit failed without changing the file.' :
        tool('edit_file', { ...changeGreeting('failed'), old_string: 'missing original text' });
    case 'STOP':
    case 'SWITCH':
      return `${scenario} partial response.`;
    default:
      return 'Desktop fixture response.';
  }
}

const port = Number(process.argv[2] || 39875);
http.createServer(async (request, response) => {
  if (request.url === '/v1/models') {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ data: [{ id: 'desktop-agent-fixture' }] }));
    return;
  }
  if (request.url !== '/v1/chat/completions' || request.method !== 'POST') {
    response.writeHead(404).end();
    return;
  }
  let body = '';
  for await (const chunk of request) body += chunk;
  const { messages } = JSON.parse(body);
  const userMessages = messages.filter((message) => message.role === 'user');
  const user = userMessages.findLast((message) => !message.content.startsWith('<tool_result>'));
  const results = userMessages.slice(userMessages.indexOf(user) + 1).map((message) => message.content);
  const prompt = user?.content ?? '';
  const scenario = prompt.startsWith('Implement this plan.') ? 'BUILD' : prompt.match(/E2E_([A-Z]+)/)?.[1] || 'CHAT';
  const mode = messages[0]?.content.match(/## MODE: ([A-Z]+)/)?.[1] || 'AGENT';
  const outcomes = results.join('\n').match(/<result>([\s\S]*?)<\/result>/g)?.map((result) => result.slice(8, -9));
  console.log(JSON.stringify({ scenario, mode, iteration: results.length, outcomes, editedPlan: scenario === 'BUILD' && prompt.includes('E2E_EDITED_DRAFT') }));
  if (scenario === 'RATE') {
    response.writeHead(429).end('fixture rate limit');
    return;
  }
  const started = Date.now();
  const closed = new AbortController();
  response.once('close', () => {
    closed.abort();
    console.log(JSON.stringify({ scenario, closed: true, completed: response.writableEnded, elapsedMs: Date.now() - started }));
  });
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const emit = (content) => response.write('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n');
  const text = replyFor(scenario, results);
  const split = Math.min(14, text.length);
  emit(text.slice(0, split));
  try {
    await delay(scenario === 'STOP' || scenario === 'SWITCH' ? 12000 : 350, undefined, { signal: closed.signal });
    emit(text.slice(split));
    response.end('data: [DONE]\n\n');
  } catch (error) {
    if (error.name !== 'AbortError') throw error;
  }
}).listen(port, '127.0.0.1', () => console.log(`Desktop fixture listening on 127.0.0.1:${port}`));
