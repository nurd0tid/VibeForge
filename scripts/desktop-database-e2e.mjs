// Database Workbench GUI journeys (DB-0001..DB-0009) in Electron.
// Usage: node scripts/desktop-database-e2e.mjs  (the isolated server from scripts/e2e-server.mjs must run on 3456)
// The database is scripts/postgres-fixture.mjs: a protocol-level PostgreSQL fixture, NOT a real PostgreSQL server (none is
// installed here). The app's real `pg` client, routes, SSH tunnel (disposable sshd from scripts/ssh-fixture.mjs) and UI are
// exercised. Profiles this run adds are removed at the end; the fixture servers are stopped.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { journeys, launchWorkspace, PRIMARY } from './electron-cdp.mjs';
import { startPostgresFixture } from './postgres-fixture.mjs';
import { startMysqlFixture } from './mysql-fixture.mjs';
import { sshdBinary, startSshFixture } from './ssh-fixture.mjs';
import { isolateThisProcess } from './credential-guard.mjs';

// Standing rule: Electron inherits an environment with no SSH agent, credential helper or real docker/git config.
const removeCredentialShim = isolateThisProcess();

const base = 'http://127.0.0.1:3456';
const headers = { 'X-VibeForge-Client': 'workbench', 'Content-Type': 'application/json' };
const prefix = 'VF E2E DB';
const q = JSON.stringify;
const work = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-db-e2e-'));
// Node's net server cannot bind PostgreSQL's Unix-domain socket on Windows.
const socketDir = process.platform === 'win32' ? null : await fs.mkdtemp(path.join(os.tmpdir(), 'vf-dbsock-'));
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-db-e2e-project-'));
const keptProfile = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-db-e2e-profile-'));
const exportDir = path.join(work, 'exports');
await fs.mkdir(exportDir);
const csvFile = path.join(work, 'import.csv');
await fs.writeFile(csvFile, 'id,name,note\r\n97001,from-gui-a,"multi\nline"\r\n97002,from-gui-b,"says ""hi"""\r\n');

const pg = await startPostgresFixture(socketDir ? { socketDir } : {});
const my = await startMysqlFixture();
const ssh = sshdBinary ? await startSshFixture() : null;

async function api(body) {
  const response = await fetch(`${base}/api/remote/profiles`, { method: 'POST', headers, body: q(body) });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error);
  return payload;
}
const dbProfile = (name, fields = {}) => api({
  kind: 'database', name: `${prefix} ${name}`, host: '127.0.0.1', port: pg.port, username: pg.user, password: pg.password,
  engine: 'postgres', database: pg.database, tls: false, readOnly: true, ...fields,
});

async function cleanup() {
  try {
    const { profiles } = await (await fetch(`${base}/api/remote/profiles`, { headers })).json();
    for (const profile of profiles.filter((entry) => entry.name.startsWith(prefix)).sort((a, b) => (a.kind === 'database' ? -1 : 1) - (b.kind === 'database' ? -1 : 1))) await api({ action: 'remove', id: profile.id });
  } catch (error) { console.error('Profile cleanup failed:', error); }
  await pg.stop();
  await my.stop();
  await ssh?.stop();
  for (const dir of [work, socketDir, project, keptProfile].filter(Boolean)) await fs.rm(dir, { recursive: true, force: true });
  removeCredentialShim();
  console.log('Fixture databases and sshd stopped.');
}

// Profiles are created through the same API the connection editor uses (the editor itself is covered by the SSH journeys).
const saveResponse = await dbProfile('read-only');
const created = saveResponse.profile ?? saveResponse;
await dbProfile('writable', { readOnly: false });
if (socketDir) await dbProfile('socket', { socketPath: socketDir, host: 'localhost' });
// DB-0002: a MySQL profile served by the protocol-level MySQL fixture through the app's mysql2 driver.
await dbProfile('mysql', { engine: 'mysql', port: my.port, username: my.user, password: my.password, database: my.database });
if (ssh) {
  const vps = await api({
    kind: 'vps', name: `${prefix} tunnel host`, host: '127.0.0.1', port: ssh.port, username: ssh.username,
    privateKey: readFileSync(ssh.keys.ed25519, 'utf8'), fingerprint: ssh.hostFingerprint,
  });
  await dbProfile('tunnel', { vpsId: (vps.profile ?? vps).id });
}
assert.ok(created.id, 'profile saved');

