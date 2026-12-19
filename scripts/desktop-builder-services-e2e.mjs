// Flutter Builder journeys for Supabase, Firebase and a custom sign-in in a real Electron window: settings, operations, a
// sign-in page and a protected page are made through the UI only, saved and reopened, generated, and the generated app then
// works against a local stand-in server with fictional data. Real Supabase and Firebase projects are never contacted.
// Usage: node scripts/desktop-builder-services-e2e.mjs [screenshot-directory] [--only=supabase|firebase|custom]
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { journeys, launchWorkspace } from './electron-cdp.mjs';
import { builderGui, savedApp } from './builder-gui.mjs';
import { anonKey, firebaseKey, startStandin } from './flutter-builder-backend-standin.mjs';

const only = process.argv.find((argument) => argument.startsWith('--only='))?.slice(7);
const shots = process.argv.slice(2).find((argument) => !argument.startsWith('--'));
const flutter = process.env.FLUTTER ?? (process.platform === 'win32' ? 'flutter.bat' : 'flutter');
const flutterOptions = process.platform === 'win32' && /\.bat$/i.test(flutter) ? { shell: true } : {};
const q = JSON.stringify;
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-builder-services-'));
const server = await startStandin();
const address = `http://127.0.0.1:${server.address().port}`;
const standin = async (change) => (await fetch(`${address}/__control`, { method: 'POST', body: q(change) })).status;

