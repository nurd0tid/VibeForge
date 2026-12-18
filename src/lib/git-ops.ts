import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseBlamePorcelain, type BlameLine } from './git-blame.ts';
import { hasConflictMarkers } from './git-conflicts.ts';
import { FileAccessError, insideProject, projectRoot } from './workspace-file-access.ts';
import { CONFLICT_STATUSES, FILE_LOG_FORMAT, parseFileLog, parsePorcelain, type FileHistoryEntry } from './git-parse.ts';
import { childEnvironment } from './child-env.ts';

// Git operations of the Code Workspace source control, on one repository folder. Every caller passes the real
// project root (see projectRoot in workspace-file-access.ts); file arguments are confined to it and always follow
// `--`, refs are validated before Git sees them, and Git runs through execFile with argument arrays.

export class GitError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

type RunOptions = { signal?: AbortSignal; timeout?: number; input?: string; maxBuffer?: number };

export function runGit(repo: string, args: string[], { signal, timeout = 30000, input, maxBuffer = 16 * 1024 * 1024 }: RunOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('git', args, {
      cwd: repo, signal, timeout, maxBuffer, encoding: 'utf8',
      // Never wait for a credential or editor prompt that nobody can answer.
      env: childEnvironment({ GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_MERGE_AUTOEDIT: 'no' }),
    }, (error, stdout, stderr) => {
      if (error) {
        const detail = (stderr || stdout || error.message).trim();
        reject(new GitError(detail || 'Git failed.', 409));
        return;
      }
      resolve(stdout);
    });
    if (input !== undefined) child.stdin?.end(input);
  });
}

/** A path inside the repository, relative to it with forward slashes; anything outside is refused. */
export function repoRelative(repo: string, file: string) {
  if (typeof file !== 'string' || !file || file.includes('\0')) throw new GitError('A file is required.');
  const full = path.resolve(repo, file);
  const relative = path.relative(repo, full);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new GitError('Path is outside the project.', 403);
  return relative.split(path.sep).join('/');
}

