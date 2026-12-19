import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { applyStash, blame, checkRef, commit, conflictedFiles, createBranch, dropStash, fileAtCommit, fileHistory, GitError, listBranches, listStashes, PushedCommitError, readConflict, repoRelative, resolveConflict, statusEntries, switchBranch } from './git-ops.ts';
import { parseConflicts, resolveConflicts } from './git-conflicts.ts';

// Every repository here is a disposable fixture under the system temp folder.
const identity = { GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid', GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid' };

async function repo() {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-git-ops-')));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, ...identity } });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  // Keep fixture bytes stable on Windows even when the developer's global Git
  // config enables autocrlf; the assertions exercise VibeForge's Git behavior,
  // not line-ending conversion policy.
  git('config', 'core.autocrlf', 'false');
  git('config', 'core.eol', 'lf');
  const write = (file: string, text: string) => fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true }).then(() => fs.writeFile(path.join(dir, file), text));
  return { dir, git, write, done: () => fs.rm(dir, { recursive: true, force: true }) };
}

test('amending asks first only when a remote already has the last commit', async () => {
  const r = await repo();
  const remote = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-git-remote-'));
  try {
    await r.write('a.txt', 'one\n');
    r.git('add', '.'); r.git('commit', '-qm', 'first');
    r.git('init', '-q', '--bare', remote);
    r.git('remote', 'add', 'origin', remote);
    await commit(r.dir, 'first, local', { amend: true });
    r.git('push', '-q', '-u', 'origin', 'main');
    r.git('remote', 'set-head', 'origin', 'main');
    const pushed = r.git('rev-parse', 'HEAD');
    await assert.rejects(commit(r.dir, 'rewritten', { amend: true }), (error: unknown) => error instanceof PushedCommitError && error.remote === 'origin/main' && error.status === 409);
    assert.equal(r.git('rev-parse', 'HEAD'), pushed, 'nothing changed');
    await commit(r.dir, 'rewritten', { amend: true, rewritePushed: true });
    assert.equal(r.git('log', '-1', '--format=%s').trim(), 'rewritten');
    // The new commit is only here, so amending it again needs no question.
    await commit(r.dir, 'rewritten again', { amend: true });
  } finally { await r.done(); await fs.rm(remote, { recursive: true, force: true }); }
});

test('branches: create from a ref, switch, list, refuse invalid names and report a dirty-tree checkout verbatim', async () => {
  const r = await repo();
  try {
    await r.write('a.txt', 'one\n');
    r.git('add', '.'); r.git('commit', '-qm', 'first');
    const first = r.git('rev-parse', 'HEAD').trim();
    await r.write('a.txt', 'two\n');
    r.git('commit', '-qam', 'second');

    await createBranch(r.dir, 'feature/old', first);
    assert.equal(r.git('branch', '--show-current').trim(), 'feature/old');
    assert.equal(await fs.readFile(path.join(r.dir, 'a.txt'), 'utf8'), 'one\n', 'created from the first commit');
    let list = await listBranches(r.dir);
    assert.equal(list.current, 'feature/old');
    assert.deepEqual(list.branches.filter((b) => b.current).map((b) => b.name), ['feature/old']);
    assert.deepEqual(list.branches.map((b) => b.name).sort(), ['feature/old', 'main']);

    await switchBranch(r.dir, 'main');
    list = await listBranches(r.dir);
    assert.equal(list.current, 'main');

    await assert.rejects(createBranch(r.dir, 'bad name'), /not a valid branch name/);
    await assert.rejects(createBranch(r.dir, 'x..y'), /not a valid branch name/);
    await assert.rejects(createBranch(r.dir, '-x'), /Enter a branch name/);
    await assert.rejects(createBranch(r.dir, 'main'), /already exists/);
    await assert.rejects(switchBranch(r.dir, 'nope'), /no branch named nope/);
    assert.throws(() => checkRef('--upload-pack=x'), GitError);

    // A change that the other branch would overwrite: Git's own message comes back.
    await r.write('a.txt', 'local edit\n');
    await assert.rejects(switchBranch(r.dir, 'feature/old'), (error: Error) => /would be overwritten by checkout/.test(error.message));
  } finally { await r.done(); }
});

