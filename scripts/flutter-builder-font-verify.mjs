// A generated web app shows its text with no request to any other server: a release build and a debug run (the way the
// web preview starts it) of real Flutter, opened in a headless Chrome that can reach only this computer. The debug run
// without the font is opened too, as proof that the check sees the request to Google's font server.
// Usage: node scripts/flutter-builder-font-verify.mjs [screenshot folder]
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { entryPoint, generate } from '../src/lib/flutter-builder/dart.ts';
import { createDocument } from '../src/lib/flutter-builder/model.ts';

const { makeDartFormatter, makeFlutterBuilder } = createRequire(import.meta.url)('../desktop/flutter-builder.cjs');
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const flutter = await fs.realpath(process.env.FLUTTER ?? spawnSync('which', ['flutter'], { encoding: 'utf8' }).stdout.trim());
const sdk = path.resolve(flutter, '..', '..');
const workspace = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-font-')));
const project = path.join(workspace, 'words');
const shots = process.argv[2];
const run = (args, cwd = project) => {
  const result = spawnSync(flutter, args, { cwd, encoding: 'utf8', env: { ...process.env, CI: 'true' } });
  if (result.status !== 0) throw new Error(`flutter ${args.join(' ')} failed\n${`${result.stdout}\n${result.stderr}`.slice(-6000)}`);
};
const build = () => run(['build', 'web', '--release', '--no-pub', '--no-web-resources-cdn']);

/** A server of this script for the release build. */
async function serveBuild() {
  const folder = path.join(project, 'build', 'web');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' };
  const server = http.createServer(async (request, response) => {
    const file = path.join(folder, decodeURIComponent(request.url.split('?')[0]).replace(/\/$/, '/index.html'));
    const body = file.startsWith(folder) ? await fs.readFile(file).catch(() => null) : null;
    response.writeHead(body ? 200 : 404, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
    response.end(body ?? '');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}/`, stop: async () => server.close() };
}

/** The app as the web preview runs it: a debug run on a server of Flutter's own. */
async function serveDebug() {
  const child = spawn(flutter, ['run', '-d', 'web-server', '--web-hostname=127.0.0.1', '--web-port=0', '--no-pub', '--no-web-resources-cdn'], { cwd: project, env: { ...process.env, CI: 'true' }, detached: true });
  const closed = new Promise((resolve) => child.once('close', resolve));
  const stop = async () => { if (child.exitCode === null) { try { process.kill(-child.pid, 'SIGTERM'); } catch { /* It has stopped already. */ } } await closed; };
  let text = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { text += data; });
  for (let tries = 0; tries < 480; tries++) {
    const url = /http:\/\/127\.0\.0\.1:\d+/.exec(text)?.[0];
    if (url) return { url: `${url}/`, stop };
    if (child.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  await stop();
  throw new Error(`The debug run did not start.\n${text.slice(-3000)}`);
}

/** The addresses the app asks for, and a picture of it. */
async function visit(name, serve) {
  const { url: address, stop } = await serve();
  const profile = await fs.mkdtemp(path.join(workspace, 'chrome-'));
  const child = spawn(chrome, ['--headless=new', '--use-mock-keychain', '--no-first-run', '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--window-size=390,600', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore' });
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    let port;
    for (let tries = 0; tries < 80 && !port; tries++) { await wait(250); port = (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0]; }
    const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((target) => target.type === 'page');
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    const asked = [], waiting = new Map();
    let id = 0;
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.method === 'Network.requestWillBeSent') asked.push(message.params.request.url);
      waiting.get(message.id)?.(message.result);
    };
    const send = (method, params = {}) => new Promise((resolve) => { waiting.set(++id, resolve); socket.send(JSON.stringify({ id, method, params })); });
    await send('Network.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: address });
    for (let tries = 0; tries < 240 && !asked.some((url) => /FontManifest/.test(url)); tries++) await wait(250);
    await wait(5000);
    if (shots) { await fs.mkdir(shots, { recursive: true }); await fs.writeFile(path.join(shots, `${name}.png`), Buffer.from((await send('Page.captureScreenshot')).data, 'base64')); }
    socket.close();
    return asked.filter((url) => /^https?:/.test(url));
  } finally {
    const closed = new Promise((resolve) => child.once('close', resolve));
    child.kill();
    await closed;
    await stop();
  }
}

try {
  run(['create', '--offline', '--no-pub', '--platforms=web', '--project-name', 'words', project], workspace);
  const builder = makeFlutterBuilder({ formatter: makeDartFormatter(async () => path.join(sdk, 'bin', 'cache', 'dart-sdk', 'bin', 'dart')), pubAdd: { resolveSdk: async () => ({ root: sdk }) } });
  let next = 0;
  const { error, data } = await builder.handle({ action: 'generate', projectPath: project, files: generate(createDocument('Words', () => `w${++next}`)) });
  assert.equal(error, undefined);
  assert.ok(data.written.includes('pubspec.yaml'));
  await fs.writeFile(path.join(project, 'lib/main.dart'), entryPoint());
  await fs.rm(path.join(project, 'test'), { recursive: true });
  run(['pub', 'get', '--offline']);
  run(['analyze', '--no-pub']);
  build();
  const away = (asked) => asked.filter((url) => new URL(url).hostname !== '127.0.0.1');
  for (const [name, serve] of [['release', serveBuild], ['debug', serveDebug]]) {
    const asked = await visit(name, serve);
    assert.deepEqual(away(asked), [], name);
    for (const weight of ['Regular', 'Medium', 'Bold']) assert.ok(asked.some((url) => url.endsWith(`/fonts/roboto/Roboto-${weight}.ttf`)), `${name} ${weight}`);
    console.log(`PASS the ${name} app asks only its own server and loads Roboto from it`);
  }
  await fs.access(path.join(project, 'build/web/assets/fonts/roboto/LICENSE.txt'));
  const pubspec = path.join(project, 'pubspec.yaml');
  await fs.writeFile(pubspec, (await fs.readFile(pubspec, 'utf8')).replace(/^ {2}fonts:\n(?: {4}.*\n)+/m, ''));
  const without = away(await visit('debug-without-font', serveDebug));
  assert.ok(without.some((url) => /gstatic\.com.*roboto/i.test(url)), without.join('\n'));
  console.log('PASS without the font the debug app asks fonts.gstatic.com for it, so the check sees such a request');
} finally {
  await fs.rm(workspace, { recursive: true, force: true });
}
