const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { makeDesignWorkbench } = require('./design-workbench.cjs');

// A minimal engine double. The real Rust bridge is covered by scripts/desktop-design-smoke.cjs.
function fakeEngine(calls = []) {
  return async (_binary, request) => {
    calls.push(request.action);
    let document;
    if (request.action === 'create') document = { version: 1, revision: 0, name: request.name, pages: [{ id: 'p', name: 'Page 1', children: [] }], nodes: {} };
    else document = JSON.parse(request.documentJson);
    if (request.action === 'apply') {
      if (document.revision !== request.expectedRevision) throw new Error('The design changed. Reload the latest revision before editing.');
      for (const operation of request.operations) {
        if (operation.type !== 'renameDocument') throw new Error('Unsupported test operation.');
        document.name = operation.name;
      }
      document.revision++;
    }
    if (request.action === 'restore') {
      if (document.revision !== request.expectedRevision) throw new Error('The design changed. Reload the latest revision before editing.');
      document = { ...JSON.parse(request.snapshotJson), revision: document.revision + 1 };
    }
    const documentJson = JSON.stringify(document);
    return { ok: true, document, scene: { nodes: [] }, ...(request.includeDocumentJson ? { documentJson } : {}) };
  };
}

async function setup(t) {
  const projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-design-history-'));
  t.after(() => fs.rm(projectPath, { recursive: true, force: true }));
  const workbench = makeDesignWorkbench(() => '/engine', fakeEngine());
  const call = async (fields) => {
    const result = await workbench.handle({ projectPath, ...fields });
    return result;
  };
  const ok = async (fields) => {
    const result = await call(fields);
    assert.ok('data' in result, result.error);
    return result.data;
  };
  return { projectPath, call, ok };
}

const rename = (id, revision, name) => ({ action: 'apply', id, revision, operations: [{ type: 'renameDocument', name }] });

test('Figma import stores and reopens embedded images larger than 8 MB', async (t) => {
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-design-large-image-'));
  t.after(() => fs.rm(userData, { recursive: true, force: true }));
  const workbench = makeDesignWorkbench(() => '/engine', fakeEngine(), { getUserData: () => userData });
  const bytes = Buffer.alloc(9 * 1024 * 1024);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const document = { version: 1, revision: 0, name: 'Large image', pages: [{ id: 'p', name: 'Page 1', children: [] }], nodes: {}, assets: { [sha256]: { sha256, mediaType: 'image/png', byteLength: bytes.length } } };
  const view = await workbench.importDocument({ kind: 'library' }, 'Large image', JSON.stringify(document), [{ sha256, bytes }]);
  const image = await workbench.handle({ action: 'get-image', location: { kind: 'library' }, id: view.id, sha256 });
  assert.ok(image.data, image.error);
  assert.equal(Buffer.from(image.data.data, 'base64').length, bytes.length);
});

test('undo and redo restore saved snapshots as new monotonic revisions', async (t) => {
  const { projectPath, ok, call } = await setup(t);
  const created = await ok({ action: 'create', name: 'History' });
  assert.deepEqual(created.history, { canUndo: false, canRedo: false });
  const first = await ok(rename(created.id, 0, 'One'));
  const second = await ok(rename(created.id, first.document.revision, 'Two'));
  assert.equal(second.history.canUndo, true);
  const undone = await ok({ action: 'undo', id: created.id, revision: 2 });
  assert.equal(undone.document.name, 'One');
  assert.equal(undone.document.revision, 3);
  assert.deepEqual(undone.history, { canUndo: true, canRedo: true });
  const file = path.join(projectPath, '.vibeforge', 'design', created.id);
  assert.match(await fs.readFile(file, 'utf8'), /"name":"One"/);
  const twice = await ok({ action: 'undo', id: created.id, revision: 3 });
  assert.equal(twice.document.name, 'History');
  assert.deepEqual(twice.history, { canUndo: false, canRedo: true });
  assert.match((await call({ action: 'undo', id: created.id, revision: 4 })).error, /nothing to undo/);
  const redone = await ok({ action: 'redo', id: created.id, revision: 4 });
  assert.equal(redone.document.name, 'One');
  // A new edit after undo discards the redo branch.
  const branched = await ok(rename(created.id, 5, 'Branch'));
  assert.deepEqual(branched.history, { canUndo: true, canRedo: false });
  assert.match((await call({ action: 'redo', id: created.id, revision: 6 })).error, /nothing to redo/);
  const reopened = await ok({ action: 'open', id: created.id });
  assert.equal(reopened.history.canUndo, true);
});

