import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

const tool = (name, args) => `<tool_use><name>${name}</name><args>${JSON.stringify(args)}</args></tool_use>`;
const fencedTool = (name, args) => '```tool\n' + JSON.stringify({ name, args }) + '\n```';
const before = "export const greeting = 'before';";
const changeGreeting = (value) => ({ path: 'fixture.ts', old_string: before, new_string: `export const greeting = '${value}';` });
const read = tool('read_file', { path: 'fixture.ts' });
const plan = '## Objective\nUpdate the fixture greeting\n\n## Steps\n1. Change the exported greeting.\n2. Add a review note.\n\n## Files\n- fixture.ts\n- review-note.ts\n\n## Risks\nKeep unrelated lines.';

// OpenAI chat content is a string, or an array of parts when images or files are attached.
const textOf = (content) => typeof content === 'string' ? content : Array.isArray(content) ? content.filter((part) => part.type === 'text').map((part) => part.text).join('\n') : '';
const imagesOf = (content) => Array.isArray(content) ? content.filter((part) => part.type === 'image_url').map((part) => {
  const match = /^data:([^;]+);base64,(.*)$/.exec(part.image_url?.url ?? '');
  return match ? { mimeType: match[1], bytes: Buffer.from(match[2], 'base64').length } : { mimeType: 'unknown', bytes: 0 };
}) : [];

function replyFor(scenario, results, context = {}) {
  switch (scenario) {
    case 'VISION': {
      // The image must arrive as an OpenAI image_url part; without it the fixture says so instead of acting.
      if (!context.images?.length) return 'No image reached the model.';
      if (results.length) return `Created the card from the attached ${context.images[0].mimeType} image.`;
      const [image] = context.images;
      return 'Building the card from the image.\n' +
        tool('design_create_frame', { name: 'Vision Card', x: 40, y: 40, width: 320, height: 200, fill: '#ffffff', cornerRadius: 16 }) +
        tool('design_create_rectangle', { name: 'Vision Swatch', x: 72, y: 72, width: 96, height: 96, fill: '#e11d48', cornerRadius: 12 }) +
        tool('design_create_text', { name: 'Vision Caption', text: `Seen: ${image.mimeType}, ${image.bytes} bytes`, x: 184, y: 104, fontSize: 14 });
    }
    case 'WIDGET': {
      // Read the page first, then add the Text to the Column the read returned, as a model would.
      if (results.length === 0) return tool('builder_read_page', {});
      if (results.length === 1) {
        const column = results[0].match(/"id": "([0-9a-f-]{36})",\s*"type": "Column"/)?.[1];
        return column ? tool('builder_add_widget', { widgetType: 'Text', parentId: column, props: { text: 'Added by the fixture agent' } }) : 'No Column on this page.';
      }
      return 'Added the Builder widget.';
    }
    case 'VERIFYTOOL':
      return tool('capability_echo', { value: 'vf-check' });
    case 'REASON':
      return `Reasoning setting received: ${context.reasoning ?? 'none'}.`;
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
    // OpenRouter-style metadata, so capability detection reads it the way it reads a real endpoint's.
    response.end(JSON.stringify({ data: [
      { id: 'desktop-agent-fixture', context_length: 65536, architecture: { input_modalities: ['text', 'image'] }, supported_parameters: ['tools', 'temperature'] },
      { id: 'o3-mini', context_length: 200000, architecture: { input_modalities: ['text'] }, supported_parameters: ['tools', 'reasoning'] },
    ] }));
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
  const user = userMessages.findLast((message) => !textOf(message.content).startsWith('<tool_result>'));
  const results = userMessages.slice(userMessages.indexOf(user) + 1).map((message) => textOf(message.content));
  const prompt = textOf(user?.content);
  const parsed = JSON.parse(body);
  const context = { images: imagesOf(user?.content), reasoning: parsed.reasoning_effort ?? (parsed.reasoning ? JSON.stringify(parsed.reasoning) : undefined) };
  const scenario = prompt.startsWith('Implement this plan.') ? 'BUILD' : prompt.startsWith('Call capability_echo') ? 'VERIFYTOOL' : prompt.match(/E2E_([A-Z]+)/)?.[1] || 'CHAT';
  const mode = textOf(messages[0]?.content).match(/## MODE: ([A-Z]+)/)?.[1] || 'AGENT';
  const outcomes = results.join('\n').match(/<result>([\s\S]*?)<\/result>/g)?.map((result) => result.slice(8, -9));
  console.log(JSON.stringify({ scenario, mode, iteration: results.length, outcomes, images: context.images, reasoning: context.reasoning, editedPlan: scenario === 'BUILD' && prompt.includes('E2E_EDITED_DRAFT') }));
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
  const text = replyFor(scenario, results, context);
  if (scenario === 'REASON') response.write('data: ' + JSON.stringify({ choices: [{ delta: { reasoning_content: 'Fixture reasoning stream. ' } }] }) + '\n\n');
  const split = Math.min(14, text.length);
  emit(text.slice(0, split));
  try {
    await delay(scenario === 'STOP' || scenario === 'SWITCH' || scenario === 'SLOW' ? 12000 : 350, undefined, { signal: closed.signal });
    emit(text.slice(split));
    response.end('data: [DONE]\n\n');
  } catch (error) {
    if (error.name !== 'AbortError') throw error;
  }
}).listen(port, '127.0.0.1', () => console.log(`Desktop fixture listening on 127.0.0.1:${port}`));
