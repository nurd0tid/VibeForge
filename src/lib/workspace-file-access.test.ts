import assert from 'node:assert/strict';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import test from 'node:test';
import { FileAccessError, insideProject, projectRoot } from './workspace-file-access.ts';

async function fixture() {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vf-file-access-')));
  const project = path.join(base, 'project');
  const outside = path.join(base, 'outside');
  await fs.mkdir(path.join(project, 'src'), { recursive: true });
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'secret.txt'), 'no');
  await fs.symlink(outside, path.join(project, 'link-out'));
  await fs.mkdir(path.join(base, 'project-evil'));
  return { base, project, outside };
}

const refusedWith = (status: number) => (error: unknown) => error instanceof FileAccessError && error.status === status;

test('projectRoot refuses a missing, relative, whole-disk or home root', async () => {
  const { base, project } = await fixture();
  try {
    assert.equal(await projectRoot(project), project);
    await assert.rejects(projectRoot(''), refusedWith(400));
    await assert.rejects(projectRoot(undefined), refusedWith(400));
    await assert.rejects(projectRoot('relative/folder'), refusedWith(400));
    await assert.rejects(projectRoot(path.join(base, 'missing')), refusedWith(404));
    await assert.rejects(projectRoot(path.parse(project).root), refusedWith(403));
    await assert.rejects(projectRoot(os.homedir()), refusedWith(403));
    await assert.rejects(projectRoot(path.join(project, '..', '..', '..', '..', '..', '..', '..', '..')), refusedWith(403));
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('insideProject accepts files and new paths inside the project', async () => {
  const { base, project } = await fixture();
  try {
    assert.equal(await insideProject(project, path.join(project, 'src')), path.join(project, 'src'));
    assert.equal(await insideProject(project, 'src/new/deep/file.ts'), path.join(project, 'src/new/deep/file.ts'));
    assert.equal(await insideProject(project, `${project}/src/../README.md`), path.join(project, 'README.md'));
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('insideProject refuses the root itself, traversal, siblings, other absolute paths and symlink escapes', async () => {
  const { base, project, outside } = await fixture();
  try {
    for (const target of [
      project, // deleting or renaming the open folder itself
      '.',
      '../outside/secret.txt',
      `${project}/../outside/secret.txt`,
      path.join(base, 'project-evil', 'x.txt'), // a sibling whose name starts with the project's name
      path.join(outside, 'secret.txt'),
      '/etc/hosts',
      'link-out/secret.txt', // a link inside the project that points outside it
      'link-out/new-file.txt',
    ]) {
      await assert.rejects(insideProject(project, target), refusedWith(403), target);
    }
    await assert.rejects(insideProject(project, ''), refusedWith(400));
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});
