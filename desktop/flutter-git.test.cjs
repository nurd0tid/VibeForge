const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { gitExport } = require('./flutter-git.cjs');

/** A disposable repository with an identity of its own; signing, hooks and global settings play no part. */
async function setup(t, sub = '') {
  const repo = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-git-')));
  t.after(() => fs.rm(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
  git('init', '-q', '-b', 'work');
  for (const [key, value] of [['user.name', 'Fixture'], ['user.email', 'fixture@example.invalid'], ['commit.gpgsign', 'false'], ['core.hooksPath', '/dev/null'], ['core.autocrlf', 'false']]) git('config', key, value);
  const root = path.join(repo, sub);
  const write = async (file, text) => { await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true }); await fs.writeFile(path.join(root, file), text); };
  const read = (file) => fs.readFile(path.join(root, file), 'utf8');
  return { repo, root, git, write, read };
}

for (const sub of ['', 'apps/shop']) test(`an export commits only the chosen files${sub ? ' of a project inside a repository' : ''} and can be reverted`, async (t) => {
  const { root, git, write, read } = await setup(t, sub);
  await write('lib/manual.dart', 'int one() => 1;\n');
  await write('lib/vibeforge/app.dart', 'old\n');
  git('add', '-A'); git('commit', '-qm', 'start');
  git('remote', 'add', 'origin', path.join(os.tmpdir(), 'does-not-exist.git'));
  await write('lib/vibeforge/app.dart', 'new\n');
  await write('lib/vibeforge/pages/home page.dart', 'class Home {}\n');
  await write('lib/manual.dart', 'int one() => 2;\n');
  await write('notes.txt', 'mine\n');
  git('add', '--', path.join(sub, 'notes.txt'));
  const review = await gitExport.review(root);
  assert.equal(review.branch, 'work');
  assert.deepEqual(review.files.map((file) => [file.path, file.generated, file.before, file.after]).toSorted(), [
    ['lib/manual.dart', false, 'int one() => 1;\n', 'int one() => 2;\n'], ['lib/vibeforge/app.dart', true, 'old\n', 'new\n'], ['lib/vibeforge/pages/home page.dart', true, null, 'class Home {}\n'], ['notes.txt', false, null, 'mine\n'],
  ]);
  const chosen = review.files.filter((file) => file.generated).map((file) => file.path);
  const done = await gitExport.commit(root, { files: chosen, message: 'Add the home page' });
  assert.deepEqual([done.last.subject, done.last.newest], ['Add the home page', true]);
  assert.deepEqual(git('show', '--name-only', '--format=', 'HEAD').trim().split('\n').toSorted(), chosen.map((file) => path.posix.join(sub, file)).toSorted());
  // The manual edit is still an open change and the staged file is still staged.
  assert.deepEqual(git('status', '--porcelain').trimEnd().split('\n').map((line) => line.slice(0, 2)).toSorted(), [' M', 'A ']);
  await assert.rejects(gitExport.commit(root, { files: ['lib/other.dart'], message: 'x' }), /changed in the meantime/);
  await assert.rejects(gitExport.commit(root, { files: ['notes.txt'], message: ' ' }), /commit message/);
  git('reset', '-q', '--', path.join(sub, 'notes.txt'));
  const back = await gitExport.revert(root, { hash: done.last.hash });
  assert.deepEqual([await read('lib/vibeforge/app.dart'), await read('lib/manual.dart'), await read('notes.txt')], ['old\n', 'int one() => 2;\n', 'mine\n']);
  assert.equal(await read('lib/vibeforge/pages/home page.dart').catch(() => null), null);
  assert.equal(git('log', '--format=%s').trim().split('\n').length, 3);
  // The reverted source is still in the history.
  assert.equal(git('show', `${done.last.hash}:${path.posix.join(sub, 'lib/vibeforge/app.dart')}`), 'new\n');
  assert.equal(back.last.newest, false);
});

test('a revert that hits later work changes nothing', async (t) => {
  const { root, git, write, read } = await setup(t);
  await write('lib/vibeforge/app.dart', 'one\n');
  const first = await gitExport.commit(root, { files: ['lib/vibeforge/app.dart'], message: 'First' });
  await write('lib/vibeforge/app.dart', 'mine\n');
  await assert.rejects(gitExport.revert(root, { hash: first.last.hash }), /nothing changed/);
  assert.deepEqual([await read('lib/vibeforge/app.dart'), git('rev-parse', 'HEAD').trim()], ['mine\n', first.last.hash]);
  await assert.rejects(gitExport.revert(root, { hash: 'HEAD~1' }), /no longer the last/);
});

test('a folder without a repository says so', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-nogit-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  assert.deepEqual(await gitExport.review(root), { repository: false });
});
