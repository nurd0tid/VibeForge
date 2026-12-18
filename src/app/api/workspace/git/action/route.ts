import { NextResponse } from 'next/server';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveInsideProject } from '@/lib/project-path';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { applyStash, commit, dropStash, GitError, openRepository, PushedCommitError } from '@/lib/git-ops';
import { childEnvironment } from '@/lib/child-env';

const execAsync = promisify(execFile);

export async function POST(request: Request) {
  try {
    const { action, path: projectPath, message, branch, file, includeUntracked, confirmed, amend, rewritePushed, stash } = await request.json();
    if (typeof projectPath !== 'string' || !projectPath) return NextResponse.json({ error: 'Project path is required' }, { status: 400 });
    const git = async (args: string[]) => {
      const { stdout, stderr } = await execAsync('git', args, { cwd: projectPath, env: childEnvironment(), timeout: 30000, signal: request.signal });
      return stdout || stderr;
    };
    let output = '';
    let smart: boolean | undefined;
    let conflicts: string[] | undefined;
    switch (action) {
      case 'pull': output = await git(['pull']); break;
      case 'push': output = await git(['push']); break;
      case 'fetch': output = await git(['fetch']); break;
      case 'stage-all': output = await git(['add', '-A', '--', '.']); break;
      case 'unstage-all': {
        const head = await git(['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => '');
        output = await git(head.trim() ? ['reset', '--', '.'] : ['rm', '--cached', '-r', '-f', '--ignore-unmatch', '--', '.']);
        break;
      }
      case 'discard-all': {
        if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
        if (confirmed !== true) return NextResponse.json({ error: 'Confirm discarding the working changes.' }, { status: 400 });
        const index = await git(['ls-files', '-u', '--', '.']);
        if (index) return NextResponse.json({ error: 'Resolve merge conflicts before discarding all working changes.' }, { status: 409 });
        const args = ['stash', 'push', '--keep-index', '-m', 'VibeForge: discarded working changes'];
        if (includeUntracked === true) args.push('--include-untracked');
        output = await git([...args, '--', '.']);
        break;
      }
      case 'stash-apply':
      case 'stash-drop': {
        if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
        const { repo } = await openRepository(projectPath, request.signal);
        if (action === 'stash-apply') ({ conflicts } = await applyStash(repo, stash));
        else if (confirmed === true) await dropStash(repo, stash);
        else return NextResponse.json({ error: 'Confirm deleting the stash.' }, { status: 400 });
        break;
      }
      case 'sync': output = [await git(['pull']), await git(['push'])].filter(Boolean).join('\n'); break;
      case 'commit': {
        // VS Code semantics: commit the staged changes, or every change when nothing is staged (smart commit).
        if (typeof message !== 'string' || !message.trim()) return NextResponse.json({ error: 'Commit message is required' }, { status: 400 });
        const result = await commit(projectPath, message, { amend: amend === true, rewritePushed: rewritePushed === true });
        output = result.output;
        smart = result.smart;
        break;
      }
      case 'checkout': {
        if (typeof branch !== 'string' || !/^[A-Za-z0-9._/-]+$/.test(branch) || branch.includes('..') || branch.startsWith('-')) {
          return NextResponse.json({ error: 'That branch name cannot be used' }, { status: 400 });
        }
        output = await git(['checkout', branch]);
        break;
      }
      case 'stage':
      case 'unstage': {
        if (typeof file !== 'string' || !file) return NextResponse.json({ error: 'A file is required' }, { status: 400 });
        const target = resolveInsideProject(projectPath, file);
        output = await git(['--literal-pathspecs', action === 'stage' ? 'add' : 'reset', '--', target]);
        break;
      }
      default:
        return NextResponse.json({ error: 'Unknown Git action' }, { status: 400 });
    }
    return NextResponse.json({ ok: true, output, ...(smart === undefined ? {} : { smart }), ...(conflicts && { conflicts }) });
  } catch (error) {
    if (error instanceof PushedCommitError) return NextResponse.json({ ok: false, error: error.message, pushedTo: error.remote }, { status: 409 });
    if (error instanceof GitError) return NextResponse.json({ ok: false, error: error.message }, { status: error.status });
    const failure = error as Error & { stderr?: string };
    return NextResponse.json({ ok: false, error: failure.stderr || failure.message || 'Git action failed' }, { status: 500 });
  }
}
