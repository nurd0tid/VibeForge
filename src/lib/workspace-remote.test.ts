// Remote development (Code Workspace): path rules, plus open/list/read/save against the disposable local sshd
// (scripts/ssh-fixture.mjs) when OpenSSH server is installed. Nothing under ~/.ssh is used.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRemoteEntry, deleteRemoteEntry, describeRemoteDelete, insideRemoteRoot, listRemoteFolder, moveRemoteEntry, openRemoteProject, parseRemoteUri, readRemoteText, remoteUri, renameRemoteEntry, searchRemoteText, textHash, writeRemoteText } from './workspace-remote.ts';
import type { VpsProfile } from './remote/profiles';
// @ts-expect-error The fixture is a plain ES module script without type declarations.
import { sshdBinary, startSshFixture } from '../../scripts/ssh-fixture.mjs';

test('remote paths stay inside the remote project root; URIs round-trip', () => {
  assert.equal(insideRemoteRoot('/srv/app', 'src/main.ts'), '/srv/app/src/main.ts');
  assert.equal(insideRemoteRoot('/srv/app/', '/srv/app/a/../b.txt'), '/srv/app/b.txt');
  assert.equal(insideRemoteRoot('/srv/app', '/srv/app'), '/srv/app');
  for (const escape of ['../x', '/srv/application/x', '/etc/passwd', 'a/../../x']) assert.throws(() => insideRemoteRoot('/srv/app', escape), /outside the remote project/);
  assert.throws(() => insideRemoteRoot('relative/root', 'x'), /absolute folder/);
  const uri = remoteUri('00000000-0000-4000-8000-000000000009', '/srv/app/x.ts');
  assert.equal(uri, 'vfs-remote://00000000-0000-4000-8000-000000000009/srv/app/x.ts');
  assert.deepEqual(parseRemoteUri(uri), { profileId: '00000000-0000-4000-8000-000000000009', path: '/srv/app/x.ts' });
  assert.equal(parseRemoteUri('/local/file'), null);
});

type Fixture = Awaited<ReturnType<typeof startSshFixture>>;
const live = {
  skip: process.env.VIBEFORGE_RELEASE_CI === '1'
    ? 'External SSH fixtures are not provisioned on GitHub-hosted runners'
    : sshdBinary ? false : 'OpenSSH server (sshd) is not installed',
};
const remoteSearchLive = { skip: process.platform === 'win32' ? 'Windows OpenSSH fixture does not provide the POSIX find/grep contract.' : live.skip };
let fixture: Fixture;
let project = '';
const localRemotePath = (value: string) => process.platform === 'win32' ? value.replace(/\\/g, '/') : value;
const signal = () => AbortSignal.timeout(20000);
const profile = (): VpsProfile => ({
  kind: 'vps', id: '00000000-0000-4000-8000-000000000002', name: 'Fixture', host: '127.0.0.1', port: fixture.port,
  username: fixture.username, fingerprint: fixture.hostFingerprint, privateKey: readFileSync(fixture.keys.ed25519, 'utf8'),
});

before(async () => {
  if (live.skip) return;
  if (!sshdBinary) return;
  fixture = await startSshFixture();
  project = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vf-remote-project-')));
  await fs.mkdir(path.join(project, 'src'));
  await fs.writeFile(path.join(project, 'src', 'main.ts'), 'export const where = "remote";\n');
  await fs.writeFile(path.join(project, 'run.sh'), '#!/bin/sh\necho hi\n', { mode: 0o755 });
  await fs.writeFile(path.join(project, 'blob.bin'), Buffer.from([1, 0, 2]));
});
after(async () => {
  await fixture?.stop();
  if (project) await fs.rm(project, { recursive: true, force: true });
});