test('stale revisions are rejected and outside edits discard history', async (t) => {
  const { projectPath, ok, call } = await setup(t);
  const created = await ok({ action: 'create', name: 'Outside' });
  await ok(rename(created.id, 0, 'Edited'));
  const stale = await call({ action: 'undo', id: created.id, revision: 0 });
  assert.match(stale.error, /changed/);
  const file = path.join(projectPath, '.vibeforge', 'design', created.id);
  const saved = JSON.parse(await fs.readFile(file, 'utf8'));
  await fs.writeFile(file, JSON.stringify({ ...saved, name: 'External', revision: 9 }) + '\n');
  const reopened = await ok({ action: 'open', id: created.id });
  assert.deepEqual(reopened.history, { canUndo: false, canRedo: false });
  assert.match((await call({ action: 'undo', id: created.id, revision: 9 })).error, /nothing to undo/);
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).name, 'External');
});

test('history keeps at most 100 undo steps', async (t) => {
  const { ok, call } = await setup(t);
  const created = await ok({ action: 'create', name: 'Bounded' });
  let revision = 0;
  for (let index = 0; index < 105; index++) revision = (await ok(rename(created.id, revision, `Name ${index}`))).document.revision;
  for (let index = 0; index < 100; index++) revision = (await ok({ action: 'undo', id: created.id, revision })).document.revision;
  const exhausted = await call({ action: 'undo', id: created.id, revision });
  assert.match(exhausted.error, /nothing to undo/);
  const current = await ok({ action: 'open', id: created.id });
  assert.equal(current.document.name, 'Name 4');
});

test('drafts live in the local design library without a project, and Save As and Open use only dialog-chosen files', async (t) => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-design-library-'));
  t.after(() => fs.rm(profile, { recursive: true, force: true }));
  let openChoice = null;
  let saveChoice = null;
  const make = () => makeDesignWorkbench(() => '/engine', fakeEngine(), {
    getUserData: () => profile, chooseOpenFile: async () => openChoice, chooseSaveFile: async () => saveChoice,
  });
  let workbench = make();
  const ok = async (request) => {
    const result = await workbench.handle(request);
    assert.ok(!result.error, result.error);
    return result.data;
  };
  const library = { kind: 'library' };
  assert.deepEqual(await ok({ action: 'list', location: library }), []);
  const draft = await ok({ action: 'create', location: library, name: 'Finance app' });
  assert.deepEqual(draft.location, library);
  assert.match(draft.id, /--Finance app\.vfdesign\.json$/);
  assert.deepEqual((await ok({ action: 'list', location: library })).map((row) => row.name), ['Finance app']);
  const edited = await ok({ action: 'apply', location: library, id: draft.id, revision: 0, operations: [{ type: 'renameDocument', name: 'Finance' }] });
  assert.equal(edited.document.revision, 1);
  // Every edit is written at once, so a new session reads the latest revision.
  workbench = make();
  assert.equal((await ok({ action: 'open', location: library, id: draft.id })).document.name, 'Finance');

  const external = path.join(profile, 'shared', 'Finance copy.vfdesign.json');
  await fs.mkdir(path.dirname(external));
  assert.match((await workbench.handle({ action: 'open', location: { kind: 'file', path: external }, id: external })).error, /Open… first/);
  saveChoice = null;
  assert.equal(await ok({ action: 'save-as', location: library, id: draft.id }), null);
  saveChoice = external.replace(/\.vfdesign\.json$/, '');
  const copy = await ok({ action: 'save-as', location: library, id: draft.id });
  assert.deepEqual(copy.location, { kind: 'file', path: external });
  assert.equal(copy.id, external);
  assert.equal(JSON.parse(await fs.readFile(external, 'utf8')).name, 'Finance');
  await ok({ action: 'apply', location: copy.location, id: external, revision: 1, operations: [{ type: 'renameDocument', name: 'Shared' }] });
  assert.equal((await ok({ action: 'open', location: library, id: draft.id })).document.name, 'Finance');

  // A restarted app reopens the external file from Recent, but no other path.
  workbench = make();
  const recent = await ok({ action: 'recent' });
  assert.deepEqual(recent.map((row) => [row.location.kind, row.name]), [['library', 'Finance'], ['file', 'Shared'], ['library', 'Finance app']].slice(0, recent.length));
  assert.equal((await ok({ action: 'open', location: { kind: 'file', path: external }, id: external })).document.name, 'Shared');
  const other = path.join(profile, 'shared', 'Other.vfdesign.json');
  await fs.copyFile(external, other);
  assert.match((await workbench.handle({ action: 'open', location: { kind: 'file', path: other }, id: other })).error, /Open… first/);
  openChoice = path.join(profile, 'shared', 'notes.txt');
  assert.match((await workbench.handle({ action: 'open-file' })).error, /\.vfdesign\.json/);
  openChoice = other;
  assert.equal((await ok({ action: 'open-file' })).id, other);
  await ok({ action: 'remove-recent', location: { kind: 'file', path: other }, id: other });
  assert.ok(!(await ok({ action: 'recent' })).some((row) => row.id === other));
  await fs.rm(external);
  assert.ok(!(await ok({ action: 'recent' })).some((row) => row.id === external), 'missing files drop out of Recent');
});