/** A minimal RFC 4180 reader, independent of the app's own CSV code. */
function parseCsvForTest(text) {
  const rows = [[]];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted && char === '"' && text[index + 1] === '"') { cell += '"'; index++; }
    else if (char === '"') quoted = !quoted;
    else if (!quoted && char === ',') { rows.at(-1).push(cell); cell = ''; }
    else if (!quoted && char === '\r' && text[index + 1] === '\n') { rows.at(-1).push(cell); cell = ''; rows.push([]); index++; }
    else cell += char;
  }
  if (rows.at(-1).length === 0 && cell === '') rows.pop(); else rows.at(-1).push(cell);
  return rows;
}

function helpers(driver) {
  const find = (expression, name) => driver.evaluate(`(() => { const el = ${expression}; if (!el) return false; document.querySelectorAll(${q(`[data-e2e=${q(name)}]`)}).forEach((old) => old.removeAttribute('data-e2e')); el.setAttribute('data-e2e', ${q(name)}); return true; })()`);
  const button = (text, scope = 'document') => `[...${scope}.querySelectorAll('button')].find((b) => b.textContent.trim() === ${q(text)} && !b.disabled && b.offsetParent)`;
  async function clickElement(expression, name) {
    await driver.waitFor(`!!(${expression})`, name, 30000);
    await find(expression, name);
    await driver.click(await driver.center(`[data-e2e=${q(name)}]`));
  }
  const clickButton = (text, scope) => clickElement(button(text, scope), `button ${text}`);
  const waitText = (text, label = text, timeout = 30000) => driver.waitFor(`document.body.innerText.includes(${q(text)})`, label, timeout);
  async function openProfile(name, schema = 'public') {
    await clickElement(`[...document.querySelectorAll('aside button[aria-pressed]')].find((b) => b.textContent.includes(${q(`${prefix} ${name}`)}))`, `profile ${name}`);
    await driver.waitFor(`!![...document.querySelectorAll('nav[aria-label="Database schemas"] button')].find((b) => b.textContent.trim() === ${q(schema)})`, `${name} schemas`, 40000);
  }
  async function sql(text) {
    const typed = `document.querySelector('.monaco-editor .view-lines')?.innerText.replace(/[\\s\\u00a0]+/g, ' ').trim() === ${q(text.trim().replace(/\s+/g, ' '))}`;
    for (let attempt = 0; attempt < 4; attempt++) {
      await clickElement(`document.querySelector('.monaco-editor .view-lines')`, 'sql editor');
      await driver.waitFor(`document.activeElement?.closest('.monaco-editor') !== null`, 'editor focused', 5000).catch(() => {});
      await driver.press('a', PRIMARY);
      await driver.press('Backspace');
      await driver.type(text);
      try { await driver.waitFor(typed, 'sql typed', 4000); return; } catch { await delay(500); }
    }
    throw new Error(`Could not type SQL: ${text}`);
  }
  async function confirm(label) {
    await driver.waitFor(`!!document.querySelector('[role="alertdialog"]')`, 'confirmation dialog');
    const text = await driver.evaluate(`document.querySelector('[role="alertdialog"]').innerText`);
    await clickButton(label, `document.querySelector('[role="alertdialog"]')`);
    await driver.waitFor(`!document.querySelector('[role="alertdialog"]')`, 'confirmation closed');
    return text;
  }
  const status = () => driver.evaluate(`[...document.querySelectorAll('[role="status"]')].map((el) => el.innerText).join(' | ')`);
  const cell = (row, column) => driver.evaluate(`(() => { const table = [...document.querySelectorAll('table')].pop(); const heads = [...table.querySelectorAll('thead th')].map((th) => th.innerText.trim()); const index = heads.indexOf(${q(column)}); return table.querySelectorAll('tbody tr')[${row}]?.children[index]?.innerText; })()`);
  return { find, clickElement, clickButton, waitText, openProfile, sql, confirm, status, cell };
}