const providers = {
  supabase: {
    async settings({ inDialog, tap, driver }) {
      await inDialog('Supabase project URL', address);
      await inDialog('Supabase publishable key', 'sb_secret_fixture_value_0001');
      await tap('[role="dialog"] button', 'Save settings');
      await driver.waitFor(`document.querySelector('[role="dialog"] [role="alert"]')?.textContent.includes('secret key')`, 'a server key is refused');
      await inDialog('Supabase publishable key', anonKey);
      await driver.waitFor(`!document.querySelector('[role="dialog"] [role="alert"]')`, 'an edit clears the refusal');
    },
    backend: { supabase: { url: address, key: anonKey } },
    signIn: 'supabaseSignIn',
    operations: [
      { name: 'Find tasks', kind: 'supabaseQuery', target: 'tasks', filters: [['priority', '>=', 'int', '[least]'], ['done', '==', 'bool', 'false']], order: ['priority', true], limit: '10', variables: ['least'] },
      { name: 'Add task', kind: 'supabaseInsert', target: 'tasks', fields: [['id', 'String', '[id]'], ['title', 'String', '[title]'], ['priority', 'int', '3'], ['owner', 'String', '[owner]']] },
      { name: 'Keep task', kind: 'supabaseUpsert', target: 'tasks', fields: [['id', 'String', 't7'], ['title', 'String', '[title]'], ['priority', 'int', '1'], ['owner', 'String', '[owner]']], conflict: 'id' },
      { name: 'Open total', kind: 'supabaseRpc', target: 'open_priority_total', fields: [['min_priority', 'int', '[least]']], paths: [['total', '$', 'int']] },
    ],
    list: 'Find tasks', listArgs: { least: 2 }, shown: ['Pay the rent', 'Water the plants'], hidden: 'Call Ana',
    buttons: [
      { label: 'Add', call: 'Add task', args: { id: 't9', title: 'Buy milk', owner: 'user-ana' }, show: 'title' },
      { label: 'Keep', call: 'Keep task', args: { title: 'Kept', owner: 'user-ana' }, show: 'title' },
      { label: 'Total', call: 'Open total', args: { least: 3 }, show: 'total' },
    ],
    dart: (id) => `
    for (final button in ['${id('Add')}', '${id('Keep')}', '${id('Total')}']) {
      await press(button);
      await until(() => find.text('You do not have permission to do this.').evaluate().isNotEmpty);
      await press('${id('Clear')}');
      await until(() => find.text('-').evaluate().isNotEmpty);
    }
    expect((await server())['tasks'], hasLength(3));
    await signIn();
    await press('${id('Add')}');
    await until(() => find.text('Buy milk').evaluate().isNotEmpty);
    await press('${id('Keep')}');
    await until(() => find.text('Kept').evaluate().isNotEmpty);
    await press('${id('Clear')}');
    await press('${id('Keep')}');
    await until(() => find.text('Kept').evaluate().isNotEmpty);
    await press('${id('Total')}');
    await until(() => find.text('8').evaluate().isNotEmpty);
    expect((await server())['tasks'], hasLength(5), reason: 'one insert, and one row for two upserts');`,
    after: (id) => `
    // A token past its end is renewed; when the service refuses that, the next request ends the session.
    await control({'expireTokens': true});
    await press('${id('Clear')}');
    await press('${id('Total')}');
    await until(() => find.text('8').evaluate().isNotEmpty);
    await control({'expireTokens': true, 'refuseRefresh': true});
    await press('${id('Total')}');
    await until(() => find.text('Sign in to continue.').evaluate().isNotEmpty);
    expect(AuthSession.instance.signedIn, isFalse);`,
  },
  firebase: {
    async settings({ inDialog }) {
      await inDialog('Firebase project ID', 'fixture-app-1');
      await inDialog('Firebase web API key', firebaseKey);
      await inDialog('Authentication emulator (optional)', address);
      await inDialog('Firestore emulator (optional)', address);
    },
    backend: { firebase: { projectId: 'fixture-app-1', apiKey: firebaseKey, authUrl: address, firestoreUrl: address } },
    signIn: 'firebaseSignIn',
    operations: [
      { name: 'Find notes', kind: 'firestoreQuery', target: 'notes', filters: [['priority', '>=', 'int', '[least]']], variables: ['least'] },
      { name: 'Add note', kind: 'firestoreCreate', target: 'notes', fields: [['title', 'String', '[title]'], ['priority', 'int', '1']] },
      { name: 'Change note', kind: 'firestoreUpdate', target: 'notes/[noteId]', fields: [['priority', 'int', '9']] },
      { name: 'Remove note', kind: 'firestoreDelete', target: 'notes/[noteId]' },
    ],
    list: 'Find notes', listArgs: { least: 4 }, shown: ['Rent', 'Phone'], hidden: 'Garden',
    buttons: [
      { label: 'Add', call: 'Add note', args: { title: 'Milk' }, show: 'title' },
      { label: 'Change', call: 'Change note', args: { noteId: 'n1' }, show: 'priority' },
      { label: 'Delete', call: 'Remove note', args: { noteId: 'n3' }, confirm: true },
    ],
    dart: (id) => `
    Future<Map<String, dynamic>> notes() async => (await server())['documents'] as Map<String, dynamic>;
    final before = jsonEncode(await notes());
    for (final button in ['${id('Add')}', '${id('Change')}']) {
      await press(button);
      await until(() => find.text('You do not have permission to do this.').evaluate().isNotEmpty);
      await press('${id('Clear')}');
      await until(() => find.text('-').evaluate().isNotEmpty);
    }
    expect(jsonEncode(await notes()), before);
    await signIn();
    await press('${id('Add')}');
    await until(() => find.text('Milk').evaluate().isNotEmpty);
    await press('${id('Change')}');
    await until(() => find.text('9').evaluate().isNotEmpty);
    await press('${id('Delete')}');
    await tester.pumpAndSettle();
    await tester.tap(find.text('Keep it'));
    await tester.pumpAndSettle();
    final kept = await notes();
    expect(kept.keys, contains('notes/n3'));
    expect(kept, hasLength(4));
    expect((kept['notes/n1'] as Map)['title'], {'stringValue': 'Garden'});
    expect((kept['notes/n2'] as Map)['priority'], {'integerValue': '5'});
    await press('${id('Delete')}');
    await tester.pumpAndSettle();
    await tester.tap(find.text('Delete it'));
    await until(() => find.text('Deleted').evaluate().isNotEmpty);
    expect((await notes()).keys, allOf(hasLength(3), isNot(contains('notes/n3'))));`,
    after: () => '',
  },
  custom: {
    signIn: 'customSignIn',
    calls: [
      { name: 'Own login', method: 'POST', url: `${address}/own/login`, body: '{"email": <email>, "password": <password>}', variables: ['email', 'password'], paths: [['token', '$.token', 'String'], ['userId', '$.userId', 'String'], ['problem', '$.message', 'String']] },
      { name: 'Own profile', url: `${address}/own/profile`, signedIn: true, paths: [['name', '$.name', 'String']] },
      { name: 'Own public', url: `${address}/own/public`, paths: [['name', '$.name', 'String']] },
    ],
    operations: [],
    buttons: [{ label: 'Profile', call: 'Own profile', args: {}, show: 'name' }, { label: 'Public', call: 'Own public', args: {}, show: 'name' }],
    dart: (id) => `
    await press('${id('Profile')}');
    await until(() => find.text('Sign in to continue.').evaluate().isNotEmpty);
    await signIn();
    await press('${id('Profile')}');
    await until(() => find.text('ana').evaluate().isNotEmpty);
    await press('${id('Public')}');
    await until(() => find.text('everyone').evaluate().isNotEmpty);
    for (final entry in ((await server())['log'] as List).cast<Map<String, dynamic>>()) {
      expect(entry['authorization'], entry['path'] == '/own/profile' ? startsWith('Bearer session-token') : isNull, reason: '$entry');
    }`,
    after: () => '',
  },
};