test('placed images are stored by content digest beside the document and read back only when intact', async (t) => {
  const { projectPath, call, ok } = await setup(t);
  const draft = await ok({ action: 'create', name: 'Images' });
  // A 1×1 PNG.
  const png = 'iVBORw0KGODhAQABAPAAAP///wAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==';
  const pngBytes = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  const stored = await ok({ action: 'put-image', id: draft.id, data: pngBytes.toString('base64') });
  assert.equal(stored.mediaType, 'image/png');
  assert.equal(stored.byteLength, pngBytes.length);
  assert.match(stored.sha256, /^[\da-f]{64}$/);
  const file = path.join(projectPath, '.vibeforge', 'design', 'assets', stored.sha256);
  assert.deepEqual(await fs.readFile(file), pngBytes);
  // Placing the same image again reuses the stored bytes.
  assert.deepEqual(await ok({ action: 'put-image', id: draft.id, data: pngBytes.toString('base64') }), stored);
  const read = await ok({ action: 'get-image', id: draft.id, sha256: stored.sha256 });
  assert.equal(Buffer.from(read.data, 'base64').equals(pngBytes), true);

  assert.match((await call({ action: 'put-image', id: draft.id, data: Buffer.from('<svg/>').toString('base64') })).error, /PNG, JPEG, GIF or WebP/);
  assert.match((await call({ action: 'put-image', id: draft.id, data: png.replace('iVBOR', 'AAAAA') })).error, /PNG, JPEG, GIF or WebP/);
  assert.match((await call({ action: 'get-image', id: draft.id, sha256: '../x' })).error, /Choose a design image/);
  await fs.writeFile(file, Buffer.concat([pngBytes, Buffer.from([0])]));
  assert.match((await call({ action: 'get-image', id: draft.id, sha256: stored.sha256 })).error, /damaged/);
  // A damaged or missing image comes back with its own bytes only; another image is never put in its place.
  const different = Buffer.concat([pngBytes, Buffer.from([7])]);
  assert.match((await call({ action: 'put-image', id: draft.id, data: different.toString('base64'), expect: stored.sha256 })).error, /different image/);
  assert.match((await call({ action: 'get-image', id: draft.id, sha256: stored.sha256 })).error, /damaged/);
  assert.deepEqual(await ok({ action: 'put-image', id: draft.id, data: pngBytes.toString('base64'), expect: stored.sha256 }), stored);
  assert.deepEqual(await fs.readFile(file), pngBytes);
  assert.deepEqual(await fs.readdir(path.dirname(file)), [stored.sha256], 'one copy, no leftovers');
  assert.match((await call({ action: 'put-image', id: 'missing--x.vfdesign.json', data: pngBytes.toString('base64') })).error, /Select a saved design document/);
});

test('named versions save, restore (undoably, keeping the replaced state), branch into a new design and delete', async (t) => {
  const { projectPath, ok, call } = await setup(t);
  const created = await ok({ action: 'create', name: 'Versions' });
  const first = await ok(rename(created.id, 0, 'One'));
  let versions = await ok({ action: 'save-version', id: created.id, name: 'Approved' });
  assert.equal(versions.length, 1);
  assert.deepEqual([versions[0].name, versions[0].revision, versions[0].auto], ['Approved', first.document.revision, false]);
  await ok(rename(created.id, first.document.revision, 'Two'));
  const restored = await ok({ action: 'restore-version', id: created.id, version: versions[0].id, revision: 2 });
  assert.equal(restored.document.name, 'One');
  assert.equal(restored.document.revision, 3, 'a restore is a new revision');
  assert.equal(restored.history.canUndo, true, 'and can be undone');
  versions = await ok({ action: 'versions', id: created.id });
  assert.deepEqual(versions.map((version) => version.name), ['Before restoring “Approved”', 'Approved']);
  assert.equal(versions[0].auto, true);
  assert.match((await call({ action: 'restore-version', id: created.id, version: versions[1].id, revision: 1 })).error, /changed|revision/);
  // The document itself is untouched by saving versions, and the version folder is not listed as a design.
  const listed = await ok({ action: 'list' });
  assert.equal(listed.length, 1);
  const branch = await ok({ action: 'branch-version', id: created.id, version: versions[1].id, name: 'Alt idea' });
  assert.equal(branch.name, 'Alt idea');
  const opened = await ok({ action: 'open', id: branch.id });
  assert.deepEqual([opened.document.name, opened.document.revision], ['Alt idea', 0]);
  assert.equal((await ok({ action: 'list' })).length, 2);
  assert.match((await call({ action: 'branch-version', id: created.id, version: versions[1].id, name: '../bad' })).error, /Name the branch/);
  assert.match((await call({ action: 'restore-version', id: created.id, version: '../x.json', revision: 3 })).error, /Choose a saved version/);
  versions = await ok({ action: 'delete-version', id: created.id, version: versions[0].id });
  assert.deepEqual(versions.map((version) => version.name), ['Approved']);
  assert.ok(await fs.stat(path.join(projectPath, '.vibeforge', 'design', `${created.id}.versions`)));
});

