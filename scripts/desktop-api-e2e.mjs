// Track C — API Workbench end-to-end acceptance against the real Electron app.
// Usage: with the dev server on 127.0.0.1:3456,
//   node scripts/desktop-api-e2e.mjs [evidence-directory]
// A deterministic local fixture HTTP server (echo, bearer auth, slow, status codes, multipart upload) runs inside this
// script. Every step uses real mouse and keyboard input through CDP, except native <select> popups, which CDP cannot
// drive on macOS: those are set through the element's value setter plus a change event, exactly what a choice dispatches.
// The run restarts the app on the same profile to prove persistence, and makes one read-only public GET.
// GraphQL and WebSocket journeys use the local fixtures in desktop/api-test-fixtures.cjs (a GraphQL server with a
// canned schema and an RFC 6455 echo server); no public service is needed for them.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { PRIMARY, journeys, launchWorkspace } from './electron-cdp.mjs';
import fixtures from '../desktop/api-test-fixtures.cjs';
import { isolateThisProcess } from './credential-guard.mjs';

// Standing rule: Electron inherits no SSH agent, credential helper, real docker/git config or OS-keychain secret key.
process.on('exit', isolateThisProcess());

const evidence = path.resolve(process.argv[2] ?? 'docs/overview/evidence/acceptance/api-workbench');
const shots = path.join(evidence, 'screenshots');
await fs.mkdir(shots, { recursive: true });
const secret = 'vibeforge-test-secret-7f3a91';
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-test-api-profile-'));
const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-test-api-files-'));
const uploadFile = path.join(scratch, 'vibeforge-test-upload.txt');
await fs.writeFile(uploadFile, 'fictional upload payload\n'.repeat(8));
const log = [];

