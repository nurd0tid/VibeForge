// XWB-0001: project <-> Compose stack links stored with the project (pure filesystem, temp folders only).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { listLinks, linkStack, unlinkStack, migrate, relativeName } = require('./docker-project-link.cjs');

function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-project-link-'));
  fs.mkdirSync(path.join(root, 'infra'));
  fs.writeFileSync(path.join(root, 'infra', 'compose.yaml'), 'services: {}\n');
  return root;
}

test('links by exact target, survives reopening and moving the folder, unlinks, and never infers by name', (t) => {
  const root = project();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(listLinks(root).stacks, []);
  const compose = path.join(root, 'infra', 'compose.yaml');
  const local = linkStack(root, { file: compose, composeProject: 'shop', context: 'orbstack', projectId: '42' });
  const remote = linkStack(root, { file: compose, composeProject: 'shop', context: 'vps:0f8fad5b-d9cb-469f-a165-70867728950e' });
  assert.notEqual(local.id, remote.id, 'the same file on two engines is two links');
  const again = linkStack(root, { file: compose, composeProject: 'shop', context: 'orbstack' });
  assert.equal(again.id, local.id, 'relinking the same target keeps its id');
  assert.equal(again.projectId, '42');
  const stored = JSON.parse(fs.readFileSync(path.join(root, relativeName), 'utf8'));
  assert.equal(stored.version, 1);
  assert.equal(stored.stacks[0].file, 'infra/compose.yaml', 'paths are relative so the link moves with the project');
  const moved = `${root}-moved`;
  fs.renameSync(root, moved);
  t.after(() => fs.rmSync(moved, { recursive: true, force: true }));
  const reopened = listLinks(moved);
  assert.equal(reopened.stacks.length, 2);
  assert.ok(reopened.stacks.every((entry) => entry.fileExists && entry.absoluteFile.startsWith(moved)));
  unlinkStack(moved, remote.id);
  assert.deepEqual(listLinks(moved).stacks.map((entry) => entry.context), ['orbstack']);
  assert.throws(() => unlinkStack(moved, remote.id), /no longer/);
});

test('refuses files outside the project, bad contexts and names; reports a broken or newer file without overwriting it', (t) => {
  const root = project();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const outside = path.join(os.tmpdir(), 'compose.yaml');
  assert.throws(() => linkStack(root, { file: outside, composeProject: 'x', context: 'orbstack' }), /inside the project/);
  assert.throws(() => linkStack(root, { file: path.join(root, 'infra', 'compose.yaml'), composeProject: 'x', context: 'bad context' }), /valid Docker context/);
  assert.throws(() => linkStack(root, { file: path.join(root, 'infra', 'compose.yaml'), composeProject: 'Bad Name', context: 'orbstack' }), /valid name/);
  assert.throws(() => listLinks('relative/path'), /project folder/);
  fs.mkdirSync(path.join(root, '.vibeforge'));
  fs.writeFileSync(path.join(root, relativeName), '{broken');
  assert.throws(() => listLinks(root), /cannot be read/);
  assert.throws(() => linkStack(root, { file: path.join(root, 'infra', 'compose.yaml'), composeProject: 'x', context: 'orbstack' }), /cannot be read/);
  assert.equal(fs.readFileSync(path.join(root, relativeName), 'utf8'), '{broken', 'the broken file is left for the user');
  fs.writeFileSync(path.join(root, relativeName), JSON.stringify({ version: 9, stacks: [] }));
  assert.throws(() => listLinks(root), /newer VibeForge/);
});

test('migrates a version-less list and drops unsafe entries', () => {
  const migrated = migrate([{ file: 'compose.yaml', project: 'shop', context: 'colima' }, { file: '../escape.yaml', project: 'x', context: 'colima' }, { file: 'a.yaml', project: 'ok', context: 'not valid' }]);
  assert.equal(migrated.version, 1);
  assert.equal(migrated.stacks.length, 1);
  assert.equal(migrated.stacks[0].composeProject, 'shop');
  assert.match(migrated.stacks[0].id, /^[0-9a-f-]{36}$/);
});
