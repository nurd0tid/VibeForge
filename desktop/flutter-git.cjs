'use strict';
// The generated app as a local Git commit of its own: what changed since the last commit, a commit of exactly the chosen
// files, and a revert of it. Whatever is staged or changed besides stays as it is, and nothing is ever pushed.
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { projectEnvironment } = require('./flutter-web-preview.cjs');

const trailer = 'VibeForge-Export: flutter-builder';
// pubspec.yaml lists the fonts and images the Builder adds, so a commit without it would not show them.
const generated = /^(?:lib\/vibeforge\/|test\/vibeforge\/|vibeforge_server\/|assets\/vibeforge\/|fonts\/|pubspec\.yaml$|\.vibeforge\/builder\/(?:app\.vfapp|generated-base)\.json$)/;
// Working copies that VibeForge makes for this computer only.
const local = /^\.vibeforge\/(?:(?:backups|preview)\/|builder\/(?:last-generation|test-results)\.json$)/;
const maxText = 1024 * 1024;

function git(cwd, args, { input, raw } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile('git', ['-c', 'core.fsmonitor=false', '-c', 'core.quotepath=false', '--literal-pathspecs', ...args], {
      cwd, timeout: 60_000, maxBuffer: 32 * 1024 * 1024, encoding: raw ? 'buffer' : 'utf8', windowsHide: true,
      env: projectEnvironment({ GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_OPTIONAL_LOCKS: '0' }),
    }, (error, stdout, stderr) => {
      if (!error) resolve(stdout);
      else if (error.code === 'ENOENT') reject(new Error('Git is not installed on this computer.'));
      else reject(Object.assign(new Error(String(stderr || stdout || 'Git failed.').trim().slice(0, 1500)), { exit: error.code }));
    });
    if (input !== undefined) child.stdin.end(input);
  });
}

async function repository(root) {
  const top = (await git(root, ['rev-parse', '--show-toplevel']).catch((error) => { if (/not a git repository/i.test(error.message)) return ''; throw error; })).trim();
  if (!top) return null;
  const repo = await fs.realpath(top);
  const head = (await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => '')).trim();
  return { repo, head, prefix: path.relative(repo, root).split(path.sep).join('/'), branch: (await git(root, ['branch', '--show-current']).catch(() => '')).trim() };
}
const textOf = (buffer) => (buffer === null ? null : buffer.length > maxText || buffer.includes(0) ? undefined : buffer.toString('utf8'));

/** Changes inside the project, with paths relative to it. */
async function changed(root, place) {
  const out = await git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--', '.']);
  return out.split('\0').filter(Boolean).flatMap((entry) => {
    const status = entry.slice(0, 2);
    const file = place.prefix ? entry.slice(3).slice(place.prefix.length + 1) : entry.slice(3);
    return file && !local.test(file) ? [{ path: file, status: status.trim(), conflicted: /U|AA|DD/.test(status) }] : [];
  });
}

async function review(root) {
  const place = await repository(root);
  if (!place) return { repository: false };
  const files = [];
  for (const entry of (await changed(root, place)).slice(0, 1000)) {
    const inRepo = place.prefix ? `${place.prefix}/${entry.path}` : entry.path;
    const before = place.head && entry.status !== '??' ? await git(root, ['show', `HEAD:${inRepo}`], { raw: true }).catch(() => null) : null;
    const info = await fs.lstat(path.join(root, entry.path)).catch(() => null);
    const after = info?.isFile() ? (info.size > maxText ? Buffer.alloc(1) : await fs.readFile(path.join(root, entry.path))) : null;
    const [was, now] = [textOf(before), textOf(after)];
    files.push({ path: entry.path, generated: generated.test(entry.path), ...(entry.conflicted && { conflicted: true }), ...(was === undefined || now === undefined ? { binary: true } : { before: was, after: now }) });
  }
  const last = place.head ? (await git(root, ['log', '-1', '--format=%H%x00%h%x00%s%x00%cI', `--grep=^${trailer}$`]).catch(() => '')).trim().split('\0') : [];
  return { repository: true, branch: place.branch || 'no branch', files, ...(last[0] && { last: { hash: last[0], short: last[1], subject: last[2], date: last[3], newest: last[0] === place.head } }) };
}

async function commit(root, { files, message }) {
  const place = await repository(root);
  if (!place) throw new Error('This project is not in a Git repository.');
  const text = typeof message === 'string' ? message.trim() : '';
  if (!text || text.length > 5000) throw new Error('Write a commit message of at most 5000 characters.');
  const now = new Map((await changed(root, place)).map((entry) => [entry.path, entry]));
  if (!Array.isArray(files) || !files.length || !files.every((file) => now.has(file))) throw new Error('The files changed in the meantime. Review them again.');
  if ([...now.values()].some((entry) => entry.conflicted)) throw new Error('Resolve the merge conflicts in this project before committing.');
  // A file Git does not know yet can only be committed by path once it is added.
  const list = `${files.join('\0')}\0`;
  await git(root, ['add', '--intent-to-add', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: list });
  await git(root, ['commit', '--only', '--cleanup=strip', '-m', text, '-m', trailer, '--pathspec-from-file=-', '--pathspec-file-nul'], { input: list });
  return review(root);
}

/** Take an export back with a new commit, so both stay in the history. */
async function revert(root, { hash }) {
  const current = await review(root);
  if (!current.repository || current.last?.hash !== hash) throw new Error('This export is no longer the last one. Review it again.');
  try {
    await git(root, ['revert', '--no-edit', hash]);
  } catch (error) {
    await git(root, ['revert', '--abort']).catch(() => {});
    throw new Error(`Git could not revert the export, so nothing changed. ${error.message}`);
  }
  return review(root);
}

module.exports = { gitExport: { review, commit, revert } };