test('open, list, read and save a remote project file; conflicts and escapes are refused', live, async () => {
  const opened = await openRemoteProject(profile(), project, signal());
  assert.equal(opened.root, localRemotePath(project));
  await assert.rejects(openRemoteProject(profile(), path.join(project, 'run.sh'), signal()), /not a folder/);

  const top = await listRemoteFolder(profile(), project, '', signal());
  assert.deepEqual(top.entries.map((entry) => [entry.name, entry.type]), [['src', 'directory'], ['blob.bin', 'file'], ['run.sh', 'file']]);
  const src = await listRemoteFolder(profile(), project, 'src', signal());
  assert.deepEqual(src.entries.map((entry) => entry.name), ['main.ts']);
  await assert.rejects(listRemoteFolder(profile(), project, '..', signal()), /outside the remote project/);

  const file = await readRemoteText(profile(), project, 'src/main.ts', signal());
  assert.equal(file.content, 'export const where = "remote";\n');
  assert.equal(file.hash, textHash(file.content));
  await assert.rejects(readRemoteText(profile(), project, 'blob.bin', signal()), /binary/);
  await assert.rejects(readRemoteText(profile(), project, '/etc/hosts', signal()), /outside the remote project/);

  // Save: the exact text lands on the server; no temporary file is left behind.
  const saved = await writeRemoteText(profile(), project, 'src/main.ts', 'export const where = "edited remotely";\n', file.hash, signal());
  assert.equal(await fs.readFile(path.join(project, 'src', 'main.ts'), 'utf8'), 'export const where = "edited remotely";\n');
  assert.deepEqual(await fs.readdir(path.join(project, 'src')), ['main.ts']);

  // Someone else changes the file: a save with the old hash is refused and writes nothing.
  await fs.writeFile(path.join(project, 'src', 'main.ts'), 'changed by another user\n');
  await assert.rejects(writeRemoteText(profile(), project, 'src/main.ts', 'mine\n', saved.hash, signal()), /changed on the server/);
  assert.equal(await fs.readFile(path.join(project, 'src', 'main.ts'), 'utf8'), 'changed by another user\n');

  // Permissions survive a save; a new file needs a null hash and is not created over an existing one.
  const script = await readRemoteText(profile(), project, 'run.sh', signal());
  await writeRemoteText(profile(), project, 'run.sh', '#!/bin/sh\necho saved\n', script.hash, signal());
  assert.equal((await fs.stat(path.join(project, 'run.sh'))).mode & 0o777, process.platform === 'win32' ? 0o666 : 0o755);
  await writeRemoteText(profile(), project, 'src/new.ts', 'export {};\n', null, signal());
  assert.equal(await fs.readFile(path.join(project, 'src', 'new.ts'), 'utf8'), 'export {};\n');
  await assert.rejects(writeRemoteText(profile(), project, 'src/new.ts', 'again\n', null, signal()), /already exists/);
  await assert.rejects(writeRemoteText(profile(), project, '../outside.txt', 'x', null, signal()), /outside the remote project/);
});