test('comment threads are stored beside the design, validated, and anchored to layers', async (t) => {
  const { projectPath, ok, call } = await setup(t);
  const created = await ok({ action: 'create', name: 'Comments' });
  const empty = await ok({ action: 'comments', id: created.id });
  assert.deepEqual(empty.threads, []);
  assert.ok(empty.author);
  const thread = { id: 't1', nodeId: 'n1', pageId: 'p', resolved: false, messages: [{ id: 'm1', text: 'Tighten this spacing' }] };
  const saved = await ok({ action: 'put-comments', id: created.id, threads: [thread] });
  assert.equal(saved.threads[0].messages[0].author, empty.author, 'the local user is the author');
  saved.threads[0].messages.push({ id: 'm2', text: 'Done', author: 'Reviewer', created: new Date().toISOString() });
  saved.threads[0].resolved = true;
  await ok({ action: 'put-comments', id: created.id, threads: saved.threads });
  const reread = await ok({ action: 'comments', id: created.id });
  assert.deepEqual([reread.threads[0].resolved, reread.threads[0].messages.length, reread.threads[0].nodeId], [true, 2, 'n1']);
  const pinned = await ok({ action: 'put-comments', id: created.id, threads: [{ ...reread.threads[0], x: 12.5, y: -4 }] });
  assert.deepEqual([pinned.threads[0].x, pinned.threads[0].y], [12.5, -4]);
  assert.match((await call({ action: 'put-comments', id: created.id, threads: [{ ...reread.threads[0], x: 'left', y: 0 }] })).error, /position on the canvas/);
  assert.match((await call({ action: 'put-comments', id: created.id, threads: [{ id: 't2', messages: [] }] })).error, /at least one message/);
  assert.match((await call({ action: 'put-comments', id: created.id, threads: [{ id: 't2', messages: [{ id: 'm', text: ' ' }] }] })).error, /must contain text/);
  const longMessages = Array.from({ length: 201 }, (_, index) => ({ id: `long-${index}`, text: 'x'.repeat(4_001) }));
  assert.equal((await call({ action: 'put-comments', id: created.id, threads: [{ id: 'long', messages: longMessages }] })).data.threads[0].messages.length, 201);
  const document = await fs.readFile(path.join(projectPath, '.vibeforge', 'design', created.id), 'utf8');
  assert.doesNotMatch(document, /Tighten/, 'comments are not part of the document');
});