/** Refs and revisions: no options, no whitespace or control characters, no `..` ranges. */
export function checkRef(ref: string) {
  if (typeof ref !== 'string' || !ref || ref.length > 250 || ref.startsWith('-') || /[\s\0-\x1f\x7f~^:?*[\\]|\.\./.test(ref)) {
    throw new GitError('That ref cannot be used.');
  }
  return ref;
}

export async function checkBranchName(repo: string, name: string) {
  if (typeof name !== 'string' || !name.trim() || name.startsWith('-')) throw new GitError('Enter a branch name.');
  try {
    await runGit(repo, ['check-ref-format', '--branch', name]);
  } catch {
    throw new GitError(`"${name}" is not a valid branch name.`);
  }
  return name;
}

export type Branch = { name: string; remote: boolean; current: boolean; upstream: string; hash: string; date: string; subject: string };

export async function listBranches(repo: string, signal?: AbortSignal): Promise<{ current: string; branches: Branch[] }> {
  const out = await runGit(repo, ['for-each-ref', '--sort=-committerdate',
    '--format=%(refname)%00%(refname:short)%00%(HEAD)%00%(upstream:short)%00%(objectname:short)%00%(committerdate:relative)%00%(contents:subject)',
    'refs/heads', 'refs/remotes'], { signal });
  const branches = out.split('\n').filter(Boolean).flatMap((line) => {
    const [ref, name, head, upstream, hash, date, subject] = line.split('\0');
    if (ref.startsWith('refs/remotes/') && ref.endsWith('/HEAD')) return [];
    return [{ name, remote: ref.startsWith('refs/remotes/'), current: head === '*', upstream, hash, date, subject }];
  });
  const current = (await runGit(repo, ['branch', '--show-current'], { signal }).catch(() => '')).trim();
  return { current, branches };
}

async function refExists(repo: string, ref: string) {
  return runGit(repo, ['show-ref', '--verify', '--quiet', ref]).then(() => true, () => false);
}

/** Creates `name` from `from` (default: HEAD) and switches to it. */
export async function createBranch(repo: string, name: string, from?: string) {
  await checkBranchName(repo, name);
  if (await refExists(repo, `refs/heads/${name}`)) throw new GitError(`A branch named ${name} already exists.`);
  const args = ['checkout', '-b', name];
  if (from) {
    checkRef(from);
    await runGit(repo, ['rev-parse', '--verify', '--quiet', `${from}^{commit}`]).catch(() => { throw new GitError(`${from} is not a branch or commit.`); });
    args.push(from);
  }
  // `--` keeps a start point that happens to name a file from being read as a path.
  return runGit(repo, [...args, '--']);
}

/** Switches to a local branch; a remote branch gets a local tracking branch of the same short name. */
export async function switchBranch(repo: string, name: string) {
  checkRef(name);
  if (await refExists(repo, `refs/heads/${name}`)) return runGit(repo, ['checkout', name, '--']);
  if (await refExists(repo, `refs/remotes/${name}`)) {
    const local = name.slice(name.indexOf('/') + 1);
    await checkBranchName(repo, local);
    if (await refExists(repo, `refs/heads/${local}`)) return runGit(repo, ['checkout', local, '--']);
    return runGit(repo, ['checkout', '-b', local, '--track', name, '--']);
  }
  throw new GitError(`There is no branch named ${name}.`, 404);
}

export async function statusEntries(repo: string, signal?: AbortSignal) {
  // Paths stay relative to the repository top (callers use repoRelative), so this is not limited to a sub-folder.
  return parsePorcelain(await runGit(repo, ['--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=all'], { signal }));
}

/** Remote branches that already hold the last commit, as far as this clone knows. */
async function pushedTo(repo: string) {
  const names = await runGit(repo, ['branch', '-r', '--contains', 'HEAD', '--format=%(refname:short) %(symref)']).catch(() => '');
  return names.split('\n').filter((line) => line.trim() && !line.trim().includes(' ')).map((line) => line.trim());
}

/** Amending this commit rewrites what a remote already has, so the user is asked first. */
export class PushedCommitError extends GitError {
  remote: string;
  constructor(remote: string) {
    super(`The last commit is already on ${remote}. Amending it needs a force push.`, 409);
    this.remote = remote;
  }
}

/**
 * Commits like VS Code: the staged changes when something is staged, otherwise every change (smart commit).
 * Unresolved conflicts block the commit.
 */
export async function commit(repo: string, message: string, { amend = false, rewritePushed = false }: { amend?: boolean; rewritePushed?: boolean } = {}) {
  if (typeof message !== 'string' || !message.trim()) throw new GitError('Commit message is required.');
  if (amend && !rewritePushed) {
    const [remote] = await pushedTo(repo);
    if (remote) throw new PushedCommitError(remote);
  }
  const entries = await statusEntries(repo);
  const conflicted = entries.filter((entry) => CONFLICT_STATUSES.has(entry.status));
  if (conflicted.length) throw new GitError(`Resolve the merge conflicts in ${conflicted.map((entry) => entry.file).join(', ')} before committing.`);
  const staged = entries.some((entry) => entry.status !== '??' && entry.status[0] !== ' ');
  if (!staged) {
    if (!entries.length && !amend) throw new GitError('There are no changes to commit.');
    if (entries.length) await runGit(repo, ['add', '-A', '--', '.']);
  }
  const output = await runGit(repo, ['commit', '-m', message, ...(amend ? ['--amend'] : [])]);
  return { output, smart: !staged && entries.length > 0 };
}

export async function conflictedFiles(repo: string, signal?: AbortSignal) {
  return (await statusEntries(repo, signal)).filter((entry) => CONFLICT_STATUSES.has(entry.status));
}

/** The conflicted file as it is in the working tree (null when that side deleted it). */
export async function readConflict(repo: string, file: string) {
  const relative = repoRelative(repo, file);
  const status = (await conflictedFiles(repo)).find((entry) => entry.file === relative)?.status ?? null;
  const content = await fs.readFile(path.join(repo, relative), 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  return { file: relative, status, content };
}

/**
 * Writes the resolved file (atomically) and stages it, which marks it resolved. `content: null` resolves by deleting
 * the file. Conflict markers left in the text refuse the resolution.
 */
export async function resolveConflict(repo: string, file: string, content: string | null) {
  const relative = repoRelative(repo, file);
  if (!(await conflictedFiles(repo)).some((entry) => entry.file === relative)) throw new GitError(`${relative} has no unresolved merge conflict.`, 409);
  if (content === null) {
    await runGit(repo, ['rm', '--quiet', '--ignore-unmatch', '--', relative]);
    return { file: relative, deleted: true };
  }
  if (typeof content !== 'string') throw new GitError('The resolved content is missing.');
  if (hasConflictMarkers(content)) throw new GitError('Resolve every conflict before marking the file resolved: conflict markers remain.', 409);
  const target = path.join(repo, relative);
  const temporary = `${target}.vibeforge-${process.pid}-${Date.now()}.tmp`;
  await fs.writeFile(temporary, content, 'utf8');
  await fs.rename(temporary, target).catch(async (error) => { await fs.rm(temporary, { force: true }); throw error; });
  await runGit(repo, ['add', '--', relative]);
  return { file: relative, deleted: false };
}

/** Blame of the file; `contents` blames unsaved editor text so annotations match what is on screen. */
export async function blame(repo: string, file: string, contents?: string, signal?: AbortSignal): Promise<BlameLine[]> {
  const relative = repoRelative(repo, file);
  const args = ['blame', '--porcelain', ...(typeof contents === 'string' ? ['--contents', '-'] : []), '--', relative];
  try {
    return parseBlamePorcelain(await runGit(repo, args, { signal, input: contents, timeout: 20000 }));
  } catch (error) {
    if (error instanceof GitError && /no such path|no such ref|not tracked|does not exist|bad revision/i.test(error.message)) {
      throw new GitError(`${relative} is not committed yet, so it has no blame.`, 404);
    }
    throw error;
  }
}

export async function fileHistory(repo: string, file: string, limit = 200, signal?: AbortSignal): Promise<FileHistoryEntry[]> {
  const relative = repoRelative(repo, file);
  const count = Math.max(1, Math.min(500, Math.floor(limit) || 200));
  const out = await runGit(repo, ['log', '--follow', '-M', `-n${count}`, `--format=${FILE_LOG_FORMAT}`, '--name-status', '--', relative], { signal })
    .catch((error) => { if (error instanceof GitError && /does not have any commits|bad default revision/i.test(error.message)) return ''; throw error; });
  return parseFileLog(out);
}

async function show(repo: string, revision: string, relative: string, signal?: AbortSignal) {
  return runGit(repo, ['show', `${revision}:${relative}`], { signal, timeout: 15000 }).catch(() => null);
}

/** The file before and after `hash` (before is null when the commit added it; after is '' when it deleted it). */
export async function fileAtCommit(repo: string, file: string, hash: string, signal?: AbortSignal) {
  checkRef(hash);
  if (!/^[0-9a-f]{4,64}$/i.test(hash)) throw new GitError('That commit cannot be used.');
  const entries = await fileHistory(repo, file, 500, signal);
  const entry = entries.find((item) => item.hash.startsWith(hash.toLowerCase()));
  if (!entry) throw new GitError(`Commit ${hash} did not change ${repoRelative(repo, file)}.`, 404);
  const parent = entry.parents[0];
  const before = entry.change === 'A' || !parent ? null : await show(repo, parent, entry.previousPath ?? entry.path, signal);
  const after = entry.change === 'D' ? '' : (await show(repo, entry.hash, entry.path, signal)) ?? '';
  return { entry, before, after };
}

export type Stash = { hash: string; message: string; date: string; files: string[] };

/** Saved stashes, newest first, with the files each one holds (repository-relative, untracked ones included). */
export async function listStashes(repo: string, signal?: AbortSignal): Promise<Stash[]> {
  const out = await runGit(repo, ['stash', 'list', '-n', '50', '--format=%H%x00%cr%x00%gs'], { signal });
  return Promise.all(out.split('\n').filter(Boolean).map(async (line) => {
    const [hash, date, message] = line.split('\0');
    return { hash, date, message, files: await stashFiles(repo, hash, signal).catch(() => []) };
  }));
}

async function stashFiles(repo: string, hash: string, signal?: AbortSignal) {
  const files = await runGit(repo, ['stash', 'show', '--name-only', '--include-untracked', '-z', hash], { signal })
    .catch(() => runGit(repo, ['stash', 'show', '--name-only', '-z', hash], { signal })); // Git before 2.32
  return files.split('\0').filter(Boolean);
}

/** The stash is named by its commit: its number changes whenever another one is added or removed. */
async function stashNumber(repo: string, hash: unknown) {
  const all = (await runGit(repo, ['stash', 'list', '--format=%H'])).split('\n').filter(Boolean);
  const index = typeof hash === 'string' ? all.indexOf(hash) : -1;
  if (index < 0) throw new GitError('That stash no longer exists. Refresh the list.', 404);
  return { hash: all[index], ref: `stash@{${index}}` };
}

/**
 * Puts the stashed changes back and keeps the stash. Refused when a file of it has other unstaged changes (checked
 * here: Git itself would refuse too, but after it has already put the stash's untracked files back). Where both
 * sides changed the same lines it leaves conflicts, returned here, to resolve like those of a merge.
 */
export async function applyStash(repo: string, stash: unknown): Promise<{ conflicts: string[] }> {
  const { hash } = await stashNumber(repo, stash);
  const entries = await statusEntries(repo);
  if (entries.some((entry) => CONFLICT_STATUSES.has(entry.status))) throw new GitError('Resolve the merge conflicts before applying a stash.', 409);
  const wanted = new Set(await stashFiles(repo, hash));
  const changed = entries.filter((entry) => entry.status[1] !== ' ' && wanted.has(entry.file)).map((entry) => entry.file);
  if (changed.length) throw new GitError(`${changed.slice(0, 5).join(', ')}${changed.length > 5 ? ` and ${changed.length - 5} more` : ''} would be overwritten. Commit, stage or discard the changes there first.`, 409);
  try { await runGit(repo, ['stash', 'apply', hash]); } catch (error) {
    const conflicts = (await conflictedFiles(repo)).map((entry) => entry.file);
    if (!conflicts.length) throw error;
    return { conflicts };
  }
  return { conflicts: [] };
}

export async function dropStash(repo: string, stash: unknown) {
  await runGit(repo, ['stash', 'drop', (await stashNumber(repo, stash)).ref]);
}

export type Repository = { project: string; repo: string };

/**
 * The open project folder (real path, never the disk or home folder) and the top of the Git work tree containing it.
 * The project may be a sub-folder of a repository; files stay confined to the project.
 */
export async function openRepository(root: unknown, signal?: AbortSignal): Promise<Repository> {
  const project = await projectRoot(root);
  const top = (await runGit(project, ['rev-parse', '--show-toplevel'], { signal }).catch(() => { throw new GitError('This folder is not a Git repository.', 404); })).trim();
  return { project, repo: await fs.realpath(top) };
}

/** A file argument (absolute, or relative to the project) as a repository-relative path inside the project. */
export async function repositoryFile(repository: Repository, file: unknown) {
  return repoRelative(repository.repo, await insideProject(repository.project, file));
}

/** JSON error response for route handlers. */
export function gitFailure(error: unknown) {
  if (error instanceof GitError || error instanceof FileAccessError) return Response.json({ error: error.message }, { status: error.status });
  if ((error as Error)?.name === 'AbortError') return Response.json({ error: 'Cancelled.' }, { status: 499 });
  return Response.json({ error: error instanceof Error ? error.message : 'Git failed.' }, { status: 500 });
}