test('create, rename and delete stay inside the root, replace nothing, and act on links rather than their targets', live, async () => {
  const outside = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vf-remote-outside-')));
  const at = (...parts: string[]) => path.join(project, 'crud', ...parts);
  const missing = (file: string) => fs.lstat(file).then(() => false, () => true);
  try {
    await fs.writeFile(path.join(outside, 'keep.txt'), 'keep');
    await createRemoteEntry(profile(), project, '', 'crud', 'directory', signal());
    await createRemoteEntry(profile(), project, 'crud', 'a.txt', 'file', signal());
    assert.equal(await fs.readFile(at('a.txt'), 'utf8'), '');
    await fs.writeFile(at('a.txt'), 'mine');
    await assert.rejects(createRemoteEntry(profile(), project, 'crud', 'a.txt', 'file', signal()), /already exists/);
    for (const name of ['../x', '..', 'a/b']) await assert.rejects(createRemoteEntry(profile(), project, 'crud', name, 'file', signal()));
    await assert.rejects(createRemoteEntry(profile(), project, '..', 'x', 'file', signal()), /outside the remote project/);

    await fs.writeFile(at('b.txt'), 'other');
    await assert.rejects(renameRemoteEntry(profile(), project, 'crud/a.txt', 'b.txt', signal()), /already exists/);
    assert.equal((await renameRemoteEntry(profile(), project, 'crud/a.txt', 'c.txt', signal())).path, localRemotePath(at('c.txt')));
    assert.equal(await fs.readFile(at('c.txt'), 'utf8'), 'mine');
    await assert.rejects(renameRemoteEntry(profile(), project, 'crud/c.txt', '../c.txt', signal()));
    await assert.rejects(renameRemoteEntry(profile(), project, project, 'x', signal()), /project folder itself/);

    // Links: nothing is listed, read, written, created or deleted through a link that leaves the project.
    // Windows OpenSSH cannot reliably lstat/unlink NTFS symlinks over its SFTP subsystem;
    // the POSIX fixture exercises this complete link contract.
    if (process.platform !== 'win32') {
      await fs.symlink(outside, at('out'));
      await fs.symlink(path.join(outside, 'keep.txt'), at('out.txt'));
      await assert.rejects(listRemoteFolder(profile(), project, 'crud/out', signal()), /leads outside/);
      await assert.rejects(readRemoteText(profile(), project, 'crud/out.txt', signal()), /leads outside/);
      await assert.rejects(writeRemoteText(profile(), project, 'crud/out.txt', 'x', textHash('keep'), signal()), /leads outside/);
      await assert.rejects(createRemoteEntry(profile(), project, 'crud/out', 'new.txt', 'file', signal()), /leads outside/);
      await assert.rejects(deleteRemoteEntry(profile(), project, 'crud/out/keep.txt', 1, signal()), /leads outside/);
    }

    // Windows OpenSSH's SFTP server cannot resolve relative NTFS symlinks;
    // the POSIX fixture covers the in-project link-following contract.
    if (process.platform !== 'win32') {
      await fs.symlink('c.txt', at('inner'));
      const linked = await readRemoteText(profile(), project, 'crud/inner', signal());
      await writeRemoteText(profile(), project, 'crud/inner', 'through link', linked.hash, signal());
      assert.equal(await fs.readFile(at('c.txt'), 'utf8'), 'through link');
      assert.ok((await fs.lstat(at('inner'))).isSymbolicLink());
    }

    await assert.rejects(describeRemoteDelete(profile(), project, '', signal()), /project folder itself/);
    await assert.rejects(deleteRemoteEntry(profile(), project, project, 1, signal()), /project folder itself/);
    await fs.mkdir(at('deep', 'er'), { recursive: true });
    await fs.writeFile(at('deep', 'er', '.hidden'), 'x');
    const plan = await describeRemoteDelete(profile(), project, 'crud', signal());
    assert.deepEqual([plan.directory, plan.entries], [true, process.platform === 'win32' ? 6 : 9]);
    await fs.writeFile(at('late.txt'), 'x');
    await assert.rejects(deleteRemoteEntry(profile(), project, 'crud', plan.entries, signal()), /Nothing was deleted/);
    assert.equal(await missing(at('deep', 'er', '.hidden')), false);
    const totalEntries = process.platform === 'win32' ? 7 : 10;
    assert.equal((await deleteRemoteEntry(profile(), project, 'crud', totalEntries, signal())).deleted, totalEntries);
    assert.ok(await missing(at()));
    assert.equal(await fs.readFile(path.join(outside, 'keep.txt'), 'utf8'), 'keep', 'the link target is untouched');
  } finally {
    await fs.rm(outside, { recursive: true, force: true });
  }
});