test('a branch is reviewed and merged into its design, and updated from it, through the real engine', async (t) => {
  const binary = path.join(__dirname, '..', 'crates', 'visual-core', 'target', 'release', process.platform === 'win32' ? 'vibeforge-visual-core.exe' : 'vibeforge-visual-core');
  if (!await fs.stat(binary).catch(() => null)) return t.skip('build the visual engine first');
  const projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-design-branch-'));
  t.after(() => fs.rm(projectPath, { recursive: true, force: true }));
  const workbench = makeDesignWorkbench(() => binary);
  const call = (fields) => workbench.handle({ projectPath, ...fields });
  const ok = async (fields) => { const result = await call(fields); assert.ok('data' in result, result.error); return result.data; };
  const apply = async (id, operations) => ok({ action: 'apply', id, revision: (await ok({ action: 'open', id })).document.revision, operations });
  const found = (view, id) => view.scene.nodes.find((node) => node.id === id);
  const main = await ok({ action: 'create', name: 'Main' });
  const pageId = main.document.pages[0].id;
  const add = (id, fields) => ({ type: 'addNode', id, pageId, parentId: null, kind: 'rectangle', name: id, x: 0, y: 0, width: 40, height: 40, fill: '#111111', ...fields });
  await apply(main.id, [add('a'), add('b', { x: 100 })]);
  assert.equal(await ok({ action: 'branch-info', id: main.id }), null);
  const branch = await ok({ action: 'branch-version', id: main.id, name: 'Idea' });
  assert.equal((await ok({ action: 'branch-info', id: branch.id })).name, 'Main');
  await apply(branch.id, [{ type: 'updateNode', id: 'a', patch: { fill: '#ff0000', x: 10 } }, add('c', { x: 200 })]);
  await apply(main.id, [{ type: 'updateNode', id: 'a', patch: { fill: '#0000ff' } }, { type: 'updateNode', id: 'b', patch: { width: 60 } }]);

  const review = await ok({ action: 'branch-review', id: branch.id, direction: 'merge' });
  assert.deepEqual(review.changes.map((change) => [change.key, change.change, change.conflicts]), [['n:a', 'changed', ['fill']], ['n:c', 'added', []]]);
  assert.equal(review.source.name, 'Main');
  const before = await ok({ action: 'open', id: main.id });
  assert.equal(found(before, 'c'), undefined, 'a review changes nothing');
  const request = { action: 'branch-apply', id: branch.id, direction: 'merge', revision: review.revision, sourceRevision: review.sourceRevision };
  assert.match((await call({ ...request, sourceRevision: 99 })).error, /Review the changes again/);
  const merged = await ok({ ...request, choices: { 'n:a': 'theirs' } });
  assert.equal(merged.id, main.id);
  assert.deepEqual([found(merged, 'a').fill, found(merged, 'a').x, found(merged, 'b').width, found(merged, 'c').x], ['#ff0000', 10, 60, 200]);
  assert.equal((await ok({ action: 'versions', id: main.id }))[0].name, 'Before merging “Idea”');
  assert.deepEqual((await ok({ action: 'branch-review', id: branch.id, direction: 'merge' })).changes, [], 'merged changes are not offered again');
  assert.match((await call({ action: 'branch-apply', id: branch.id, direction: 'merge', revision: review.revision, sourceRevision: merged.document.revision })).error, /nothing to merge/);

  // Later edits on both sides: the design's own go into the branch, the branch's new ones into the design.
  await apply(main.id, [{ type: 'updateNode', id: 'b', patch: { fill: '#00ff00' } }]);
  await apply(branch.id, [{ type: 'updateNode', id: 'c', patch: { height: 70 } }]);
  const update = await ok({ action: 'branch-review', id: branch.id, direction: 'update' });
  assert.deepEqual(update.changes.filter((change) => change.conflicts.length), []);
  const updated = await ok({ action: 'branch-apply', id: branch.id, direction: 'update', revision: update.revision, sourceRevision: update.sourceRevision });
  assert.deepEqual([updated.id, found(updated, 'b').fill, found(updated, 'b').width, found(updated, 'c').height], [branch.id, '#00ff00', 60, 70]);
  const again = await ok({ action: 'branch-review', id: branch.id, direction: 'merge' });
  assert.deepEqual(again.changes.map((change) => [change.key, change.properties, change.conflicts]), [['n:c', ['height'], []]]);
  const undone = await ok({ action: 'undo', id: branch.id, revision: updated.document.revision });
  assert.equal(found(undone, 'b').fill, '#111111');
  assert.deepEqual((await ok({ action: 'branch-review', id: branch.id, direction: 'update' })).changes.map((change) => change.key), ['n:b'], 'an undone update can be made again');
  assert.match((await call({ action: 'branch-review', id: main.id, direction: 'merge' })).error, /not a branch/);
});