test('commit: staged changes only when something is staged, otherwise everything (smart commit)', async () => {
  const r = await repo();
  try {
    await r.write('a.txt', 'a\n'); await r.write('b.txt', 'b\n');
    r.git('add', '.'); r.git('commit', '-qm', 'base');
    await r.write('a.txt', 'a2\n'); await r.write('b.txt', 'b2\n');
    r.git('add', 'a.txt');
    const staged = await commit(r.dir, 'only a');
    assert.equal(staged.smart, false);
    assert.equal(r.git('show', '--name-only', '--format=', 'HEAD').trim(), 'a.txt');
    assert.match(r.git('status', '--porcelain'), / M b\.txt/, 'b stays uncommitted');

    await r.write('c.txt', 'new\n');
    const smart = await commit(r.dir, 'everything else');
    assert.equal(smart.smart, true);
    assert.deepEqual(r.git('show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort(), ['b.txt', 'c.txt']);
    assert.equal(r.git('status', '--porcelain').trim(), '');
    await assert.rejects(commit(r.dir, 'empty'), /no changes to commit/);
    await assert.rejects(commit(r.dir, '  '), /message is required/);
    assert.equal(r.git('log', '-1', '--format=%s').trim(), 'everything else');
  } finally { await r.done(); }
});

test('merge conflict: listed, parsed, resolved with both, then staged (no longer UU)', async () => {
  const r = await repo();
  try {
    await r.write('app.ts', 'const a = 1;\nconst greeting = "hello";\nconst z = 26;\n');
    r.git('add', '.'); r.git('commit', '-qm', 'base');
    r.git('checkout', '-qb', 'feature');
    await r.write('app.ts', 'const a = 1;\nconst greeting = "hola";\nconst z = 26;\n');
    r.git('commit', '-qam', 'spanish');
    r.git('checkout', '-q', 'main');
    await r.write('app.ts', 'const a = 1;\nconst greeting = "bonjour";\nconst z = 26;\n');
    r.git('commit', '-qam', 'french');
    assert.throws(() => r.git('merge', 'feature'), 'the merge stops on the conflict');

    const conflicts = await conflictedFiles(r.dir);
    assert.deepEqual(conflicts.map((c) => [c.status, c.file]), [['UU', 'app.ts']]);
    const loaded = await readConflict(r.dir, 'app.ts');
    assert.equal(loaded.status, 'UU');
    const parsed = parseConflicts(loaded.content!);
    assert.equal(parsed.malformed, null);
    assert.equal(parsed.hunks.length, 1);
    assert.equal(parsed.hunks[0].ours, 'const greeting = "bonjour";\n');
    assert.equal(parsed.hunks[0].theirs, 'const greeting = "hola";\n');
    assert.equal(parsed.hunks[0].theirsLabel, 'feature');

    await assert.rejects(resolveConflict(r.dir, 'app.ts', loaded.content), /conflict markers remain/);
    await assert.rejects(resolveConflict(r.dir, '../outside.ts', 'x'), /outside the project/);
    const resolved = resolveConflicts(parsed, ['both']);
    await resolveConflict(r.dir, 'app.ts', resolved);
    assert.equal(await fs.readFile(path.join(r.dir, 'app.ts'), 'utf8'), 'const a = 1;\nconst greeting = "bonjour";\nconst greeting = "hola";\nconst z = 26;\n');
    assert.deepEqual(await conflictedFiles(r.dir), []);
    assert.equal((await statusEntries(r.dir)).find((e) => e.file === 'app.ts')?.status, 'M ');
    await assert.rejects(resolveConflict(r.dir, 'app.ts', 'again'), /no unresolved merge conflict/);
    await commit(r.dir, 'Merge feature');
    assert.equal(r.git('log', '-1', '--format=%P').trim().split(' ').length, 2, 'a merge commit');
  } finally { await r.done(); }
});

test('blame attributes each line to the commit that wrote it, and unsaved lines to nobody', async () => {
  const r = await repo();
  try {
    await r.write('notes.md', 'line one\nline two\n');
    r.git('add', '.');
    execFileSync('git', ['commit', '-qm', 'first notes'], { cwd: r.dir, env: { ...process.env, ...identity, GIT_AUTHOR_NAME: 'Ada', GIT_AUTHOR_DATE: '2020-01-02T03:04:05Z' } });
    await r.write('notes.md', 'line one\nline two changed\nline three\n');
    execFileSync('git', ['commit', '-qam', 'second notes'], { cwd: r.dir, env: { ...process.env, ...identity, GIT_AUTHOR_NAME: 'Grace' } });
    const lines = await blame(r.dir, 'notes.md');
    assert.deepEqual(lines.map((l) => [l.line, l.author, l.summary]), [[1, 'Ada', 'first notes'], [2, 'Grace', 'second notes'], [3, 'Grace', 'second notes']]);
    assert.equal(lines[0].authorTime, Date.parse('2020-01-02T03:04:05Z') / 1000);
    assert.equal(lines[0].hash, r.git('rev-list', '--max-parents=0', 'HEAD').trim());

    const unsaved = await blame(r.dir, 'notes.md', 'line one\ninserted\nline two changed\nline three\n');
    assert.deepEqual(unsaved.map((l) => [l.uncommitted, l.summary]), [[false, 'first notes'], [true, 'Not committed yet'], [false, 'second notes'], [false, 'second notes']]);
    await r.write('new.txt', 'x\n');
    await assert.rejects(blame(r.dir, 'new.txt'), /not committed yet/);
  } finally { await r.done(); }
});

test('file history follows a rename and gives before/after contents per commit', async () => {
  const r = await repo();
  try {
    await r.write('src/old-name.ts', 'export const value = 1;\n');
    r.git('add', '.'); r.git('commit', '-qm', 'add value');
    await r.write('src/old-name.ts', 'export const value = 2;\n');
    r.git('commit', '-qam', 'bump value');
    r.git('mv', 'src/old-name.ts', 'src/new-name.ts');
    r.git('commit', '-qm', 'rename file');
    await r.write('src/new-name.ts', 'export const value = 3;\n');
    r.git('commit', '-qam', 'bump again');
    await r.write('other.ts', 'x\n'); r.git('add', '.'); r.git('commit', '-qm', 'unrelated');

    const history = await fileHistory(r.dir, path.join(r.dir, 'src/new-name.ts'));
    assert.deepEqual(history.map((h) => h.subject), ['bump again', 'rename file', 'bump value', 'add value']);
    assert.equal(history[1].change, 'R');
    assert.equal(history[1].previousPath, 'src/old-name.ts');
    assert.equal(history[3].path, 'src/old-name.ts');

    const added = await fileAtCommit(r.dir, 'src/new-name.ts', history[3].shortHash);
    assert.equal(added.before, null);
    assert.equal(added.after, 'export const value = 1;\n');
    const bumped = await fileAtCommit(r.dir, 'src/new-name.ts', history[2].hash);
    assert.deepEqual([bumped.before, bumped.after], ['export const value = 1;\n', 'export const value = 2;\n']);
    const renamed = await fileAtCommit(r.dir, 'src/new-name.ts', history[1].hash);
    assert.equal(renamed.before, renamed.after, 'a pure rename keeps the content');
    await assert.rejects(fileAtCommit(r.dir, 'src/new-name.ts', '--all'), GitError);
    assert.equal(repoRelative(r.dir, path.join(r.dir, 'src', 'x.ts')), 'src/x.ts');
  } finally { await r.done(); }
});

test('a project in a sub-folder of the repository: status, HEAD content, blame, history and conflicts map to its files', async () => {
  const { withinPrefix } = await import('./git-parse.ts');
  const { openRepository, repositoryFile } = await import('./git-ops.ts');
  const r = await repo();
  try {
    await r.write('apps/web/src/a.ts', 'export const a = 1;\n');
    await r.write('apps/web/b.ts', 'export const b = 1;\n');
    await r.write('other/c.ts', 'export const c = 1;\n');
    r.git('add', '.'); r.git('commit', '-qm', 'first');
    await r.write('apps/web/src/a.ts', 'export const a = 2;\n');
    await r.write('apps/web/new.ts', 'new\n');
    await r.write('other/c.ts', 'export const c = 2;\n');
    r.git('mv', 'apps/web/b.ts', 'apps/web/b2.ts');
    r.git('mv', 'other/c.ts', 'apps/web/c.ts');
    const project = path.join(r.dir, 'apps', 'web');
    const inProject = (...args: string[]) => execFileSync('git', args, { cwd: project, encoding: 'utf8' });

    // What the status route does: limit to the project and strip the prefix.
    const prefix = inProject('rev-parse', '--show-prefix').trim();
    assert.equal(prefix, 'apps/web/');
    const { parsePorcelain } = await import('./git-parse.ts');
    const changes = withinPrefix(parsePorcelain(inProject('status', '--porcelain', '-z', '--untracked-files=all', '--', '.')), prefix);
    const byFile = Object.fromEntries(changes.map((change) => [change.file, change]));
    assert.deepEqual(Object.keys(byFile).sort(), ['b2.ts', 'c.ts', 'new.ts', 'src/a.ts']);
    assert.equal(byFile['b2.ts'].originalFile, 'b.ts', 'a rename inside the project keeps its original path');
    assert.equal(byFile['c.ts'].originalFile, undefined, 'a rename from outside the project has no original inside it');
    assert.ok(!changes.some((change) => change.file.includes('other/')), 'changes outside the project are not listed');

    // What the diff route does: HEAD content by a project-relative path.
    assert.equal(inProject('show', 'HEAD:./src/a.ts'), 'export const a = 1;\n');

    const repository = await openRepository(project);
    assert.equal(repository.repo, r.dir);
    const file = await repositoryFile(repository, 'src/a.ts');
    assert.equal(file, 'apps/web/src/a.ts');
    r.git('commit', '-qam', 'second');
    assert.equal((await fileHistory(repository.repo, file)).length, 2);
    assert.equal((await blame(repository.repo, file))[0].summary, 'second');

    // A conflict in the sub-folder is read and resolved through the project-relative name.
    r.git('checkout', '-qb', 'side', 'HEAD~1');
    await r.write('apps/web/src/a.ts', 'export const a = 3;\n');
    r.git('commit', '-qam', 'side');
    r.git('checkout', '-q', 'main');
    assert.throws(() => r.git('merge', '-q', 'side'));
    const conflict = await readConflict(repository.repo, await repositoryFile(repository, 'src/a.ts'));
    assert.equal(conflict.file, 'apps/web/src/a.ts');
    assert.match(conflict.content ?? '', /<<<<<<<[\s\S]*a = 2[\s\S]*a = 3/);
    const resolved = await resolveConflict(repository.repo, await repositoryFile(repository, 'src/a.ts'), 'export const a = 4;\n');
    assert.equal(resolved.deleted, false);
    assert.equal(await fs.readFile(path.join(project, 'src', 'a.ts'), 'utf8'), 'export const a = 4;\n');
    assert.equal((await conflictedFiles(repository.repo)).length, 0);
  } finally {
    await r.done();
  }
});

test('stashes: list with their files, apply over kept staged work, conflicts and refusals keep the stash, delete one', async () => {
  const r = await repo();
  const read = (file: string) => fs.readFile(path.join(r.dir, file), 'utf8');
  try {
    assert.deepEqual(await listStashes(r.dir), []);
    for (const name of ['a.txt', 'b.txt']) await r.write(name, 'one\n');
    r.git('add', '.'); r.git('commit', '-qm', 'first');
    // As Discard all does: staged work stays, the rest goes to the stash.
    await r.write('a.txt', 'staged\n'); r.git('add', 'a.txt');
    await r.write('b.txt', 'mine\n'); await r.write('new file.txt', 'new\n');
    r.git('stash', 'push', '--keep-index', '--include-untracked', '-m', 'discarded', '--', '.');
    assert.deepEqual([await read('a.txt'), await read('b.txt')], ['staged\n', 'one\n']);
    const [stash] = await listStashes(r.dir);
    assert.match(stash.message, /discarded/);
    assert.deepEqual(stash.files.sort(), ['a.txt', 'b.txt', 'new file.txt']);

    // A later edit of the same file: Git refuses, nothing changes.
    await r.write('b.txt', 'later\n');
    await assert.rejects(applyStash(r.dir, stash.hash), /would be overwritten/);
    assert.equal(await read('b.txt'), 'later\n');
    await assert.rejects(read('new file.txt'), /ENOENT/, 'nothing of a refused stash is left behind');
    await r.write('b.txt', 'one\n');
    assert.deepEqual(await applyStash(r.dir, stash.hash), { conflicts: [] });
    assert.deepEqual([await read('a.txt'), await read('b.txt'), await read('new file.txt')], ['staged\n', 'mine\n', 'new\n']);
    assert.equal(r.git('diff', '--cached', '--name-only').trim(), 'a.txt', 'staged work stays staged');
    assert.equal((await listStashes(r.dir)).length, 1, 'the stash is kept');

    // Both sides changed the line: conflicts to resolve, and no second apply on top of them.
    await fs.rm(path.join(r.dir, 'new file.txt'));
    await r.write('b.txt', 'committed\n'); r.git('commit', '-qam', 'second');
    assert.deepEqual(await applyStash(r.dir, stash.hash), { conflicts: ['b.txt'] });
    assert.match(await read('b.txt'), /<<<<<<<[\s\S]*committed[\s\S]*mine/);
    await assert.rejects(applyStash(r.dir, stash.hash), /Resolve the merge conflicts/);
    r.git('checkout', '-q', '-f', 'HEAD'); await fs.rm(path.join(r.dir, 'new file.txt'), { force: true });

    // Deleting names the commit, so a newer stash is not taken by mistake.
    await r.write('b.txt', 'other\n'); r.git('stash', 'push', '-m', 'newer');
    await dropStash(r.dir, stash.hash);
    assert.deepEqual((await listStashes(r.dir)).map((item) => item.message), ['On main: newer']);
    for (const bad of [stash.hash, 'stash@{0}', '--index', undefined]) await assert.rejects(dropStash(r.dir, bad), /no longer exists/);
  } finally { await r.done(); }
});
