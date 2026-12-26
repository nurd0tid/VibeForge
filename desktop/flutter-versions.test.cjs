const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { makeFlutterBuilder } = require('./flutter-builder.cjs');

const app = (revision, appName, widgets = {}) => ({ version: 1, revision, appName, startPageId: 'p', pages: [{ id: 'p' }], widgets });

async function setup(t) {
  const projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-versions-'));
  t.after(() => fs.rm(projectPath, { recursive: true, force: true }));
  await fs.writeFile(path.join(projectPath, 'pubspec.yaml'), 'name: demo\n');
  let builder = makeFlutterBuilder();
  const send = async (request) => {
    const { data, error } = await builder.handle({ projectPath, ...request });
    if (error) throw new Error(error);
    return data;
  };
  let view = await send({ action: 'create', document: app(0, 'One') });
  /** An edit at the current revision. */
  const act = async (action, values = {}) => { view = await send({ action, revision: view.document.revision, ...values }); return view; };
  const save = (appName, widgets) => act('save', { document: app(view.document.revision + 1, appName, widgets) });
  return { projectPath, send, act, save, list: () => send({ action: 'versions' }), now: () => view.document.appName, restart: () => { builder = makeFlutterBuilder(); }, folder: path.join(projectPath, '.vibeforge', 'builder') };
}

test('a version is saved, restored as an edit that can be undone, and the app before it is kept', async (t) => {
  const { send, act, save, list, now, restart } = await setup(t);
  await act('saveVersion', { name: '  First   screen ' });
  await save('Two', { a: {} });
  const [first] = (await list()).versions;
  assert.deepEqual([first.name, first.auto, first.pages, first.widgets, first.branch], ['First screen', false, 1, 0, 'Main']);
  assert.equal((await send({ action: 'readVersion', id: first.id })).document.appName, 'One');
  const restored = await act('restoreVersion', { id: first.id });
  assert.deepEqual([restored.document.appName, restored.document.revision, restored.history.canUndo], ['One', 2, true]);
  await act('undo');
  assert.equal(now(), 'Two');
  restart();
  // The undo history of a closed app is gone; the automatic version still has the app from before the restore.
  const { versions } = await list();
  assert.deepEqual(versions.map((version) => [version.name, version.auto, version.widgets]), [['Before restoring First screen', true, 1], ['First screen', false, 0]]);
  await assert.rejects(act('saveVersion', { name: ' ' }), /Give the version a name/);
  await assert.rejects(act('restoreVersion', { id: '../../app.vfapp' }), /Choose a saved version/);
  await act('deleteVersion', { id: first.id });
  assert.equal((await list()).versions.length, 1);
  await assert.rejects(act('restoreVersion', { id: first.id }), /no longer exists/);
});

test('saved versions are retained without an application-level count cap', async (t) => {
  const { act, list, folder } = await setup(t);
  await fs.mkdir(path.join(folder, 'versions'), { recursive: true });
  for (let index = 0; index < 200; index++) {
    await fs.writeFile(path.join(folder, 'versions', `${1700000000000 + index}-0000000a.json`), `${JSON.stringify({ name: `V${index}`, auto: index === 5, created: 1 })}\n{}`);
  }
  await act('saveVersion', { name: 'New' });
  const { versions } = await list();
  assert.deepEqual([versions.length, versions[0].name, versions.some((version) => version.name === 'V5')], [201, 'New', true]);
  await act('saveVersion', { name: 'Another' });
  assert.equal((await list()).versions.length, 202);
});

test('branches keep their own app, and an interrupted switch is settled either way', async (t) => {
  const { act, save, list, now, folder } = await setup(t);
  await act('createBranch', { name: 'Checkout' });
  await save('On the branch');
  const { current, branches } = await list();
  assert.deepEqual([branches.map((branch) => branch.name), current === branches[1].id, branches[1].from], [['Main', 'Checkout'], true, 'main']);
  const switched = await act('switchBranch', { id: 'main' });
  assert.deepEqual([now(), switched.history.canUndo], ['One', false]);
  await act('switchBranch', { id: current });
  assert.equal(now(), 'On the branch');
  await assert.rejects(act('createBranch', { name: 'checkout' }), /already a branch/);
  await assert.rejects(act('deleteBranch', { id: current }), /Open another branch/);
  // The index was written but the app file was not: the branch that is open stays open.
  const index = path.join(folder, 'branches', 'index.json');
  const value = JSON.parse(await fs.readFile(index, 'utf8'));
  await fs.writeFile(index, JSON.stringify({ ...value, current: 'main', switching: { from: current, sha256: '0' } }));
  assert.equal((await list()).current, current);
  await act('switchBranch', { id: 'main' });
  await act('deleteBranch', { id: current });
  const after = await list();
  assert.deepEqual([after.branches.length, after.versions[0].name], [1, 'Deleted branch Checkout']);
});

test('a merge keeps the app before it, moves the common version, and undoing it takes that back', async (t) => {
  const { send, act, save, list, now } = await setup(t);
  await act('createBranch', { name: 'Work' });
  await save('Branch');
  const id = (await list()).current;
  await act('switchBranch', { id: 'main' });
  await save('Main edit');
  const source = await send({ action: 'mergeSource', id });
  assert.deepEqual([source.base.appName, source.theirs.appName, source.name], ['One', 'Branch', 'Work']);
  await assert.rejects(act('applyMerge', { id, theirsDigest: 'old', document: app(0, 'Merged') }), /changed while you merged/);
  await act('applyMerge', { id, theirsDigest: source.theirsDigest, document: app(0, 'Merged'), summary: ['App name: Branch'] });
  assert.equal(now(), 'Merged');
  assert.equal((await send({ action: 'mergeSource', id })).base.appName, 'Branch');
  const { versions } = await list();
  assert.deepEqual([versions[0].name, versions[0].merge], ['Before merging Work', { from: 'Work', summary: ['App name: Branch'] }]);
  await act('undo');
  assert.deepEqual([now(), (await send({ action: 'mergeSource', id })).base.appName], ['Main edit', 'One']);
  await act('redo');
  assert.equal((await send({ action: 'mergeSource', id })).base.appName, 'Branch');
  await act('restoreVersion', { id: versions[0].id });
  assert.equal((await send({ action: 'mergeSource', id })).base.appName, 'One');
  // The other way round: the branch takes over what the main app has now.
  await act('switchBranch', { id });
  const back = await send({ action: 'mergeSource', id: 'main' });
  assert.deepEqual([back.base.appName, back.theirs.appName], ['One', 'Main edit']);
  await act('createBranch', { name: 'Nested' });
  await assert.rejects(send({ action: 'mergeSource', id: 'main' }), /not made from each other/);
});