test('a library publishes fixed versions; designs take items with what they need, stay pinned, and accept updates one by one', async (t) => {
  const binary = path.join(__dirname, '..', 'crates', 'visual-core', 'target', 'release', process.platform === 'win32' ? 'vibeforge-visual-core.exe' : 'vibeforge-visual-core');
  if (!await fs.stat(binary).catch(() => null)) return t.skip('build the visual engine first');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-design-library-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workbench = makeDesignWorkbench(() => binary, undefined, { getUserData: () => root });
  const location = { kind: 'library' };
  const call = (fields) => workbench.handle({ location, ...fields });
  const ok = async (fields) => { const result = await call(fields); assert.ok('data' in result, result.error); return result.data; };
  const revisionOf = async (id) => (await ok({ action: 'open', id })).document.revision;
  const apply = async (id, operations) => ok({ action: 'apply', id, revision: await revisionOf(id), operations });
  const found = (view, id) => view.scene.nodes.find((node) => node.id === id);

  const system = await ok({ action: 'create', name: 'System' });
  const pageId = system.document.pages[0].id;
  assert.match((await call({ action: 'publish-library', id: system.id, revision: 0 })).error, /Create a component/);
  await apply(system.id, [
    { type: 'setStyle', id: 'brand', style: { name: 'Brand', value: { type: 'paint', fill: '#0000ff' } } },
    { type: 'addNode', id: 'button', pageId, parentId: null, kind: 'frame', name: 'Button', x: 300, y: 300, width: 100, height: 40, fill: '#111111' },
    { type: 'addNode', id: 'label', pageId, parentId: 'button', kind: 'text', name: 'Label', x: 10, y: 10, width: 60, height: 20, text: 'brand', fill: '#ffffff' },
    { type: 'updateNode', id: 'button', patch: { fillStyle: 'brand' } },
    { type: 'createComponent', id: 'button' },
    { type: 'addNode', id: 'badge', pageId, parentId: null, kind: 'frame', name: 'Badge', x: 0, y: 0, width: 20, height: 20, fill: '#ff0000' },
    { type: 'createComponent', id: 'badge' },
  ]);
  const plan = await ok({ action: 'publish-review', id: system.id });
  assert.deepEqual(plan.changes.map((change) => `${change.name} ${change.change}`).sort(), ['Badge added', 'Brand added', 'Button added']);
  const published = await ok({ action: 'publish-library', id: system.id, revision: plan.revision, description: 'First' });
  assert.equal(published.version, 1);
  assert.match((await call({ action: 'publish-library', id: system.id, revision: plan.revision })).error, /Nothing changed/);

  const app = await ok({ action: 'create', name: 'App' });
  const appPage = app.document.pages[0].id;
  const [library] = await ok({ action: 'libraries', id: app.id });
  assert.deepEqual([library.name, library.version, library.own, library.items.length], ['System', 1, false, 3]);
  const button = library.items.find((item) => item.name === 'Button');
  const taken = await ok({ action: 'library-add', id: app.id, libraryId: library.id, keys: [button.key], revision: 0 });
  assert.equal(found(taken, button.id).fill, '#0000ff');
  assert.equal(Object.values(taken.document.styles)[0].name, 'Brand', 'the style the component needs comes along');
  assert.equal(taken.scene.nodes.some((node) => node.name === 'Badge'), false, 'other items stay behind');
  assert.equal(taken.scene.nodes.find((node) => node.name === 'Label').text, 'brand', 'text equal to an ID is not rewritten');
  const placed = await apply(app.id, [{ type: 'addInstance', id: 'use', componentId: button.id, pageId: appPage, parentId: null, x: 5, y: 5 }]);
  const inner = placed.scene.nodes.find((node) => node.parentId === 'use');
  await apply(app.id, [{ type: 'updateNode', id: inner.id, patch: { text: 'Buy' } }]);

  await apply(system.id, [
    { type: 'setStyle', id: 'brand', style: { name: 'Brand', value: { type: 'paint', fill: '#00ff00' } } },
    { type: 'updateNode', id: 'button', patch: { width: 140 } }, { type: 'updateNode', id: 'badge', patch: { width: 30 } },
  ]);
  const second = await ok({ action: 'publish-review', id: system.id });
  assert.deepEqual(second.changes.map((change) => change.change), ['changed', 'changed', 'changed']);
  await ok({ action: 'publish-library', id: system.id, revision: second.revision });
  let now = await ok({ action: 'open', id: app.id });
  assert.deepEqual([found(now, 'use').width, found(now, 'use').fill], [100, '#0000ff'], 'a design keeps its version until it accepts an update');
  assert.equal((await ok({ action: 'libraries', id: app.id }))[0].updates, 2, 'only items in use count');
  const review = await ok({ action: 'library-review', id: app.id, libraryId: library.id });
  assert.deepEqual(review.changes.map((change) => `${change.name} ${change.change}`).sort(), ['Brand changed', 'Button changed']);
  assert.equal(review.after.find((node) => node.id === button.id).width, 140);
  const accept = { action: 'library-update', id: app.id, libraryId: library.id, version: review.version, revision: review.revision };
  assert.match((await call({ ...accept, version: 1, keys: [button.key] })).error, /newer version/);
  const updated = await ok({ ...accept, keys: [button.key] });
  assert.deepEqual([found(updated, 'use').width, found(updated, 'use').x, found(updated, inner.id).text], [140, 5, 'Buy'], 'instances follow and keep their overrides');
  assert.equal(found(updated, 'use').fill, '#0000ff', 'the style was not accepted');
  assert.deepEqual((await ok({ action: 'library-review', id: app.id, libraryId: library.id })).changes.map((change) => change.name), ['Brand']);
  const undone = await ok({ action: 'undo', id: app.id, revision: updated.document.revision });
  assert.equal(found(undone, 'use').width, 100);
  assert.equal((await ok({ action: 'libraries', id: app.id }))[0].updates, 2);

  // Taking the library back hides it from designs that use nothing of it, and stops items and updates for the others.
  const other = await ok({ action: 'create', name: 'Other' });
  assert.equal((await ok({ action: 'unpublish-library', id: system.id })).version, 2);
  assert.match((await call({ action: 'unpublish-library', id: system.id })).error, /not published/);
  assert.deepEqual(await ok({ action: 'libraries', id: other.id }), []);
  assert.equal((await ok({ action: 'libraries', id: system.id })).some((row) => row.own), false);
  const [taken2] = await ok({ action: 'libraries', id: app.id });
  assert.deepEqual([taken2.missing, taken2.unpublished, taken2.updates, taken2.name], [true, true, 0, 'System']);
  assert.match((await call({ ...accept, keys: [button.key], revision: undone.document.revision })).error, /was unpublished/);
  const back = await ok({ action: 'publish-review', id: system.id });
  assert.deepEqual([back.version, back.changes.length], [2, 3], 'the same content can be published again');
  assert.equal((await ok({ action: 'publish-library', id: system.id, revision: back.revision })).version, 3);
  assert.deepEqual((await ok({ action: 'libraries', id: app.id })).map((row) => [row.missing, row.version, row.updates]), [[undefined, 3, 2]]);

  // A component the design already has moves into a set when the set is taken; its instances stay.
  await apply(system.id, [{ type: 'combineAsVariants', id: 'buttons', ids: ['button', 'badge'], name: 'Buttons' }]);
  const third = await ok({ action: 'publish-review', id: system.id });
  await ok({ action: 'publish-library', id: system.id, revision: third.revision });
  const set = (await ok({ action: 'libraries', id: app.id }))[0].items.find((item) => item.kind === 'componentSet');
  const withSet = await ok({ action: 'library-add', id: app.id, libraryId: library.id, keys: [set.key], revision: undone.document.revision });
  assert.equal(found(withSet, button.id).parentId, set.id);
  assert.equal(found(withSet, 'use').componentId, button.id);
  assert.equal(withSet.scene.nodes.filter((node) => node.id === button.id).length, 1);
  const without = await ok({ action: 'undo', id: app.id, revision: withSet.document.revision });

  // Published versions are read-only files, and a design outlives its library.
  const folder = path.join(root, 'design-libraries', library.id);
  assert.equal(JSON.parse(await fs.readFile(path.join(folder, 'v1.json'), 'utf8')).version, 1);
  await fs.rm(folder, { recursive: true, force: true });
  assert.equal((await ok({ action: 'libraries', id: app.id }))[0].missing, true);
  assert.match((await call({ ...accept, keys: [button.key], revision: without.document.revision })).error, /keep working/);
  now = await apply(app.id, [{ type: 'updateNode', id: 'use', patch: { x: 50 } }]);
  assert.deepEqual([found(now, 'use').x, found(now, 'use').width], [50, 100]);
});