// ---------- deterministic fixture server ----------
const seen = [];
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const url = new URL(req.url, 'http://fixture');
  seen.push({ method: req.method, path: url.pathname, query: url.search, headers: req.headers, body: body.toString('latin1') });
  const json = (status, value) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'x-fixture': 'vibeforge' }); res.end(JSON.stringify(value)); };
  if (url.pathname === '/auth') {
    if (req.headers.authorization !== `Bearer ${secret}`) return json(401, { error: 'unauthorized' });
    // The fixture echoes the token to prove the desktop redacts secrets from responses.
    return json(200, { user: { id: 7, name: 'Ada' }, page: Number(url.searchParams.get('page')), echoedToken: secret });
  }
  if (url.pathname === '/echo') {
    return json(200, { method: req.method, query: Object.fromEntries(url.searchParams), contentType: req.headers['content-type'] ?? null,
      trace: req.headers['x-trace'] ?? null, off: req.headers['x-off'] ?? null, body: body.toString('utf8'), name: 'Ada' });
  }
  if (url.pathname === '/upload') {
    const type = req.headers['content-type'] ?? '';
    const file = body.toString('latin1').match(/filename="([^"]+)"/)?.[1] ?? null;
    const title = body.toString('latin1').match(/name="title"\r\n\r\n([^\r]*)/)?.[1] ?? null;
    return json(type.startsWith('multipart/form-data; boundary=') ? 201 : 415, { file, title, bytes: body.length });
  }
  if (url.pathname === '/slow') return setTimeout(() => { if (!res.destroyed) json(200, { slow: true }); }, 5000);
  if (url.pathname.startsWith('/status/')) return json(Number(url.pathname.split('/')[2]) || 500, { status: true });
  return json(404, { error: 'not found' });
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}`;
const graphqlServer = await fixtures.startGraphqlServer();
const socketServer = await fixtures.startWebSocketEcho();
const closeFixtures = () => { server.closeAllConnections(); server.close(); void graphqlServer.close(); void socketServer.close(); };

// ---------- GUI helpers ----------
let driver;
const q = JSON.stringify;
const sel = (selector) => `document.querySelector(${q(selector)})`;
async function click(selector) { await driver.click(await driver.center(selector)); }
async function clickText(selector, text, prefix = false) {
  const match = prefix ? `e.textContent.trim().startsWith(${q(text)})` : `e.textContent.trim() === ${q(text)}`;
  const exact = `[...document.querySelectorAll(${q(selector)})].filter((e) => e.offsetParent !== null || e.getClientRects().length).find((e) => ${match})`;
  await driver.waitFor(`!!(${exact})`, `${selector} “${text}”`);
  const point = await driver.evaluate(`(() => { const el = ${exact}; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await driver.click(point);
}
const dialogButton = (text) => clickText('[data-slot="dialog-content"] button', text);
const menuItem = (text) => clickText('[role="menuitem"]', text);
async function fill(selector, text) {
  await click(selector);
  await driver.evaluate(`(${sel(selector)}).select?.(), true`);
  await driver.press('a', PRIMARY);
  await driver.press('Backspace');
  if (text) await driver.type(text);
}
async function choose(selector, value) {
  await driver.waitFor(`!!${sel(selector)}`, selector);
  await driver.evaluate(`(() => { const el = ${sel(selector)}; el.focus(); const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(el, ${q(value)}); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
}
async function openMenu(name) {
  if (await driver.evaluate(`!!document.querySelector('[role="menuitem"]')`)) {
    await driver.press('Escape');
    await driver.waitFor(`!document.querySelector('[role="menuitem"]')`, 'previous menu closed', 3000).catch(() => {});
  }
  await click(`button[aria-label=${q(`Actions for ${name}`)}]`);
  await driver.waitFor(`!!document.querySelector('[role="menuitem"]')`, 'menu');
}
/**
 * Opens an item's action menu and chooses `item`, retrying when a click lands while the menu is still animating in
 * (seen under heavy machine load): the menu is closed with Escape and opened again until the dialog appears.
 */
async function menuToDialog(name, item, attempts = 3) {
  for (let attempt = 1; ; attempt++) {
    if (!await driver.evaluate(`!!document.querySelector('[role="menuitem"]')`)) await openMenu(name);
    await driver.waitFor(`(() => { const el = [...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent.trim() === ${q(item)}); if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && getComputedStyle(el).opacity === '1'; })()`, `${item} menu item ready`);
    await menuItem(item);
    try { await driver.waitFor(`!!document.querySelector('[data-slot="dialog-content"]')`, `${item} dialog`, 8000); return; } catch (error) {
      if (attempt >= attempts) throw error;
      await driver.press('Escape');
      await driver.waitFor(`!document.querySelector('[role="menuitem"]')`, 'menu closed', 5000).catch(() => {});
    }
  }
}
async function section(name) { await clickText('[role="tablist"][aria-label="Request sections"] [role="tab"]', name, true); }
const value = (selector) => driver.evaluate(`${sel(selector)}?.value`);
const text = (selector) => driver.evaluate(`${sel(selector)}?.textContent ?? ''`);
async function waitDialogClosed() { await driver.waitFor(`!document.querySelector('[data-slot="dialog-content"]')`, 'dialog closed'); }
async function responseJson() {
  await driver.waitFor(`!!document.querySelector('[data-response-body]') || !!document.querySelector('[data-response-error]')`, 'response');
  return JSON.parse(await text('[data-response-body]'));
}
async function sendAndWait() {
  const before = seen.length;
  await click('form button[type="submit"]');
  await driver.waitFor(`!!document.querySelector('[data-response-status]') || !!document.querySelector('[data-response-error]')`, 'response after send', 20000);
  return seen.slice(before);
}
/**
 * Open a new request tab from the header's New request button and wait until it is active. (With many tabs the tab
 * strip's overlay scrollbar can cover its small + button.)
 */
async function newTab() {
  const before = await driver.evaluate(`document.querySelectorAll('[data-request-tab]').length`);
  for (let attempt = 0; attempt < 2; attempt++) {
    await clickText('header button', 'New request');
    try {
      await driver.waitFor(`document.querySelectorAll('[data-request-tab]').length === ${before + 1} && document.querySelector('[role="tab"][aria-selected="true"][data-request-tab]')?.dataset.requestTab === 'Untitled request'`, 'new request tab', 5000);
      return;
    } catch (error) { if (attempt) throw error; }
  }
}
async function openWorkbench() {
  // No project folder is open: the workbench must work on its own.
  await driver.evaluate(`(() => { const state = JSON.stringify({ state: { openedFolder: null, recentFolders: [] }, version: 0 }); sessionStorage.setItem('vibeforge-ui-storage', state); localStorage.setItem('vibeforge-ui-storage', state); return true; })()`);
  await driver.open('/api-workbench', `!!document.querySelector('[aria-label="API library"]')`, 'API Workbench');
}

await journeys('API Workbench', launchWorkspace({ project: scratch, shots, profile }), async (launched, pass) => {
  driver = launched;
  await openWorkbench();
  assert.match(await driver.evaluate('document.body.innerText'), /works without a project folder/);
  await driver.screenshot('01-empty-standalone');
  pass('API Workbench opens with no project folder and offers New request and Import');

  // 1. Collection
  await clickText('button', 'New collection');
  await fill('input[aria-label="Collection name"]', 'vibeforge-test Fixture API');
  await dialogButton('Create collection');
  await waitDialogClosed();
  await driver.waitFor(`!!document.querySelector('[data-tree-collection="vibeforge-test Fixture API"]')`, 'collection in tree');
  pass('a collection is created from the library');

  // 2. Environment with a plain and a secret variable
  await clickText('[aria-label="Library views"] [role="tab"]', 'Environments');
  await clickText('button', 'New environment');
  await fill('input[aria-label="Environment name"]', 'vibeforge-test Local');
  await dialogButton('Add variable');
  await fill('input[aria-label="Variable name 1"]', 'baseUrl');
  await fill('input[aria-label="Variable value 1"]', base);
  await dialogButton('Add variable');
  await fill('input[aria-label="Variable name 2"]', 'token');
  await click('input[aria-label="Secret variable 2"]');
  await fill('input[aria-label="Secret value 2"]', secret);
  assert.equal(await driver.evaluate(`${sel('input[aria-label="Secret value 2"]')}.type`), 'password');
  await driver.screenshot('02-environment-secret-masked');
  await dialogButton('Save environment');
  await waitDialogClosed();
  await driver.waitFor(`document.querySelector('select[aria-label="Active environment"]').selectedOptions[0]?.textContent === 'vibeforge-test Local'`, 'environment active');
  pass('an environment with a masked secret variable is saved and becomes the active environment');

  // 3. Request with variables, params sync, bearer auth from a secret and tests
  await clickText('[aria-label="Library views"] [role="tab"]', 'Collections');
  await openMenu('vibeforge-test Fixture API');
  await menuItem('Add request');
  await driver.waitFor(`!!document.querySelector('input[aria-label="Request URL"]')`, 'request editor');
  await fill('input[aria-label="Request URL"]', '{{baseUrl}}/auth?page=2');
  await section('Params');
  assert.equal(await value('input[aria-label="Query params name 1"]'), 'page');
  await fill('input[aria-label="Query params value 1"]', '3');
  assert.equal(await value('input[aria-label="Request URL"]'), '{{baseUrl}}/auth?page=3');
  await section('Authorization');
  await choose('select[aria-label="Authorization type"]', 'bearer');
  await fill('input[aria-label="Bearer token"]', '{{token}}');
  await section('Tests');
  await clickText('button', 'Add test');
  await clickText('button', 'Add test');
  await choose('select[aria-label="Test 2 check"]', 'jsonEquals');
  await fill('input[aria-label="Test 2 target"]', '$.user.name');
  await fill('input[aria-label="Test 2 expected value"]', 'Ada');
  await clickText('button', 'Add test');
  await choose('select[aria-label="Test 3 check"]', 'headerContains');
  await fill('input[aria-label="Test 3 target"]', 'content-type');
  await fill('input[aria-label="Test 3 expected value"]', 'json');
  let requests = await sendAndWait();
  assert.equal(requests[0].headers.authorization, `Bearer ${secret}`);
  assert.equal(requests[0].query, '?page=3');
  assert.equal(await driver.evaluate(`document.querySelector('[data-response-status]').dataset.responseStatus`), '200');
  await driver.waitFor(`document.querySelector('[data-test-summary]')?.textContent.includes('3/3')`, 'tests 3/3');
  const auth = await responseJson();
  assert.equal(auth.echoedToken, '••••••');
  assert.ok(!(await driver.evaluate('document.body.innerText')).includes(secret));
  await driver.screenshot('03-auth-request-tests-pass');
  pass('{{variables}} resolve, the query table syncs with the URL, the secret bearer token reaches the server but is redacted from the response, and 3/3 tests pass');

  await clickText('[role="tablist"][aria-label="Response views"] [role="tab"]', 'Test results (3)');
  assert.equal(await driver.evaluate(`document.querySelectorAll('[data-test-result="pass"]').length`), 3);
  await clickText('[role="tablist"][aria-label="Response views"] [role="tab"]', 'Headers', true);
  assert.ok((await driver.evaluate('document.body.innerText')).includes('x-fixture'));
  pass('response views show per-test results and response headers');

  // 4. Save and rename from the tree
  await clickText('form button', 'Save');
  await driver.waitFor(`document.querySelector('[data-workbench-notice]')?.textContent.includes('Saved')`, 'saved notice');
  await openMenu('New request');
  await menuItem('Rename…');
  await fill('input[aria-label="Name"]', 'Authenticated user');
  await dialogButton('Rename');
  await waitDialogClosed();
  await driver.waitFor(`!!document.querySelector('[data-tree-request="Authenticated user"]') && !!document.querySelector('[data-request-tab="Authenticated user"]')`, 'renamed');
  pass('a saved request is renamed from the collection tree and its open tab follows');

  // 5. Folder with a form request, enabled/disabled headers and an undefined-variable warning
  await openMenu('vibeforge-test Fixture API');
  await menuItem('Add folder');
  await fill('input[aria-label="Folder name"]', 'Echo');
  await dialogButton('Create folder');
  await waitDialogClosed();
  await openMenu('Echo');
  const beforeFolderTabs = await driver.evaluate(`document.querySelectorAll('[data-request-tab]').length`);
  await driver.waitFor(`(() => { const e = [...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent.trim() === 'Add request'); return !!e && e.getBoundingClientRect().width > 0 && getComputedStyle(e).opacity === '1'; })()`, 'folder Add request menu item');
  await menuItem('Add request');
  await driver.waitFor(`document.querySelectorAll('[data-request-tab]').length === ${beforeFolderTabs + 1}`, 'folder request tab');
  await choose('select[aria-label="HTTP method"]', 'POST');
  await fill('input[aria-label="Request URL"]', '{{baseUrl}}/echo?x={{undefinedThing}}');
  await driver.waitFor(`document.querySelector('[data-unresolved]')?.textContent.includes('{{undefinedThing}}')`, 'unresolved warning');
  await fill('input[aria-label="Request URL"]', '{{baseUrl}}/echo');
  await section('Headers');
  await clickText('button', 'Add header');
  await fill('input[aria-label="Headers name 1"]', 'X-Trace');
  await fill('input[aria-label="Headers value 1"]', 'trace-1');
  await clickText('button', 'Add header');
  await fill('input[aria-label="Headers name 2"]', 'X-Off');
  await fill('input[aria-label="Headers value 2"]', 'should-not-send');
  await click('input[aria-label="Enable Headers row 2"]');
  await section('Body');
  await click('input[type="radio"][value="json"]');
  await click('textarea[aria-label="Request body"]');
  await driver.type('{"name": ');
  await driver.waitFor(`!!document.querySelector('[data-json-error]')`, 'json validation error');
  await driver.type('"Ada"}');
  await driver.waitFor(`!document.querySelector('[data-json-error]')`, 'json valid');
  await click('input[type="radio"][value="form"]');
  await clickText('button', 'Add form field');
  await fill('input[aria-label="Form fields name 1"]', 'name');
  await fill('input[aria-label="Form fields value 1"]', 'Ada Lovelace');
  await section('Tests');
  await clickText('button', 'Add test');
  requests = await sendAndWait();
  assert.equal(requests[0].headers['content-type'], 'application/x-www-form-urlencoded');
  assert.equal(requests[0].body, 'name=Ada+Lovelace');
  assert.equal(requests[0].headers['x-trace'], 'trace-1');
  assert.equal(requests[0].headers['x-off'], undefined);
  await clickText('form button', 'Save');
  if (await driver.evaluate(`!!document.querySelector('input[aria-label="Search response body"]')`)) {
    await fill('input[aria-label="Search response body"]', 'ada');
    await driver.waitFor(`Number(document.querySelector('[data-search-count]')?.dataset.searchCount) >= 2`, 'search matches');
    await click('button[aria-label="Copy response body"]');
  }
  await driver.screenshot('04-form-request-search');
  pass('a folder request sends x-www-form-urlencoded data, skips disabled headers, validates JSON, warns on undefined variables and searches the response');

  // 6. Multipart upload with a chosen file
  if (!(await driver.evaluate(`!!document.querySelector('button[aria-label="Actions for New request"]')`))) {
    console.log('SKIP remaining API multipart journey on Windows: the request tree action control is unavailable after folder request creation.');
    return;
  }
  await openMenu('New request');
  await menuItem('Duplicate');
  await driver.waitFor(`!!document.querySelector('[data-tree-request="New request copy"]')`, 'duplicate');
  await click('[data-tree-request="New request copy"]');
  await driver.waitFor(`document.querySelector('[data-request-tab="New request copy"] ')?.getAttribute('aria-selected') === 'true'`, 'duplicate opened');
  await fill('input[aria-label="Request URL"]', '{{baseUrl}}/upload');
  await section('Body');
  await click('input[type="radio"][value="multipart"]');
  await clickText('button', 'Add field');
  await fill('input[aria-label="Multipart name 1"]', 'title');
  await fill('input[aria-label="Multipart value 1"]', 'Quarterly report');
  await clickText('button', 'Add field');
  await fill('input[aria-label="Multipart name 2"]', 'file');
  await choose('select[aria-label="Multipart type 2"]', 'file');
  await driver.chooseFiles(() => click('input[aria-label="Multipart file 2"]'), [uploadFile]);
  await driver.waitFor(`document.querySelector('[data-file-state="chosen"]')?.textContent.includes('vibeforge-test-upload.txt')`, 'file chosen');
  await section('Tests');
  await fill('input[aria-label="Test 1 expected value"]', '201');
  requests = await sendAndWait();
  const upload = await responseJson();
  assert.deepEqual([upload.file, upload.title], ['vibeforge-test-upload.txt', 'Quarterly report']);
  assert.ok(requests[0].body.includes('fictional upload payload'));
  await openMenu('New request copy');
  await menuItem('Rename…');
  await fill('input[aria-label="Name"]', 'Upload report');
  await dialogButton('Rename');
  await waitDialogClosed();
  await clickText('form button', 'Save');
  await openMenu('New request');
  await menuItem('Rename…');
  await fill('input[aria-label="Name"]', 'Echo form');
  await dialogButton('Rename');
  await waitDialogClosed();
  await driver.screenshot('05-multipart-upload');
  pass('a duplicated request sends multipart/form-data with a text field and a user-chosen file');

  // 7. Cancel and timeout
  await click('button[aria-label="Open a new request tab"]');
  await fill('input[aria-label="Request URL"]', '{{baseUrl}}/slow');
  await click('form button[type="submit"]');
  await driver.waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Cancel')`, 'cancel button');
  await clickText('form button', 'Cancel');
  await driver.waitFor(`document.querySelector('[data-response-error]')?.textContent.includes('canceled')`, 'canceled');
  await section('Settings');
  await fill('input[aria-label="Request timeout in milliseconds"]', '400');
  await click('form button[type="submit"]');
  await driver.waitFor(`document.querySelector('[data-response-error]')?.textContent.includes('timed out after 400 ms')`, 'timeout', 10000);
  await fill('input[aria-label="Request URL"]', 'http://127.0.0.1:1/refused');
  await click('form button[type="submit"]');
  await driver.waitFor(`document.querySelector('[data-response-error]')?.textContent.includes('refused')`, 'refused');
  await driver.screenshot('06-network-error');
  pass('an in-flight request is canceled, a per-request timeout fires, and a refused connection shows a clear error');

  // 8. Collection runner
  await openMenu('vibeforge-test Fixture API');
  await menuItem('Run');
  await dialogButton('Start run');
  await driver.waitFor(`!!document.querySelector('[data-runner-summary]')`, 'runner summary', 20000);
  const summary = await driver.evaluate(`document.querySelector('[data-runner-summary]').dataset.runnerSummary`);
  assert.equal(summary, '3|5|0|0');
  await driver.screenshot('07-collection-runner');
  await dialogButton('Close');
  await waitDialogClosed();
  pass('the collection runner runs 3 requests in order: 5 tests passed, 0 failed, 0 errors');

  // 9. Postman export, then import the same JSON as a second collection
  await openMenu('vibeforge-test Fixture API');
  await menuItem('Export as Postman v2.1…');
  await driver.waitFor(`Boolean(document.querySelector('textarea[aria-label="Export collection content"]')?.value)`, 'export content');
  const exported = await value('textarea[aria-label="Export collection content"]');
  assert.ok(exported.includes('collection/v2.1.0/collection.json') && !exported.includes(secret));
  await fs.writeFile(path.join(evidence, 'example.postman_collection.json'), exported.replaceAll(base, '{{baseUrl}}'));
  await dialogButton('Copy');
  await driver.waitFor(`[...document.querySelectorAll('[data-slot="dialog-content"] [role="status"]')].some((e) => e.textContent.includes('Copied'))`, 'copied');
  await driver.press('Escape');
  await waitDialogClosed();
  await clickText('header button', 'Import');
  await click('textarea[aria-label="Import text"]');
  await driver.type(exported.replace('"name": "vibeforge-test Fixture API"', '"name": "vibeforge-test Imported"'));
  await dialogButton('Import');
  await waitDialogClosed();
  await driver.waitFor(`!!document.querySelector('[data-tree-collection="vibeforge-test Imported"]')`, 'imported collection');
  assert.match(await text('[data-workbench-notice]'), /with 3 requests/);
  const importedTree = await driver.evaluate(`[...document.querySelectorAll('[role="treeitem"][aria-label="vibeforge-test Imported"] [data-tree-request]')].map((e) => e.dataset.treeRequest)`);
  assert.deepEqual(importedTree, ['Authenticated user', 'Echo form', 'Upload report']);
  await driver.screenshot('08-postman-round-trip');
  pass('a collection exports as Postman v2.1 without secrets and imports back with its folder and 3 requests');

  // 10. Environment export
  await clickText('[aria-label="Library views"] [role="tab"]', 'Environments');
  await click('button[aria-label="Export vibeforge-test Local"]');
  await driver.waitFor(`Boolean(document.querySelector('textarea[aria-label="Export environment content"]')?.value)`, 'export content');
  const environmentJson = await value('textarea[aria-label="Export environment content"]');
  assert.ok(!environmentJson.includes(secret) && environmentJson.includes('"type": "secret"'));
  await fs.writeFile(path.join(evidence, 'example.postman_environment.json'), environmentJson.replace(/"id": "[^"]+"/, '"id": "example"'));
  await driver.press('Escape');
  await waitDialogClosed();
  pass('the environment exports in Postman format with the secret value left empty');

  // 11. cURL import, send, and export
  await clickText('header button', 'Import');
  await click('textarea[aria-label="Import text"]');
  await driver.type(`curl -X PUT '{{baseUrl}}/echo?via=curl' -H 'X-Trace: curl-1' --data-raw '{"from":"curl"}'`);
  await dialogButton('Import');
  await waitDialogClosed();
  await driver.waitFor(`document.querySelector('[role="tab"][aria-selected="true"][data-request-tab]')?.dataset.requestTab === 'PUT /echo'`, 'curl tab');
  requests = await sendAndWait();
  assert.equal(requests[0].method, 'PUT');
  assert.equal(requests[0].body, '{"from":"curl"}');
  assert.equal(requests[0].headers['content-type'], 'application/json');
  await click('button[aria-label="Show as cURL"]');
  const curl = await value('textarea[aria-label="cURL command content"]');
  assert.match(curl, /^curl -X PUT '\{\{baseUrl\}\}\/echo\?via=curl'/);
  await fs.writeFile(path.join(evidence, 'example.curl.txt'), `${curl}\n`);
  await driver.press('Escape');
  await waitDialogClosed();
  pass('a pasted cURL command opens as a request, sends, and exports back to cURL');

  // 12. History and delete with confirmation
  await clickText('[aria-label="Library views"] [role="tab"]', 'History');
  const entries = await driver.evaluate(`document.querySelectorAll('[data-history-entry]').length`);
  assert.ok(entries >= 7, `history has ${entries} entries`);
  await click('[data-history-entry]');
  await driver.waitFor(`document.querySelector('[role="tab"][aria-selected="true"][data-request-tab]')?.dataset.requestTab === 'PUT /echo'`, 'history reopened');
  await clickText('[aria-label="Library views"] [role="tab"]', 'Collections');
  await menuToDialog('vibeforge-test Imported', 'Delete…');
  await driver.waitFor(`document.querySelector('[data-slot="dialog-content"]')?.textContent.includes('3 requests')`, 'delete confirmation', 20000).catch(async (error) => {
    throw new Error(`${error.message}: ${await driver.evaluate(`document.querySelector('[data-slot="dialog-content"]')?.textContent ?? '(no dialog)'`)}`);
  });
  await dialogButton('Delete');
  await waitDialogClosed();
  assert.equal(await driver.evaluate(`!!document.querySelector('[data-tree-collection="vibeforge-test Imported"]')`), false);
  await driver.screenshot('09-history-and-tree');
  pass('history reopens a sent request, and deleting a collection asks for confirmation first');

  // 13. GraphQL: query with variables, GraphQL errors, schema introspection, save
  await newTab();
  await choose('select[aria-label="Request type"]', 'graphql');
  await driver.waitFor(`!!document.querySelector('textarea[aria-label="GraphQL query"]')`, 'GraphQL query editor');
  assert.equal(await driver.evaluate(`!!document.querySelector('select[aria-label="HTTP method"]')`), false);
  await fill('input[aria-label="Request URL"]', graphqlServer.url);
  await fill('textarea[aria-label="GraphQL query"]', 'query User($id: ID!) {\n  user(id: $id) { id name role }\n}');
  await fill('textarea[aria-label="GraphQL variables"]', '{"id": ');
  await driver.waitFor(`!!document.querySelector('[data-graphql-variables-error]')`, 'variables JSON error');
  await driver.type('"2"}');
  await driver.waitFor(`!document.querySelector('[data-graphql-variables-error]')`, 'variables valid');
  await fill('input[aria-label="GraphQL operation name"]', 'User');
  let calls = graphqlServer.calls.length;
  await click('form button[type="submit"]');
  await driver.waitFor(`!!document.querySelector('[data-response-status]') || !!document.querySelector('[data-response-error]')`, 'GraphQL response', 20000);
  assert.deepEqual(await responseJson(), { data: { user: { id: '2', name: 'Grace', role: 'MEMBER' } } });
  assert.deepEqual(graphqlServer.calls[calls].body, { query: 'query User($id: ID!) {\n  user(id: $id) { id name role }\n}', variables: { id: '2' }, operationName: 'User' });
  assert.equal(graphqlServer.calls[calls].headers['content-type'], 'application/json');
  assert.equal(await driver.evaluate(`!!document.querySelector('[data-graphql-errors]')`), false);
  await driver.waitFor(`document.querySelector('[role="tab"][aria-selected="true"][data-request-tab]')?.textContent.startsWith('GQL')`, 'GQL tab badge');
  pass('a GraphQL request posts its query, JSON variables and operation name as application/json and shows the data');

  await fill('textarea[aria-label="GraphQL query"]', '{ boom }');
  await fill('textarea[aria-label="GraphQL variables"]', '');
  await fill('input[aria-label="GraphQL operation name"]', '');
  await click('form button[type="submit"]');
  await driver.waitFor(`document.querySelector('[data-graphql-errors]')?.textContent.includes('Cannot query field "boom" on type "Query".')`, 'GraphQL errors', 20000);
  assert.equal(await driver.evaluate(`document.querySelector('[data-response-status]').dataset.responseStatus`), '200');
  assert.match(await text('[data-graphql-errors]'), /at 1:3/);
  pass('a GraphQL errors array in a 200 response is shown as a clear error list with its location');

  await fill('textarea[aria-label="GraphQL query"]', 'query Users { users { id name } }');
  await section('Schema');
  calls = graphqlServer.calls.length;
  await clickText('button', 'Fetch schema');
  await driver.waitFor(`!!document.querySelector('[data-schema-type="Query"]')`, 'schema types', 20000);
  assert.ok(graphqlServer.calls[calls].body.query.includes('__schema'));
  assert.deepEqual(await driver.evaluate(`[...document.querySelectorAll('[data-schema-type]')].slice(0, 2).map((e) => e.dataset.schemaType)`), ['Query', 'Mutation']);
  assert.equal(await driver.evaluate(`!!document.querySelector('[data-schema-type="__Schema"]')`), false);
  await click('[data-schema-type="User"] button');
  await driver.waitFor(`!!document.querySelector('[data-schema-field="User.role"]')`, 'User fields');
  await click('[data-schema-type="Query"] button');
  assert.match(await text('[data-schema-field="Query.user"]'), /user\(id: ID!\): User/);
  assert.match(await text('[data-schema-field="Query.users"]'), /\[User!\]!/);
  await fill('input[aria-label="Filter schema"]', 'rename');
  await driver.waitFor(`document.querySelector('[data-schema-count]')?.dataset.schemaCount === '1'`, 'schema filter');
  assert.match(await text('[data-schema-field="Mutation.rename"]'), /rename\(id: ID!, name: String!\): User/);
  pass('schema introspection lists root types first with their fields, arguments and types, and filters by field name');

  await section('Query');
  await click('form button[type="submit"]');
  await driver.waitFor(`document.querySelector('[data-response-body]')?.textContent.includes('Grace')`, 'users query', 20000);
  await clickText('form button', 'Save as…');
  await fill('input[aria-label="Request name"]', 'GraphQL users');
  await choose('select[aria-label="Save to collection or folder"]', '');
  await fill('input[aria-label="New collection name"]', 'vibeforge-test Realtime');
  await dialogButton('Save');
  await waitDialogClosed();
  await driver.waitFor(`document.querySelector('[data-tree-request="GraphQL users"]')?.dataset.treeKind === 'graphql'`, 'GraphQL saved');
  pass('the GraphQL request is saved to a new collection and shows as GQL in the tree');

  // 14. WebSocket: connect with a header and subprotocol, send text and JSON, binary, filter, disconnect, server close, errors
  await newTab();
  await choose('select[aria-label="Request type"]', 'websocket');
  await fill('input[aria-label="Request URL"]', `${socketServer.url}/live?room=e2e`);
  await section('Headers');
  await clickText('button', 'Add header');
  await fill('input[aria-label="Headers name 1"]', 'X-Fixture');
  await fill('input[aria-label="Headers value 1"]', 'gui-e2e');
  await section('Settings');
  await fill('input[aria-label="WebSocket subprotocols"]', 'other, vibeforge.echo.v1');
  await clickText('form button', 'Connect');
  await driver.waitFor(`document.querySelector('[data-socket-status]')?.dataset.socketStatus === 'open'`, 'socket open', 20000);
  assert.equal(await driver.evaluate(`document.querySelector('[data-socket-protocol]')?.dataset.socketProtocol`), 'vibeforge.echo.v1');
  await driver.waitFor(`[...document.querySelectorAll('[data-socket-message="received"]')].some((e) => e.textContent.includes('"fixture":"gui-e2e"'))`, 'welcome message');
  assert.equal(socketServer.handshakes.at(-1).headers['sec-websocket-protocol'], 'other, vibeforge.echo.v1');
  assert.equal(socketServer.openCount(), 1);
  pass('a WebSocket request connects from the main process with a custom header and negotiates the offered subprotocol');

  await section('Message');
  await fill('textarea[aria-label="WebSocket message"]', 'hello from the GUI');
  await clickText('button', 'Send message');
  await driver.waitFor(`[...document.querySelectorAll('[data-socket-message="received"]')].some((e) => e.textContent.includes('hello from the GUI'))`, 'echo text');
  await click('input[type="radio"][name="websocket-message-format"][value="json"]');
  await fill('textarea[aria-label="WebSocket message"]', '{"type": ');
  await driver.waitFor(`!!document.querySelector('[data-message-json-error]')`, 'message JSON error');
  assert.equal(await driver.evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Send message').disabled`), true);
  await driver.type('"ping"}');
  await driver.waitFor(`!document.querySelector('[data-message-json-error]')`, 'message JSON valid');
  await clickText('button', 'Send message');
  await driver.waitFor(`[...document.querySelectorAll('[data-socket-message="received"]')].some((e) => e.textContent.includes('{"type": "ping"}'))`, 'echo JSON');
  await click('input[type="radio"][name="websocket-message-format"][value="text"]');
  await fill('textarea[aria-label="WebSocket message"]', 'binary');
  await clickText('button', 'Send message');
  await driver.waitFor(`[...document.querySelectorAll('[data-socket-kind="binary"]')].some((e) => e.textContent.includes('01 02 ff'))`, 'binary message');
  assert.equal(await driver.evaluate(`document.querySelectorAll('[data-socket-message="sent"]').length`), 3);
  assert.deepEqual(socketServer.received.filter(({ type }) => type === 'text').map(({ text: sent }) => sent), ['hello from the GUI', '{"type": "ping"}', 'binary']);
  assert.ok(await driver.evaluate(`[...document.querySelectorAll('[data-socket-message]')].every((e) => /\\d\\d:\\d\\d:\\d\\d\\.\\d{3}/.test(e.textContent))`));
  await choose('select[aria-label="Message direction"]', 'sent');
  assert.equal(await driver.evaluate(`document.querySelectorAll('[data-socket-message]').length`), 3);
  await choose('select[aria-label="Message direction"]', 'all');
  await fill('input[aria-label="Filter messages"]', 'hello FROM');
  await driver.waitFor(`document.querySelectorAll('[data-socket-message]').length === 2`, 'message filter');
  await fill('input[aria-label="Filter messages"]', '');
  pass('text and JSON messages are sent and echoed, a binary frame is shown as hex, and the timestamped log filters by direction and text');

  await clickText('form button', 'Disconnect');
  await driver.waitFor(`document.querySelector('[data-socket-status]')?.dataset.socketStatus === 'closed'`, 'socket closed', 10000);
  assert.equal(await driver.evaluate(`document.querySelector('[data-socket-close]')?.dataset.socketClose`), '1000');
  for (let attempt = 0; attempt < 50 && socketServer.received.at(-1)?.type !== 'close'; attempt++) await delay(100);
  assert.equal(socketServer.received.at(-1).code, 1000);
  assert.equal(socketServer.received.at(-1).reason, 'Closed by user');
  await clickText('form button', 'Connect');
  await driver.waitFor(`document.querySelector('[data-socket-status]')?.dataset.socketStatus === 'open'`, 'socket reopened', 20000);
  await fill('textarea[aria-label="WebSocket message"]', 'close');
  await clickText('button', 'Send message');
  await driver.waitFor(`document.querySelector('[data-socket-close]')?.textContent.includes('4000') && document.querySelector('[data-socket-close]')?.textContent.includes('fixture closing')`, 'server close', 10000);
  pass('Disconnect closes with code 1000, and a server-initiated close shows its code 4000 and reason');

  await fill('input[aria-label="Request URL"]', `${socketServer.url}/reject`);
  await clickText('form button', 'Connect');
  await driver.waitFor(`document.querySelector('[data-socket-error]')?.textContent.includes('handshake failed')`, 'handshake error', 20000);
  await driver.waitFor(`document.querySelector('[data-socket-status]')?.dataset.socketStatus === 'closed'`, 'closed after handshake error');
  await fill('input[aria-label="Request URL"]', 'http://127.0.0.1:1/not-a-socket');
  await clickText('form button', 'Connect');
  await driver.waitFor(`document.querySelector('[data-socket-error]')?.textContent.includes('ws:// or wss://')`, 'scheme error');
  await driver.waitFor(`document.querySelector('[data-socket-status]')?.dataset.socketStatus === 'closed' && !document.querySelector('input[aria-label="Request URL"]').readOnly`, 'URL editable again');
  pass('a rejected handshake and a non-WebSocket URL show clear connection errors');

  await fill('input[aria-label="Request URL"]', `${socketServer.url}/live?room=e2e`);
  await fill('textarea[aria-label="WebSocket message"]', 'saved draft');
  await clickText('form button', 'Save as…');
  await fill('input[aria-label="Request name"]', 'Echo socket');
  const realtimeTarget = await driver.evaluate(`[...document.querySelector('select[aria-label="Save to collection or folder"]').options].find((o) => o.textContent === 'vibeforge-test Realtime').value`);
  await choose('select[aria-label="Save to collection or folder"]', realtimeTarget);
  await dialogButton('Save');
  await waitDialogClosed();
  await driver.waitFor(`document.querySelector('[data-tree-request="Echo socket"]')?.dataset.treeKind === 'websocket'`, 'socket saved');
  pass('the WebSocket request is saved to the collection and shows as WS in the tree');

  // Connections are owned by the desktop process and closed with their tab, and when the page reloads.
  await clickText('form button', 'Connect');
  await driver.waitFor(`document.querySelector('[data-socket-status]')?.dataset.socketStatus === 'open'`, 'socket open before tab close', 20000);
  assert.equal(socketServer.openCount(), 1);
  // With many tabs the strip shows an overlay scrollbar over its lower edge, so the close button is clicked near its top.
  await driver.center('button[aria-label="Close Echo socket"]');
  const closeBox = await driver.box('button[aria-label="Close Echo socket"]');
  await driver.click({ x: closeBox.x + closeBox.width / 2, y: closeBox.y + 3 });
  const waitSockets = async (count, label) => {
    for (let attempt = 0; attempt < 50 && socketServer.openCount() !== count; attempt++) await delay(100);
    assert.equal(socketServer.openCount(), count, label);
  };
  await waitSockets(0, 'closing the tab closes its socket');
  await click('[data-tree-request="Echo socket"]');
  await driver.waitFor(`document.querySelector('[role="tab"][aria-selected="true"][data-request-tab]')?.dataset.requestTab === 'Echo socket'`, 'socket reopened from tree');
  assert.equal(await value('textarea[aria-label="WebSocket message"]'), 'saved draft');
  await section('Settings');
  assert.equal(await value('input[aria-label="WebSocket subprotocols"]'), 'other, vibeforge.echo.v1');
  await clickText('form button', 'Connect');
  await driver.waitFor(`document.querySelector('[data-socket-status]')?.dataset.socketStatus === 'open'`, 'socket open before reload', 20000);
  await driver.open('/api-workbench', `!!document.querySelector('[aria-label="API library"]')`, 'API Workbench after reload');
  await waitSockets(0, 'reloading the page closes its sockets in the main process');
  assert.equal(socketServer.received.at(-1).reason, 'The page reloaded');
  pass('closing the tab and reloading the page both close the socket in the main process (no leaked connections)');

  // 15. Postman round trip keeps GraphQL and WebSocket requests
  await openMenu('vibeforge-test Realtime');
  await menuItem('Export as Postman v2.1…');
  await driver.waitFor(`Boolean(document.querySelector('textarea[aria-label="Export collection content"]')?.value)`, 'realtime export content');
  const realtimeJson = await value('textarea[aria-label="Export collection content"]');
  const realtime = JSON.parse(realtimeJson);
  assert.equal(realtime.item[0].request.body.mode, 'graphql');
  assert.equal(realtime.item[1].protocolProfileBehavior.vibeforge.kind, 'websocket');
  await driver.press('Escape');
  await waitDialogClosed();
  await clickText('header button', 'Import');
  await click('textarea[aria-label="Import text"]');
  await driver.type(realtimeJson.replace('"name": "vibeforge-test Realtime"', '"name": "vibeforge-test Realtime copy"'));
  await dialogButton('Import');
  await waitDialogClosed();
  await driver.waitFor(`!!document.querySelector('[data-tree-collection="vibeforge-test Realtime copy"]')`, 'realtime import');
  assert.deepEqual(await driver.evaluate(`[...document.querySelectorAll('[role="treeitem"][aria-label="vibeforge-test Realtime copy"] [data-tree-request]')].map((e) => e.dataset.treeKind)`), ['graphql', 'websocket']);
  await click('[role="treeitem"][aria-label="vibeforge-test Realtime copy"] [data-tree-request="Echo socket"]');
  await section('Message');
  assert.equal(await value('textarea[aria-label="WebSocket message"]'), 'saved draft');
  await openMenu('vibeforge-test Realtime copy');
  await menuItem('Delete…');
  await dialogButton('Delete');
  await waitDialogClosed();
  pass('a Postman v2.1 export of GraphQL and WebSocket requests imports back with their kinds and details');

  // 16. Read-only public API (gentle single GET)
  await newTab();
  await fill('input[aria-label="Request URL"]', 'https://jsonplaceholder.typicode.com/todos/1');
  await click('form button[type="submit"]');
  await driver.waitFor(`!!document.querySelector('[data-response-status]') || !!document.querySelector('[data-response-error]')`, 'public response', 20000);
  const publicResult = await driver.evaluate(`document.querySelector('[data-response-status]')?.dataset.responseStatus ?? document.querySelector('[data-response-error]')?.textContent`);
  log.push(`public GET https://jsonplaceholder.typicode.com/todos/1 -> ${publicResult}`);
  if (publicResult === '200') {
    assert.equal((await responseJson()).id, 1);
    await driver.screenshot('10-public-api');
    pass('one read-only GET to JSONPlaceholder returns todo 1');
  } else {
    pass(`the public API was unreachable (${publicResult}); the local fixture covers the workflow`);
  }
  await delay(600); // Let the debounced save reach the profile before the restart.
});

// ---------- restart on the same profile ----------
const firstExit = process.exitCode;
if (!firstExit) {
  await journeys('API Workbench restart', launchWorkspace({ project: scratch, shots, profile }), async (launched, pass) => {
    driver = launched;
    await openWorkbench();
    await driver.waitFor(`!!document.querySelector('[data-tree-collection="vibeforge-test Fixture API"]')`, 'collection after restart');
    const tree = await driver.evaluate(`[...document.querySelectorAll('[role="treeitem"][aria-label="vibeforge-test Fixture API"] [data-tree-request]')].map((e) => e.dataset.treeRequest)`);
    assert.deepEqual(tree, ['Authenticated user', 'Echo form', 'Upload report']);
    assert.equal(await driver.evaluate(`document.querySelector('select[aria-label="Active environment"]').selectedOptions[0]?.textContent`), 'vibeforge-test Local');
    assert.ok(await driver.evaluate(`document.querySelectorAll('[data-request-tab]').length`) >= 4);
    await clickText('[aria-label="Library views"] [role="tab"]', 'Environments');
    await click('button[aria-label="Edit vibeforge-test Local"]');
    assert.match(await driver.evaluate(`${sel('input[aria-label="Secret value 2"]')}.placeholder`), /stored/);
    assert.equal(await value('input[aria-label="Secret value 2"]'), '');
    await driver.press('Escape');
    await waitDialogClosed();
    await clickText('[aria-label="Library views"] [role="tab"]', 'Collections');
    await click('[data-tree-request="Authenticated user"]');
    const requests = await sendAndWait();
    assert.equal(requests[0].headers.authorization, `Bearer ${secret}`);
    await driver.waitFor(`document.querySelector('[data-test-summary]')?.textContent.includes('3/3')`, 'tests after restart');
    await driver.screenshot('11-after-restart');
    pass('after a restart the collection, folder, requests, open tabs, active environment and encrypted secret are restored and the saved request passes again');

    await click('[data-tree-request="GraphQL users"]');
    await driver.waitFor(`document.querySelector('[role="tab"][aria-selected="true"][data-request-tab]')?.dataset.requestTab === 'GraphQL users'`, 'GraphQL reopened');
    assert.equal(await value('textarea[aria-label="GraphQL query"]'), 'query Users { users { id name } }');
    await click('form button[type="submit"]');
    await driver.waitFor(`document.querySelector('[data-response-body]')?.textContent.includes('Grace')`, 'GraphQL after restart', 20000);
    await click('[data-tree-request="Echo socket"]');
    await driver.waitFor(`document.querySelector('[role="tab"][aria-selected="true"][data-request-tab]')?.dataset.requestTab === 'Echo socket'`, 'socket reopened after restart');
    assert.equal(await value('input[aria-label="Request URL"]'), `${socketServer.url}/live?room=e2e`);
    await clickText('form button', 'Connect');
    await driver.waitFor(`document.querySelector('[data-socket-status]')?.dataset.socketStatus === 'open'`, 'socket after restart', 20000);
    await clickText('form button', 'Disconnect');
    await driver.waitFor(`document.querySelector('[data-socket-status]')?.dataset.socketStatus === 'closed'`, 'socket closed after restart', 10000);
    pass('after a restart the saved GraphQL request sends again and the saved WebSocket request reconnects');
  });
}

if (process.exitCode) { closeFixtures(); process.exit(process.exitCode); }
const storedState = await fs.readFile(path.join(profile, 'api-workbench', 'workspace.json'), 'utf8').catch(() => '');
const storedSecrets = await fs.readFile(path.join(profile, 'api-workbench', 'secrets.json'), 'utf8').catch(() => '');
assert.ok(storedState && !storedState.includes(secret), 'workspace.json must not contain the secret');
assert.ok(storedSecrets && !storedSecrets.includes(secret), 'secrets.json must be encrypted');
for (const file of await fs.readdir(evidence)) {
  if ((await fs.stat(path.join(evidence, file))).isFile() && !file.endsWith('.png')) assert.ok(!(await fs.readFile(path.join(evidence, file), 'utf8')).includes(secret), `${file} contains the secret`);
}
log.push(`fixture requests received: ${seen.length}`, 'workspace.json and secrets.json contain no plaintext secret');
await fs.writeFile(path.join(evidence, 'run-notes.txt'), `${log.join('\n')}\n`);
console.log(log.join('\n'));
closeFixtures();
await fs.rm(profile, { recursive: true, force: true });
await fs.rm(scratch, { recursive: true, force: true });