async function build(name) {
  const plan = providers[name];
  const project = path.join(workspace, `${name}_app`);
  const run = (args) => {
    const result = spawnSync(flutter, args, { cwd: project, encoding: 'utf8', ...flutterOptions });
    const output = `${result.stdout}\n${result.stderr}`;
    if (result.status !== 0) throw new Error(`flutter ${args.join(' ')} failed (${result.status})\n${output.slice(-6000)}`);
    return output;
  };
  const create = spawnSync(flutter, ['create', '--suppress-analytics', '--org', 'dev.vibeforge.e2e', '--platforms', 'web', '--offline', '--project-name', `${name}_app`, project], { encoding: 'utf8', ...flutterOptions });
  if (create.status !== 0) throw new Error(`flutter create failed\n${create.stderr}`);
  run(['pub', 'add', 'http', 'flutter_secure_storage', '--offline']);
  await standin({ reset: true });

  await journeys(`Flutter Builder with ${name}`, launchWorkspace({ project, shots: shots && path.resolve(shots) }), async (driver, pass) => {
    const { evaluate, waitFor, center, click, type } = driver;
    let doc;
    const gui = builderGui(driver, project, (next) => { doc = next; });
    const { until, choose, enter, inDialog, closed, tap, fill, select, add, palette, openApis, dialogFits, pictures, createApp, writeDart } = gui;
    const callOf = (label) => doc.api.calls.find((call) => call.name === label);
    const dialogOpen = (css, label) => waitFor(`!!document.querySelector('[role="dialog"] ${css}')`, label);

    await createApp(`${name} app`);
    const home = doc.pages[0];
    const column = Object.keys(doc.widgets).find((id) => doc.widgets[id].type === 'Column');
    await openApis();

    if (plan.settings) {
      await tap('button', 'Backend settings');
      await dialogOpen('section[aria-label="Local database"]', 'backend settings');
      await plan.settings({ ...gui, driver });
      await tap('[role="dialog"] button', 'Save settings');
      await closed();
      await until((d) => Boolean(d.backend?.[name]), 'backend settings');
      assert.deepEqual(doc.backend, plan.backend);
    }
    const rows = async (label, entries, filter) => {
      for (const [index, entry] of entries.entries()) {
        const [field, op, kind, value] = filter ? entry : [entry[0], undefined, entry[1], entry[2]];
        await tap('[role="dialog"] button', `Add ${label.toLowerCase()}`);
        await inDialog(`${label} ${index + 1} name`, field);
        if (op) await choose(`${label} ${index + 1} comparison`, op, '[role="dialog"]');
        await choose(`${label} ${index + 1} type`, kind, '[role="dialog"]');
        await inDialog(`${label} ${index + 1} value`, value);
      }
    };
    const setPaths = async (paths = []) => {
      for (const [index, [label, at, kind]] of paths.entries()) {
        await tap('[role="dialog"] button', 'Add JSON path');
        await inDialog(`JSON path ${index + 1} name`, label);
        await inDialog(`JSON path ${index + 1}`, at);
        await choose(`JSON path ${index + 1} type`, kind, '[role="dialog"]');
      }
    };
    const variable = async (index, label, kind) => {
      await tap('[role="dialog"] button', 'Add variable');
      await inDialog(`Variable ${index + 1} name`, label);
      await choose(`Variable ${index + 1} type`, kind, '[role="dialog"]');
    };
    const operation = async (wanted) => {
      await tap('button', 'Add backend operation');
      await dialogOpen('[aria-label="Operation name"]', 'operation dialog');
      await inDialog('Operation name', wanted.name);
      await choose('Operation', wanted.kind, '[role="dialog"]');
      if (wanted.target) await inDialog('Target', wanted.target);
      const fields = wanted.kind === 'supabaseRpc' ? 'Argument' : wanted.kind.startsWith('supabase') ? 'Column' : 'Field';
      await rows(fields, wanted.fields ?? []);
      await rows('Filter', wanted.filters ?? [], true);
      if (wanted.order) { await inDialog('Order by', wanted.order[0]); if (wanted.order[1]) await tap('[role="dialog"] label', 'Descending'); }
      if (wanted.limit) await inDialog('Limit', wanted.limit);
      if (wanted.conflict) await inDialog('Conflict columns', wanted.conflict);
      for (const [index, label] of (wanted.variables ?? []).entries()) await variable(index, label, 'int');
      await setPaths(wanted.paths);
      if ((wanted.fields ?? wanted.filters ?? []).length > 1) { await dialogFits(wanted.name); await pictures(`services-${name}-${wanted.kind}`); }
      await tap('[role="dialog"] button', 'Save operation');
      await closed();
      await until((d) => d.api?.calls.some((call) => call.name === wanted.name), wanted.name);
      const saved = callOf(wanted.name).operation;
      assert.deepEqual(saved, {
        kind: wanted.kind, ...(wanted.target ? { target: wanted.target } : {}),
        ...(wanted.fields ? { fields: wanted.fields.map(([field, kind, value]) => ({ name: field, type: kind, value })) } : {}),
        ...(wanted.filters ? { filters: wanted.filters.map(([field, op, kind, value]) => ({ name: field, op, type: kind, value })) } : {}),
        ...(wanted.order ? { order: { name: wanted.order[0], descending: true } } : {}), ...(wanted.limit ? { limit: Number(wanted.limit) } : {}),
        ...(wanted.conflict ? { conflict: [wanted.conflict] } : {}),
      });
    };
    for (const wanted of plan.operations) await operation(wanted);
    for (const wanted of plan.calls ?? []) {
      await tap('button', 'Add API call');
      await dialogOpen('[aria-label="Call name"]', 'call dialog');
      await inDialog('Call name', wanted.name);
      if (wanted.method) await choose('Method', wanted.method, '[role="dialog"]');
      await inDialog('URL', wanted.url);
      if (wanted.body) await inDialog('JSON body', wanted.body);
      for (const [index, label] of (wanted.variables ?? []).entries()) await variable(index, label, 'String');
      await setPaths(wanted.paths);
      if (wanted.signedIn) assert.ok(await evaluate(`[...document.querySelectorAll('[role="dialog"] label')].find((label) => label.textContent.startsWith('Send the signed-in')).querySelector('input').disabled`), 'the token needs a sign-in operation first');
      await tap('[role="dialog"] button', 'Save call');
      await closed();
      await until((d) => d.api?.calls.some((call) => call.name === wanted.name), wanted.name);
    }
    // Sign in and out: the password or token is always a variable, so it cannot be stored in the project.
    for (const [label, kind] of [['Sign in', plan.signIn], ['Sign out', 'signOut']]) {
      await tap('button', 'Add backend operation');
      await dialogOpen('[aria-label="Operation name"]', 'operation dialog');
      await inDialog('Operation name', label);
      await choose('Operation', kind, '[role="dialog"]');
      if (label === 'Sign in') {
        const secret = name === 'custom' ? 'token' : 'password';
        await inDialog(`Value of ${secret}`, 'typed-in-the-editor');
        await tap('[role="dialog"] button', 'Save operation');
        await waitFor(`!!document.querySelector('[role="dialog"] [role="alert"]')`, `a fixed ${secret} is refused`);
        await inDialog(`Value of ${secret}`, `[${secret}]`);
      }
      await tap('[role="dialog"] button', 'Save operation');
      await closed();
      await until((d) => d.api.calls.some((call) => call.name === label), label);
    }
    for (const wanted of (plan.calls ?? []).filter((entry) => entry.signedIn)) {
      await click(await center(`[aria-label="Edit API call ${wanted.name}"]`));
      await dialogOpen('[aria-label="Call name"]', 'call dialog');
      await tap('[role="dialog"] label', 'Send the signed-in user');
      await tap('[role="dialog"] button', 'Save call');
      await closed();
      await until(() => callOf(wanted.name).signedIn === true, 'the call sends the token');
    }
    pass(`${name}: save the settings, the sign-in and ${plan.operations.length + (plan.calls?.length ?? 0)} operations; fixed passwords and server keys are refused`);

    const ids = {};
    const steps = (id) => doc.widgets[id].actions?.onTap ?? [];
    const button = async (parentId, label) => {
      ids[label] = await add(parentId, 'button', 'Button', 'Button');
      await fill('Label', label, (d) => d.widgets[ids[label]].props.label === label);
      return ids[label];
    };
    const step = async (id, kind) => {
      const at = steps(id).length;
      await choose('Add On tap action', kind);
      await until(() => steps(id)[at]?.type === kind, `${kind} action`);
      return at;
    };
    const runCall = async (id, label, args = {}) => {
      const at = await step(id, 'apiCall');
      const css = `[aria-label="On tap actions"] > ol > li:nth-child(${at + 1})`;
      await choose('API call', callOf(label).id, css);
      await until(() => steps(id)[at].call === callOf(label).id, label);
      for (const [key, value] of Object.entries(args)) {
        if (typeof value === 'string' && /^(widget|output):/.test(value)) {
          await choose(`Value for ${key} source`, value, css);
          await until(() => steps(id)[at].args[key] && !('literal' in steps(id)[at].args[key]), `${key} from ${value}`);
        } else await fill(`Value for ${key}`, String(value), () => steps(id)[at].args[key]?.literal === value);
      }
      return steps(id)[at].output;
    };
    /** In a branch of a button's condition, set the answer to a field of the call's result. */
    const store = async (id, branch, output, field) => {
      const scopeLabel = branch === 'then' ? 'If true' : 'Otherwise';
      const list = `[aria-label="${scopeLabel} actions"]`;
      const inner = () => steps(id)[1][branch];
      await choose(`Add ${scopeLabel} action`, 'updateState');
      await until(() => inner().length === 1, `${scopeLabel} action`);
      if (inner()[0].operation !== 'set') await choose('Operation', 'set', list);
      await until(() => inner()[0].operation === 'set', 'set');
      await choose('New value source', `output:${output}.${field}`, list);
      await until(() => inner()[0].value?.field === field, `show ${field}`);
    };

    await click(await center('[aria-label="App and page state panel"]'));
    await enter('[aria-label="New app variable name"]', 'answer');
    await choose('New app variable type', 'String');
    await enter('[aria-label="New app variable initial value"]', '-');
    await click(await center('[aria-label="Add app variable"]'));
    await until((d) => d.appState?.length === 1, 'answer');
    await palette();
    ids.answer = await add(column, 'text', 'Text', 'Text');
    await choose('Bind Text', 'app:answer');
    await until((d) => d.widgets[ids.answer].bindings?.text?.name === 'answer', 'answer bound');

    if (plan.list) {
      const list = await add(column, 'column', 'Column', 'Column');
      const row = await add(list, 'text', 'Text', 'Text');
      await select(list);
      await choose('Repeat for API call', callOf(plan.list).id);
      await until((d) => d.widgets[list].query?.call === callOf(plan.list).id, 'list query');
      for (const [key, value] of Object.entries(plan.listArgs)) await fill(`Query value for ${key}`, String(value), (d) => d.widgets[list].query.args[key]?.literal === value, '#inspector-query');
      await select(row);
      await choose('Bind Text', 'item:item');
      await until((d) => d.widgets[row].itemBindings?.text, 'item binding');
      await fill('Text item path', '$.title', (d) => d.widgets[row].itemBindings.text.path === '$.title');
      ids.list = list;
      ids.row = row;
    }
    for (const entry of plan.buttons) {
      const id = await button(column, entry.label);
      if (entry.confirm) {
        await step(id, 'confirmDialog');
        await fill('Cancel button', 'Keep it', () => steps(id)[0].cancel === 'Keep it');
        await fill('Confirm button', 'Delete it', () => steps(id)[0].confirm === 'Delete it');
        await step(id, 'condition');
        assert.deepEqual(steps(id)[1].condition.terms[0].left, { output: steps(id)[0].output }, 'the condition tests the answer to the dialog');
        const inner = () => steps(id)[1].then;
        await choose('Add If true action', 'apiCall');
        await until(() => inner().length === 1, 'delete action');
        await choose('API call', callOf(entry.call).id);
        await until(() => inner()[0].call === callOf(entry.call).id, entry.call);
        await fill('Value for noteId', entry.args.noteId, () => inner()[0].args.noteId?.literal === entry.args.noteId);
        await choose('Add If true action', 'snackBar');
        await until(() => inner().length === 2, 'notice');
        await fill('Message', 'Deleted', () => inner()[1].message.literal === 'Deleted');
        continue;
      }
      const output = await runCall(id, entry.call, entry.args);
      await step(id, 'condition');
      await choose('Condition 1 value', `output:${output}.succeeded`);
      await until(() => steps(id)[1].condition.terms[0].left.field === 'succeeded', 'condition on the result');
      if (steps(id)[1].condition.terms[0].right?.literal !== true) {
        await choose('Condition 1 compared value', 'true');
        await until(() => steps(id)[1].condition.terms[0].right.literal === true, 'succeeded is true');
      }
      await store(id, 'then', output, entry.show);
      await store(id, 'else', output, 'errorMessage');
      if (entry === plan.buttons[0]) await pictures(`services-${name}-actions`);
    }
    const clear = await button(column, 'Clear');
    await step(clear, 'updateState');
    await choose('Operation', 'set', '#inspector-actions');
    await until(() => steps(clear)[0].operation === 'set', 'clear');
    await fill('New value', '-', () => steps(clear)[0].value?.literal === '-');
    pass(`${name}: bind ${plan.list ? 'a filtered list and ' : ''}${plan.buttons.length} buttons whose result or refusal is shown`);

    const page = async (label) => {
      await click(await center('[aria-label="New page name"]'));
      await type(label);
      await click(await center('[aria-label="Add page"]'));
      await until((d) => d.pages.some((entry) => entry.name === label), `${label} page`);
      const made = doc.pages.find((entry) => entry.name === label);
      await palette();
      const inner = doc.widgets[made.rootId].children.find((id) => doc.widgets[id].type === 'Column') ?? await add(made.rootId, 'column', 'Column', 'Column');
      return { id: made.id, column: inner };
    };
    const login = await page('Login');
    for (const label of ['Email', 'Password']) {
      ids[label] = await add(login.column, 'text field', 'Text field', 'TextField');
      await fill('Label', label, (d) => d.widgets[ids[label]].props.label === label);
    }
    ids.problem = await add(login.column, 'text', 'Text', 'Text');
    await choose('Bind Text', 'app:answer');
    await until((d) => d.widgets[ids.problem].bindings?.text, 'problem bound');
    const enterId = await button(login.column, 'Enter');
    const typed = { email: `widget:${ids.Email}`, password: `widget:${ids.Password}` };
    const reason = name === 'custom' ? 'problem' : 'errorMessage';
    let failed;
    if (name === 'custom') {
      failed = await runCall(enterId, 'Own login', typed);
      await runCall(enterId, 'Sign in', { token: `output:${failed}.token`, userId: `output:${failed}.userId` });
    } else failed = await runCall(enterId, 'Sign in', typed);
    const at = await step(enterId, 'updateState');
    const last = `[aria-label="On tap actions"] > ol > li:nth-child(${at + 1})`;
    await choose('Operation', 'set', last);
    await until(() => steps(enterId)[at].operation === 'set', 'set the problem');
    await choose('New value source', `output:${failed}.${reason}`, last);
    await until(() => steps(enterId)[at].value?.field === reason, 'the problem as the value');

    await click(await center('[data-reveal-tab="rail-pages"], [aria-label="Pages panel"]'));
    const inside = await page('Account');
    ids.who = await add(inside.column, 'text', 'Text', 'Text');
    const signedInAs = name === 'custom' ? 'userId' : 'userEmail';
    await choose('Bind Text', `auth:${signedInAs}`);
    await until((d) => d.widgets[ids.who].bindings?.text?.name === signedInAs, 'the signed-in user');
    await runCall(await button(inside.column, 'Leave'), 'Sign out');

    await openApis();
    await tap('button', 'Backend settings');
    await dialogOpen('section[aria-label="Protected pages"]', 'backend settings');
    await choose('Sign-in page', login.id, '[role="dialog"]');
    await tap('[role="dialog"] label', 'Account requires sign-in');
    await pictures(`services-${name}-protected`);
    await tap('[role="dialog"] button', 'Save settings');
    await closed();
    await until((d) => d.backend?.signInPage === login.id && d.pages.find((entry) => entry.id === inside.id).requiresSignIn === true, 'protected page');
    await click(await center('[data-reveal-tab="rail-pages"], [aria-label="Pages panel"]'));
    await tap('[aria-label="Pages"] button', home.name);
    await waitFor(`!!document.querySelector('[data-widget-row="${column}"]')`, 'home tree');
    await palette();
    const open = await button(column, 'Account');
    await step(open, 'navigate');
    await choose('Navigate to page', inside.id);
    await until(() => steps(open)[0].page === inside.id, 'open the account');
    pass(`${name}: build a sign-in page, a protected page with the user and a sign-out`);

    // Reopen: the same operations, values and protection, and an edit keeps every ID.
    const before = await savedApp(project);
    await driver.open('/flutter-builder', `!!document.querySelector('[role="tree"][aria-label="Widget tree"]')`, 'Flutter Builder again');
    assert.deepEqual(await savedApp(project), before, 'opening changes nothing');
    await openApis();
    for (const wanted of [...plan.operations, { name: 'Sign in', secret: name === 'custom' ? 'token' : 'password' }]) {
      await click(await center(`[aria-label="Edit API call ${wanted.name}"]`));
      await dialogOpen('[aria-label="Operation name"]', 'operation after reopening');
      const value = (label) => evaluate(`document.querySelector('[role="dialog"] [aria-label=${q(label)}]')?.value`);
      if (wanted.target) assert.equal(await value('Target'), wanted.target);
      for (const [index, filter] of (wanted.filters ?? []).entries()) assert.deepEqual(await Promise.all(['name', 'comparison', 'type', 'value'].map((part) => value(`Filter ${index + 1} ${part}`))), filter);
      if (wanted.secret) assert.equal(await value(`Value of ${wanted.secret}`), `[${wanted.secret}]`);
      await tap('[role="dialog"] button', 'Cancel');
      await closed();
    }
    await tap('button', 'Backend settings');
    await dialogOpen('[aria-label="Sign-in page"]', 'settings after reopening');
    assert.equal(await evaluate(`document.querySelector('[role="dialog"] [aria-label="Sign-in page"]').value`), login.id);
    assert.ok(await evaluate(`[...document.querySelectorAll('[role="dialog"] label')].find((label) => label.textContent.includes('Account requires sign-in')).querySelector('input').checked`));
    await tap('[role="dialog"] button', 'Cancel');
    await closed();
    await select(clear);
    await fill('Label', 'Clear it', (d) => d.widgets[clear].props.label === 'Clear it');
    assert.deepEqual(Object.keys(doc.widgets), Object.keys(before.widgets), 'an edit keeps every widget ID');
    await writeDart('lib/vibeforge/auth_session.dart');
    const settings = await fs.readFile(path.join(project, '.vibeforge', 'builder', 'app.vfapp.json'), 'utf8');
    for (const hidden of ['typed-in-the-editor', 'sb_secret_', 'session-token', 'blue-river-7']) assert.ok(!settings.includes(hidden), `the project holds ${hidden}`);
    pass(`${name}: reopen with every operation, filter and the protection as saved, then edit and generate`);

    await standin({ reset: true });
    await fs.rm(path.join(project, 'test'), { recursive: true });
    await fs.mkdir(path.join(project, 'test'));
    await fs.writeFile(path.join(project, 'test', 'widget_test.dart'), `import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:${name}_app/vibeforge/api_calls.dart';
import 'package:${name}_app/vibeforge/app.dart';
import 'package:${name}_app/vibeforge/auth_session.dart';

Finder key(String id) => find.byKey(ValueKey('vf:$id'));

void main() {
  setUp(() async {
    HttpOverrides.global = null;
    apiClient = http.Client();
    FlutterSecureStorage.setMockInitialValues({});
    await AuthSession.instance.clear();
  });
  testWidgets('the UI-built app works against the service', (tester) async {
    tester.view.physicalSize = const Size(600, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
${plan.after((label) => ids[label]) ? `    Future<void> control(Map<String, Object?> change) async => tester.runAsync(() => http.Client().post(Uri.parse('${address}/__control'), body: jsonEncode(change)));
` : ''}    Future<Map<String, dynamic>> server() async => (await tester.runAsync(() async => jsonDecode((await http.Client().get(Uri.parse('${address}/__state'))).body) as Map<String, dynamic>))!;
    Future<void> press(String id) async { await tester.ensureVisible(key(id)); await tester.tap(key(id)); await tester.pump(); }
    Future<void> until(bool Function() done) async {
      for (var round = 0; round < 100 && !done(); round++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
        await tester.pump(const Duration(milliseconds: 20));
      }
      await tester.pumpAndSettle();
      expect(done(), isTrue);
    }
    Future<void> openAccount() async { await press('${open}'); await tester.pumpAndSettle(); }
    Future<void> back() async { await tester.binding.handlePopRoute(); await tester.pumpAndSettle(); }
    Future<String?> session() => const FlutterSecureStorage().read(key: 'vibeforge.session');

    // Signing in from the protected page: a wrong password stays out and stores nothing.
    Future<void> signIn() async {
      await openAccount();
      expect(key('${ids.who}'), findsNothing);
      await tester.enterText(key('${ids.Email}'), 'ana@example.test');
      await tester.enterText(key('${ids.Password}'), 'wrong');
      await press('${enterId}');
      await until(() => tester.widget<Text>(key('${ids.problem}')).data!.contains('password'));
      expect(AuthSession.instance.signedIn, isFalse);
      expect(await session(), isNull);
      await tester.enterText(key('${ids.Password}'), 'blue-river-7');
      await press('${enterId}');
      await until(() => key('${ids.who}').evaluate().isNotEmpty);
      expect(tester.widget<Text>(key('${ids.who}')).data, '${name === 'custom' ? 'user-ana' : 'ana@example.test'}');
      expect(await session(), allOf(contains('session-token'), isNot(contains('blue-river-7'))));
      await back();
    }

    await tester.pumpWidget(const VibeForgeApp());
    await tester.pump(); // Not pumpAndSettle: the loading indicator would run the test's clock past the request's time limit.
${plan.list ? `    await until(() => find.text('${plan.shown[0]}').evaluate().isNotEmpty);
    expect(find.text('${plan.shown[1]}'), findsOneWidget);
    expect(find.text('${plan.hidden}'), findsNothing);` : ''}
${plan.dart((label) => ids[label])}
    await openAccount();
    expect(key('${ids.who}'), findsOneWidget, reason: 'still signed in');
    await press('${ids.Leave}');
    await until(() => key('${enterId}').evaluate().isNotEmpty);
    expect(key('${ids.who}'), findsNothing);
    expect([AuthSession.instance.signedIn, AuthSession.instance.userId, await session()], [false, '', null]);
    await back();
${plan.after((label) => ids[label]) ? `    await signIn();${plan.after((label) => ids[label])}` : ''}
    for (var round = 0; round < 5; round++) { await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 40))); await tester.pump(); }
    expect(tester.takeException(), isNull);
  });
}
`);
    run(['pub', 'get', '--offline']);
    assert.match(run(['analyze']), /No issues found/);
    // The stand-in runs in this process, so the test must not block it.
    const test = spawn(flutter, ['test'], { cwd: project, shell: process.platform === 'win32', windowsHide: process.platform === 'win32' });
    let output = '';
    for (const stream of [test.stdout, test.stderr]) stream.on('data', (chunk) => { output += chunk; });
    const code = await new Promise((resolve) => test.on('exit', resolve));
    assert.equal(code, 0, output.slice(-5000));
    assert.match(output, /All tests passed/);
    pass(`${name}: the generated app signs in and out, guards the page and ${plan.list ? 'filters, writes and shows refusals' : 'sends the token only where asked'}`);
  });
}

try {
  for (const name of Object.keys(providers)) if (!only || only === name) await build(name);
} finally {
  server.closeAllConnections();
  server.close();
  if (process.env.KEEP) console.log(`Kept ${workspace}`);
  else await fs.rm(workspace, { recursive: true, force: true });
}
