// DEP-0005: shows what the project's existing GitHub Actions did, and links out. Reading never changes anything on
// GitHub. Starting a workflow is a separate action that must echo the exact repository, workflow and branch; approvals
// and branch rules stay on GitHub, where a waiting run is linked to, never approved from here.
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { readGithubToken } from '../github-token.ts';
import { sourceRevision } from './artifacts.ts';
import { childEnvironment } from '../child-env.ts';

export interface CiRun { id: number; workflowId: number; name: string; title: string; branch: string; revision: string; status: string; conclusion: string | null; event: string; updatedAt: string; url: string }
export interface CiWorkflow { id: number; name: string; path: string }

/**
 * The API address. The isolated test server never contacts GitHub: it uses a fixture on this computer, named in its
 * throwaway data folder, or refuses.
 */
export function githubApi(env: NodeJS.ProcessEnv = process.env) {
  if (env.VIBEFORGE_E2E_ISOLATED !== '1') return 'https://api.github.com';
  let address = '';
  try { address = JSON.parse(readFileSync(path.join(env.VIBEFORGE_DATA_DIR ?? '', 'github-api.json'), 'utf8')).url; } catch { /* no fixture */ }
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(address)) throw new Error('GitHub is not contacted from the isolated test server.');
  return address;
}

/** owner/name of a github.com remote URL (HTTPS or SSH), or null for any other host. */
export function parseGithubRemote(remote: string) {
  const match = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|ssh:\/\/git@github\.com(?::22)?\/|git@github\.com:)([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(remote.trim());
  return match && !/^\.+$/.test(match[2]) ? `${match[1]}/${match[2]}` : null;
}

async function repositoryOf(folder: string) {
  const remote = await new Promise<string>((resolve) => execFile('git', ['--no-optional-locks', '-C', folder, 'remote', 'get-url', 'origin'], { env: childEnvironment(), timeout: 10000 }, (error, stdout) => resolve(error ? '' : stdout)));
  return parseGithubRemote(remote);
}

async function call(pathname: string, signal: AbortSignal, body?: unknown) {
  const token = await readGithubToken();
  const response = await fetch(`${githubApi()}${pathname}`, {
    method: body ? 'POST' : 'GET',
    headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'VibeForge', ...(token && { Authorization: `Bearer ${token}` }), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    redirect: body ? 'error' : 'follow',
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  }).catch((error: Error) => { throw new Error(error.name === 'TimeoutError' ? 'GitHub did not answer within 15 seconds.' : 'GitHub could not be reached. Check your internet connection.'); });
  if (response.ok) return response.status === 204 ? null : response.json();
  if (response.status === 401) throw new Error('GitHub did not accept the saved token. Connect GitHub again from the Code Workspace.');
  if (response.status === 403 || response.status === 429) throw new Error(body ? 'GitHub refused: the saved token may not start workflows in this repository.' : 'GitHub refused the request: the token has no Actions access, or the request limit is used up.');
  if (response.status === 404) throw new Error(token ? 'GitHub shows no such repository or workflow to the saved token.' : 'GitHub shows no such public repository. Connect GitHub from the Code Workspace to see a private one.');
  if (response.status === 422) throw new Error('GitHub refused: the workflow has no manual trigger (workflow_dispatch), or the branch does not exist.');
  throw new Error(`GitHub answered ${response.status}.`);
}

const text = (value: unknown, limit = 200) => String(value ?? '').slice(0, limit);
/** Links out only to github.com pages of this repository. */
const pageUrl = (value: unknown, repository: string) => {
  const url = text(value, 500);
  return url.startsWith(`https://github.com/${repository}/`) ? url : `https://github.com/${repository}/actions`;
};

export async function ciStatus(folder: string, signal: AbortSignal) {
  const [repository, source] = await Promise.all([repositoryOf(folder), sourceRevision(folder)]);
  if (!repository) return { repository: null, source, connected: false, workflows: [], runs: [] };
  const [workflows, runs, token] = await Promise.all([
    call(`/repos/${repository}/actions/workflows?per_page=50`, signal),
    call(`/repos/${repository}/actions/runs?per_page=15`, signal),
    readGithubToken(),
  ]);
  return {
    repository, source, connected: Boolean(token),
    workflows: ((workflows?.workflows ?? []) as Record<string, unknown>[]).filter((entry) => entry.state === 'active')
      .map((entry): CiWorkflow => ({ id: Number(entry.id), name: text(entry.name), path: text(entry.path) })),
    runs: ((runs?.workflow_runs ?? []) as Record<string, unknown>[]).map((entry): CiRun => ({
      id: Number(entry.id), workflowId: Number(entry.workflow_id), name: text(entry.name), title: text(entry.display_title), branch: text(entry.head_branch), revision: text(entry.head_sha, 64),
      status: text(entry.status, 40), conclusion: entry.conclusion ? text(entry.conclusion, 40) : null, event: text(entry.event, 60), updatedAt: text(entry.updated_at, 40), url: pageUrl(entry.html_url, repository),
    })),
  };
}

/** The exact words a user confirms before a workflow is started. */
export const dispatchPhrase = (repository: string, workflowPath: string, ref: string) => `${repository} ${workflowPath} ${ref}`;

export async function dispatchWorkflow(folder: string, request: { workflow: number; ref: string; confirmed: string }, signal: AbortSignal) {
  const repository = await repositoryOf(folder);
  if (!repository) throw new Error('This project has no GitHub remote named origin.');
  if (!/^[A-Za-z0-9._/-]+$/.test(request.ref) || request.ref.includes('..')) throw new Error('Enter a branch or tag name.');
  if (!await readGithubToken()) throw new Error('Connect GitHub from the Code Workspace before starting a workflow.');
  const workflow = await call(`/repos/${repository}/actions/workflows/${request.workflow}`, signal);
  const phrase = dispatchPhrase(repository, text(workflow?.path), request.ref);
  if (request.confirmed !== phrase) throw new Error(`Confirm the exact workflow to start: ${phrase}`);
  await call(`/repos/${repository}/actions/workflows/${request.workflow}/dispatches`, signal, { ref: request.ref });
  return { started: phrase };
}