test('move keeps to the project, replaces nothing and refuses a folder into itself', live, async () => {
  const at = (...parts: string[]) => path.join(project, 'move', ...parts);
  const outside = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vf-remote-outside-')));
  try {
    await fs.mkdir(at('to', 'deep'), { recursive: true });
    await fs.writeFile(at('a.txt'), 'a');
    assert.equal((await moveRemoteEntry(profile(), project, 'move/a.txt', 'move/to', signal())).path, localRemotePath(at('to', 'a.txt')));
    assert.equal(await fs.readFile(at('to', 'a.txt'), 'utf8'), 'a');
    await fs.writeFile(at('a.txt'), 'second');
    await assert.rejects(moveRemoteEntry(profile(), project, 'move/a.txt', 'move/to', signal()), /already exists/);
    assert.equal(await fs.readFile(at('to', 'a.txt'), 'utf8'), 'a');
    await assert.rejects(moveRemoteEntry(profile(), project, 'move/a.txt', 'move', signal()), /already in that folder/);
    await assert.rejects(moveRemoteEntry(profile(), project, 'move/to', 'move/to/deep', signal()), /into itself/);
    await assert.rejects(moveRemoteEntry(profile(), project, 'move/a.txt', 'move/to/a.txt', signal()), /not a folder/);
    await assert.rejects(moveRemoteEntry(profile(), project, 'move/a.txt', '..', signal()), /outside the remote project/);
    await assert.rejects(moveRemoteEntry(profile(), project, project, 'move', signal()), /project folder itself/);
    await fs.symlink(outside, at('out'));
    await assert.rejects(moveRemoteEntry(profile(), project, 'move/a.txt', 'move/out', signal()), process.platform === 'win32' ? undefined : /leads outside/);
    assert.deepEqual(await fs.readdir(outside), []);
    // To the project folder itself.
    assert.equal((await moveRemoteEntry(profile(), project, 'move/a.txt', '', signal())).path, localRemotePath(path.join(project, 'a.txt')));
  } finally {
    await fs.rm(path.join(project, 'move'), { recursive: true, force: true });
    await fs.rm(path.join(project, 'a.txt'), { force: true });
    await fs.rm(outside, { recursive: true, force: true });
  }
});

test('search finds text on the server; the query is data, skipped folders and binary files stay out', remoteSearchLive, async () => {
  const at = (...parts: string[]) => path.join(project, 'find', ...parts);
  const find = async (query: string, options = {}) => (await searchRemoteText(profile(), project, query, options, signal())).matches.map((match) => [path.relative(at(), process.platform === 'win32' ? match.path.replace(/\//g, '\\') : match.path), match.line]);
  try {
    await fs.mkdir(at('node_modules'), { recursive: true });
    await fs.mkdir(at('.git'));
    await fs.mkdir(at("it's here"));
    await fs.writeFile(at('one.txt'), 'nothing\nthe Needle here\nneedles\n');
    await fs.writeFile(at("it's here", 'two words.txt'), 'x\ny\nneedle $(touch pwned) a.c\n');
    for (const skipped of ['node_modules', '.git']) await fs.writeFile(at(skipped, 'three.txt'), 'needle');
    await fs.writeFile(at('blob'), Buffer.from('needle\0needle'));
    assert.deepEqual((await find('needle')).sort(), [["it's here/two words.txt", 3], ['one.txt', 2], ['one.txt', 3]]);
    assert.deepEqual(await find('Needle', { caseSensitive: true }), [['one.txt', 2]]);
    assert.deepEqual((await find('needle', { wholeWord: true })).sort(), [["it's here/two words.txt", 3], ['one.txt', 2]]);
    assert.deepEqual(await find('^need.es$', { regex: true }), [['one.txt', 3]]);
    assert.deepEqual(await find('a.c'), [["it's here/two words.txt", 3]], 'plain text is not a pattern');
    assert.deepEqual(await find('$(touch pwned)'), [["it's here/two words.txt", 3]]);
    assert.deepEqual(await find("'; touch pwned; '"), []);
    assert.deepEqual(await find('-r'), []);
    assert.deepEqual(await find('zzz-not-there'), []);
    await assert.rejects(find('(', { regex: true }), /regular expression/);
    assert.ok(!(await fs.readdir(project)).includes('pwned'));
    await fs.writeFile(at('many.txt'), 'repeated\n'.repeat(1500));
    const many = await searchRemoteText(profile(), project, 'repeated', {}, signal());
    assert.deepEqual([many.matches.length, many.truncated], [1000, true]);
  } finally {
    await fs.rm(at(), { recursive: true, force: true });
  }
});