await journeys('Database', launchWorkspace({ project, profile: keptProfile, mainProcess: true, shots: process.env.VF_SHOTS }), async (driver, pass) => {
  const { clickElement, clickButton, waitText, openProfile, sql, confirm, cell } = helpers(driver);
  await driver.open('/database', `document.body.innerText.includes(${q(`${prefix} read-only`)})`, 'database page');

  await openProfile('read-only');
  await clickElement(`[...document.querySelectorAll('nav[aria-label="Database schemas"] button')].find((b) => b.textContent.trim() === 'public')`, 'schema public');
  await clickElement(`[...document.querySelectorAll('nav[aria-label="Database schemas"] button')].find((b) => b.textContent.trim() === 'items')`, 'table items');
  await driver.waitFor(`document.body.innerText.includes('public.items') && document.body.innerText.includes('numeric(10,2)')`, 'items structure');
  assert.match(await driver.evaluate('document.body.innerText'), /items_pkey/);
  pass('DB-0001 open a saved profile, list schemas and objects, and inspect a table structure');
  // The shared handler in src/components/common/monaco.ts hides Monaco's own cancellation and nothing else.
  await driver.waitFor('!!window.monaco', 'the editor library');
  assert.deepEqual(await driver.evaluate(`[['Canceled', 'Canceled', '/monaco/vs/x.js'], ['Canceled', 'Canceled', '/app/page.js'], ['Error', 'Canceled', '/monaco/vs/x.js'], ['Canceled', 'other', '/monaco/vs/x.js']].map(([name, message, from]) => {
    const reason = Object.assign(new Error(message), { name, stack: 'at http://127.0.0.1' + from });
    const event = new PromiseRejectionEvent('unhandledrejection', { promise: Promise.resolve(), reason, cancelable: true });
    window.dispatchEvent(event); return event.defaultPrevented; })`), [true, false, false, false]);

  await clickButton('query');
  await sql('SELECT * FROM items ORDER BY id');
  await clickButton('Run query');
  await driver.waitFor(`document.body.innerText.includes('Page 1 · rows 1–100 · more rows')`, 'first page');
  assert.equal(await cell(0, 'id'), '1');
  await clickButton('Next page');
  await driver.waitFor(`document.body.innerText.includes('Page 2 · rows 101–200 · more rows')`, 'second page');
  assert.equal(await cell(0, 'id'), '101');
  assert.equal(await cell(99, 'id'), '200');
  assert.ok(pg.state.log.some((entry) => entry.sql.endsWith('LIMIT 101 OFFSET 100')), 'the page was read with LIMIT/OFFSET');
  await clickButton('Previous page');
  await driver.waitFor(`document.body.innerText.includes('Page 1 · rows 1–100')`, 'back to first page');
  pass('DB-0007 read pages in stable order with one extra row fetched per page');

  const beforeDelete = pg.state.log.length;
  await sql('DELETE FROM items WHERE id = 1');
  await clickButton('Run query');
  await waitText('disabled in read-only mode');
  assert.equal(pg.state.log.slice(beforeDelete).filter((entry) => /delete/i.test(entry.sql)).length, 0, 'the DELETE never reached the server');
  await sql('  SELECT * FROM items WHERE id <= 3 ORDER BY id;  ');
  await clickButton('Run query');
  await driver.waitFor(`document.body.innerText.includes('rows 1–3 · last page')`, 'trimmed select');
  pass('DB-0005 read-only rejects a DELETE before the server and runs the trimmed SELECT');

  await sql('SELECT * FROM items');
  await clickButton('Explain');
  await driver.waitFor(`!!document.querySelector('[aria-label="Query plan"]') && document.querySelector('[aria-label="Query plan"]').innerText.includes('Seq Scan')`, 'plan tree');
  assert.match(await driver.evaluate(`document.querySelector('[aria-label="Query plan"]').innerText`), /on items/);
  assert.ok(pg.state.log.some((entry) => entry.sql === 'EXPLAIN (FORMAT JSON) SELECT * FROM items'));
  await clickButton('Close plan');
  pass('explain shows the estimated plan tree without executing the statement');

  await sql('SELECT pg_sleep(30)');
  await clickButton('Run query');
  await waitText('Running query…');
  await delay(500);
  await clickButton('Cancel query');
  await waitText('Query cancelled');
  await driver.waitFor(`!!(${`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Run query')`})`, 'run button back');
  for (let wait = 0; wait < 40 && pg.state.cancelled.length === 0; wait++) await delay(100);
  assert.equal(pg.state.cancelled.length, 1, 'a CancelRequest reached the server');
  await sql('SELECT 1 AS connection_ok');
  await clickButton('Run query');
  await driver.waitFor(`document.body.innerText.includes('connection_ok')`, 'next query after cancel');
  await delay(1500);
  assert.equal(await cell(0, 'connection_ok'), '1', 'no late result replaced the new one');
  pass('DB-0006 cancel stops the server statement, the UI stays usable and no stale result arrives');

  await sql('SELECT * FROM items WHERE id <= 4 ORDER BY id');
  await clickButton('Run query');
  await driver.waitFor(`document.body.innerText.includes('rows 1–4 · last page')`, 'export source');
  await clickElement(`document.querySelector('input[aria-label="Select row 2"]')`, 'row 2');
  await clickElement(`document.querySelector('input[aria-label="Select row 3"]')`, 'row 3');
  await clickButton('Export…');
  await waitText('Export 2 selected rows');
  await driver.answerNextOpenDialog([exportDir]);
  await clickButton('Choose folder');
  await waitText(`${exportDir}/query-results.csv`);
  await clickButton('Save export');
  await waitText('Saved 2 rows');
  const exported = parseCsvForTest(await fs.readFile(path.join(exportDir, 'query-results.csv'), 'utf8'));
  assert.deepEqual(exported, [['id', 'name', 'note', 'amount'], ['2', 'item-00002', 'comma, "double quote" and\nsecond line', '2.50'], ['3', 'item-00003', "'=SUM(A1:A2)", '3.75']]);
  await clickButton('Save export');
  const replace = await confirm('Cancel');
  assert.match(replace, /query-results\.csv already exists/);
  await waitText('Kept the existing file');
  await clickButton('Close');
  pass('DB-0009 export only the selected rows to a chosen folder, read back independently, with replace protection');

  await openProfile('writable');
  await clickButton('query');
  // A statement that empties or drops a table names it, the database and the connection before it runs.
  for (const [text, title] of [['DELETE FROM items', /Run DELETE without WHERE\?/], ['DROP TABLE items', /Run DROP TABLE\?/]]) {
    const sent = pg.state.log.length;
    await sql(text);
    await clickButton('Run query');
    const asked = await confirm('Cancel');
    assert.match(asked, title);
    assert.ok(asked.includes(pg.database) && asked.includes(`${prefix} writable`), asked);
    await delay(500);
    assert.ok(!pg.state.log.slice(sent).some((entry) => /delete|drop/i.test(entry.sql)), 'nothing reached the server');
  }
  pass('Run query asks before DELETE without WHERE and DROP, naming the database and connection; Cancel sends nothing');
  await clickButton('Begin transaction');
  await waitText('Transaction started');
  await sql("INSERT INTO items (id, name) VALUES (98001, 'rolled back in GUI')");
  await clickButton('Run query');
  await waitText('Transaction open · 1 statement');
  assert.ok(!pg.state.items.some((row) => row.id === 98001), 'uncommitted row is not visible outside the transaction');
  await clickButton('Roll back');
  assert.match(await confirm('Roll back'), /Discard 1 statement/);
  await waitText('Rolled back 1 statement');
  assert.ok(!pg.state.items.some((row) => row.id === 98001));
  await clickButton('Begin transaction');
  await sql("INSERT INTO items (id, name) VALUES (98002, 'committed in GUI')");
  await clickButton('Run query');
  await waitText('Transaction open · 1 statement');
  await clickButton('Commit');
  assert.match(await confirm('Commit'), new RegExp(`Save 1 statement permanently to ${pg.database} on ${prefix} writable`));
  await waitText('Committed 1 statement');
  assert.ok(pg.state.items.some((row) => row.id === 98002));
  await clickButton('Begin transaction');
  await sql("INSERT INTO items (id, name) VALUES (98003, 'lost with the connection')");
  await clickButton('Run query');
  await waitText('Transaction open · 1 statement');
  pg.dropConnections();
  await delay(300);
  await clickButton('Commit');
  await confirm('Commit');
  await waitText('closed while the transaction was open');
  assert.ok(!pg.state.items.some((row) => row.id === 98003));
  pass('DB-0008 commit and roll back explicit transactions, and report a lost connection as not saved');

  await clickButton('structure');
  await clickElement(`[...document.querySelectorAll('nav[aria-label="Database schemas"] button')].find((b) => b.textContent.trim() === 'public')`, 'writable schema public');
  await clickElement(`[...document.querySelectorAll('nav[aria-label="Database schemas"] button')].find((b) => b.textContent.trim() === 'items')`, 'writable items');
  await clickButton('Import CSV…');
  await driver.chooseFiles(() => clickElement(`document.querySelector('input[aria-label="CSV file"]')`, 'csv input'), [csvFile]);
  await waitText('2 data rows');
  await clickButton('Import rows');
  assert.match(await confirm('Import rows'), new RegExp(`Insert 2 rows from import.csv into public.items on ${prefix} writable`));
  await waitText('Imported 2 rows into public.items');
  assert.deepEqual(pg.state.items.filter((row) => row.id >= 97001 && row.id <= 97002).map((row) => row.note), ['multi\nline', 'says "hi"']);
  pass('import a CSV into a table in one confirmed transaction');

  if (socketDir) {
    await openProfile('socket');
    await clickButton('query');
    await sql('SELECT 1 AS connection_ok');
    await clickButton('Run query');
    await driver.waitFor(`document.body.innerText.includes('connection_ok')`, 'socket query');
    pass('DB-0003 run a query over a Unix domain socket profile');
  } else {
    console.log('SKIP DB-0003 Unix-domain socket profile: Windows Node cannot bind PostgreSQL Unix sockets');
  }

  // DB-0002: MySQL through the shipped mysql2 driver (and its sql-escaper dependency) against the MySQL protocol fixture.
  await openProfile('mysql', 'fixture');
  await clickElement(`[...document.querySelectorAll('nav[aria-label="Database schemas"] button')].find((b) => b.textContent.trim() === 'fixture')`, 'schema fixture');
  await clickElement(`[...document.querySelectorAll('nav[aria-label="Database schemas"] button')].find((b) => b.textContent.trim() === 'items')`, 'mysql table items');
  await driver.waitFor(`document.body.innerText.includes('fixture.items') && document.body.innerText.includes('decimal(10,2)')`, 'mysql items structure');
  await clickButton('query');
  await sql('SELECT * FROM items ORDER BY id');
  await clickButton('Run query');
  await driver.waitFor(`document.body.innerText.includes('Page 1 · rows 1–100 · more rows')`, 'mysql first page');
  assert.equal(await cell(0, 'id'), '1');
  assert.equal(await cell(2, 'note'), '=SUM(A1:A2)');
  assert.ok(my.state.log.some((entry) => entry.sql === 'START TRANSACTION READ ONLY'), 'the read-only profile wraps reads in a READ ONLY transaction');
  await sql('DELETE FROM items WHERE id = 1');
  await clickButton('Run query');
  await waitText('disabled in read-only mode');
  assert.ok(!my.state.log.some((entry) => /^delete/i.test(entry.sql)), 'the DELETE never reached the MySQL server');
  await sql('SELECT SLEEP(30)');
  await clickButton('Run query');
  await waitText('Running query…');
  await delay(500);
  await clickButton('Cancel query');
  await waitText('Query cancelled');
  for (let wait = 0; wait < 40 && my.state.killed.length === 0; wait++) await delay(100);
  assert.equal(my.state.killed.length, 1, 'KILL QUERY reached the MySQL server');
  await sql('SELECT * FROM items');
  await clickButton('Explain');
  await driver.waitFor(`document.querySelector('[aria-label="Query plan"]')?.innerText.includes('ALL scan')`, 'mysql plan tree');
  assert.ok(my.state.log.some((entry) => entry.sql === 'EXPLAIN FORMAT=JSON SELECT * FROM items'));
  await clickButton('Close plan');
  pass('DB-0002 MySQL profile: browse, page, read-only block, KILL QUERY cancel and FORMAT=JSON explain through the app driver');

  if (ssh) {
    await openProfile('tunnel');
    assert.match(ssh.log, /Accepted publickey/);
    pass('the SSH-tunnelled profile lists schemas through the disposable sshd');
  }

  // Restart with the same Electron profile: the selection and per-profile history come back.
  await openProfile('read-only');
  await driver.close();
  const again = await launchWorkspace({ project, profile: keptProfile, mainProcess: true });
  try {
    await again.open('/database', `document.body.innerText.includes(${q(`${prefix} read-only`)})`, 'database page after restart');
    await again.waitFor(`!!document.querySelector('select[aria-label="Query history"]')`, 'history after restart', 40000);
    const history = await again.evaluate(`[...document.querySelector('select[aria-label="Query history"]').options].map((o) => o.textContent)`);
    assert.ok(history.includes('SELECT pg_sleep(30)') || history.includes('SELECT * FROM items ORDER BY id'), `history: ${history}`);
    assert.ok(!history.some((entry) => entry.startsWith('INSERT INTO items')), 'history is scoped to the profile');
    pass('DB-0001 restart restores the profile and its own query history');
  } finally {
    await again.close();
  }
}, cleanup);