test('a draft is renamed, deleted, restored and moved with its companions; the last page is kept', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-design-manage-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const projectPath = path.join(root, 'project');
  await fs.mkdir(projectPath);
  const open = () => makeDesignWorkbench(() => '/engine', fakeEngine(), { getUserData: () => path.join(root, 'user') });
  const workbench = open();
  const ok = async (fields, using = workbench) => { const result = await using.handle(fields); assert.ok('data' in result, result.error); return result.data; };
  const library = { kind: 'library' };
  const project = { kind: 'project', path: projectPath };
  const { id } = await ok({ action: 'create', location: library, name: 'Draft' });
  await ok({ action: 'rename-document', location: library, id, name: 'Renamed' });
  assert.deepEqual(await ok({ action: 'list', location: library }), [{ id, name: 'Renamed' }]);
  await ok({ action: 'open', location: library, id });
  await ok({ action: 'remember-page', location: library, id, pageId: 'p' });
  assert.equal((await ok({ action: 'open', location: library, id }, open())).lastPage, 'p', 'a new app session opens the same page');

  await ok({ action: 'comment-add', location: library, id, text: 'Keep me', pageId: 'p' }).catch(() => {});
  await ok({ action: 'delete-document', location: library, id });
  assert.deepEqual(await ok({ action: 'list', location: library }), []);
  assert.deepEqual(await ok({ action: 'recent' }), []);
  assert.deepEqual(await ok({ action: 'deleted', location: library }), [{ id, name: 'Renamed' }]);
  await ok({ action: 'restore-document', location: library, id });
  const moved = await ok({ action: 'move-document', location: library, id, target: project });
  assert.deepEqual(moved.location, project);
  assert.deepEqual(await ok({ action: 'list', location: library }), []);
  assert.equal((await ok({ action: 'open', location: project, id })).document.name, 'Renamed');

  await ok({ action: 'delete-document', location: project, id });
  await ok({ action: 'erase-document', location: project, id });
  assert.deepEqual(await ok({ action: 'deleted', location: project }), []);
  assert.match((await workbench.handle({ action: 'delete-document', location: { kind: 'file', path: '/tmp/x.vfdesign.json' }, id: 'x.vfdesign.json' })).error, /Finder/);
  assert.match((await workbench.handle({ action: 'erase-document', location: library, id: '../../x' })).error, /Select a saved design/);
});

test('many requests at once all get an answer, four at a time', async (t) => {
  const projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-design-queue-'));
  t.after(() => fs.rm(projectPath, { recursive: true, force: true }));
  const engine = fakeEngine();
  let running = 0;
  let most = 0;
  const workbench = makeDesignWorkbench(() => '/engine', async (...args) => {
    most = Math.max(most, ++running);
    await new Promise((resolve) => setTimeout(resolve, 5));
    try { return await engine(...args); } finally { running--; }
  });
  const { data: created } = await workbench.handle({ projectPath, action: 'create', name: 'Busy' });
  const answers = await Promise.all(Array.from({ length: 30 }, (_, index) => workbench.handle(
    index % 7 === 3 ? { projectPath, action: 'open', id: 'missing' } : { projectPath, action: 'open', id: created.id })));
  answers.forEach((answer, index) => (index % 7 === 3 ? assert.ok(answer.error && !/busy/.test(answer.error)) : assert.equal(answer.data.document.name, 'Busy')));
  assert.equal(most, 4);
  assert.ok((await workbench.handle({ projectPath, action: 'open', id: created.id })).data, 'failed requests give their place back');
});

test('an edit is answered with the layers it changed, for the view the editor holds', async (t) => {
  const binary = path.join(__dirname, '..', 'crates', 'visual-core', 'target', 'release', process.platform === 'win32' ? 'vibeforge-visual-core.exe' : 'vibeforge-visual-core');
  if (!await fs.stat(binary).catch(() => null)) return t.skip('build the visual engine first');
  const { withChanges } = await import('../src/lib/design-changes.ts');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-design-changes-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workbench = makeDesignWorkbench(() => binary, undefined, { getUserData: () => root });
  const location = { kind: 'library' };
  const ok = async (fields) => { const result = await workbench.handle({ location, ...fields }); assert.ok('data' in result, result.error); return result.data; };
  let view = await ok({ action: 'create', name: 'Changes' });
  const pageId = view.document.pages[0].id;
  const add = (id, parentId = null) => ({ type: 'addNode', id, pageId, parentId, kind: parentId ? 'rectangle' : 'frame', name: id, x: 0, y: 0, width: 100, height: 100, fill: '#111111' });
  view = await ok({ action: 'apply', id: view.id, revision: view.document.revision, operations: [...'abcdefgh'].map((id) => add(id)) });
  assert.ok(view.scene, 'an editor that names no view gets everything');
  const step = async (fields, changed) => {
    const answer = await ok({ id: view.id, revision: view.document.revision, known: view.stamp, ...fields });
    assert.ok(answer.changes, 'only the changes');
    assert.equal(answer.scene, undefined);
    assert.deepEqual(answer.changes.nodes.map((node) => node.id), changed);
    const { changes, ...rest } = answer;
    view = { ...rest, scene: { nodes: withChanges(view.scene.nodes, changes) } };
    const { stamp } = view;
    const whole = await ok({ action: 'open', id: view.id });
    assert.deepEqual(view.scene.nodes, whole.scene.nodes, 'the same scene as reading it all');
    assert.deepEqual(view.document, whole.document);
    assert.notEqual(stamp, whole.stamp);
    view = { ...view, stamp: whole.stamp };
  };
  await step({ action: 'apply', operations: [{ type: 'updateNode', id: 'c', patch: { x: 40 } }] }, ['c']);
  await step({ action: 'apply', operations: [add('inner', 'b')] }, ['inner']);
  await step({ action: 'apply', operations: [{ type: 'removeNode', id: 'b' }] }, []);
  await step({ action: 'undo' }, ['b', 'inner']);
  await step({ action: 'redo' }, []);
  const stale = await ok({ action: 'apply', id: view.id, revision: view.document.revision, known: 'another view', operations: [{ type: 'updateNode', id: 'c', patch: { x: 1 } }] });
  assert.equal(stale.scene.nodes.length, 7, 'another view gets everything');
});
