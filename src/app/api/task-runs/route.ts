import { z } from 'zod';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { activeStorageMode, getRecord, storageErrorStatus } from '@/lib/nocodb';
import { getField } from '@/lib/nocodb-fields';
import { ProviderCallError, resolveProviderTarget } from '@/lib/ai/provider-call';
import { projectRoot, FileAccessError } from '@/lib/workspace-file-access';
import { concludePlay, decideTask, readTask, syncInterrupted, syncTask, taskRuns } from '@/lib/task-run-server';
import { criteriaList, dependencyIds, isActiveRun, runActionSchema, runSpecSchema, type RunRecord } from '@/lib/task-runner';
import type { Task } from '@/types';

// Unattended task runs (AUTO-0001): preflight, start, progress, results, approvals, pause / resume / stop, history.
// The window does the agent work; this route holds the state and decides when a task is done.
const id = z.number().int().positive();
const token = z.string().max(64);
const owner = z.string().regex(/^[\w-]{8,64}$/);
const approval = z.object({ id: z.string().max(64).optional(), tool: z.string().max(80), preview: z.string().max(600), input: z.string().max(300_000) });
const used = z.object({ steps: z.number().int().min(0).max(1000), tokens: z.number().int().min(0).max(100_000_000), estimated: z.boolean() });
const input = z.discriminatedUnion('action', [
  z.object({ action: z.literal('preflight'), projectId: id, taskIds: z.array(id).min(1).max(50) }),
  z.object({ action: z.literal('played'), taskId: id, projectPath: z.string().min(1).max(4096), providerId: z.string().max(40), model: z.string().max(200), report: z.string().max(200_000), actions: z.array(runActionSchema).max(60), stopped: z.string().max(300).optional() }),
  z.object({ action: z.literal('start'), spec: z.unknown() }),
  z.object({
    action: z.literal('tick'), id, owner, accept: z.boolean(), workbenches: z.array(z.string().max(40)).max(20),
    reports: z.array(z.object({ taskId: id, token, steps: z.number().int().min(0).max(1000), tokens: z.number().int().min(0).max(100_000_000), tokensEstimated: z.boolean().optional(), lastAction: z.string().max(1000).optional(), approval: approval.nullable().optional() })).max(50),
  }),
  z.object({ action: z.literal('finish'), id, taskId: id, token, used, report: z.string().max(200_000), actions: z.array(runActionSchema).max(60), workbenchState: z.string().max(200_000), denied: z.boolean() }),
  z.object({ action: z.literal('error'), id, taskId: id, token, used, reason: z.string().max(2000), retry: z.boolean(), actions: z.array(runActionSchema).max(60) }),
  z.object({ action: z.literal('defer'), id, taskId: id, token, used, approval }),
  z.object({ action: z.literal('decide'), id, taskId: id, allow: z.boolean() }),
  z.object({ action: z.literal('review'), id, taskId: id, accept: z.boolean() }),
  z.object({ action: z.enum(['pause', 'resume', 'auto-resume', 'stop']), id }),
]);

const fail = (message: string, status: number) => Response.json({ error: message }, { status });

/** The project's name and folder, or why it cannot be used. */
async function projectOf(projectId: number) {
  const record = await getRecord<Record<string, unknown>>('projects', projectId);
  const name = getField(record, 'name', 'Name') || `Project ${projectId}`;
  const folder = getField(record, 'local_path', 'Local Path');
  if (!folder) throw new FileAccessError(`${name} has no folder on this computer. Set it in Projects first.`, 400);
  return { name, path: await projectRoot(folder) };
}

async function preflight(projectId: number, taskIds: number[]) {
  const project = await projectOf(projectId).then((value) => ({ ...value, problem: '' }), (error: Error) => ({ name: '', path: '', problem: error.message }));
  const history = taskRuns().list(50);
  const tasks = [];
  for (const taskId of taskIds) {
    const task = await readTask(taskId);
    const wanted = dependencyIds(task.dependencies).filter((dependency) => dependency !== taskId);
    const outside = [];
    for (const dependency of wanted.filter((entry) => !taskIds.includes(entry))) {
      const other = await readTask(dependency).catch(() => null);
      if (other && other.status !== 'done') outside.push({ taskId: dependency, title: other.title });
    }
    const last = history.flatMap((run) => run.items).find((item) => item.taskId === taskId);
    tasks.push({
      taskId, title: task.title, status: task.status, criteria: criteriaList(task.acceptance_criteria),
      dependsOn: wanted.filter((entry) => taskIds.includes(entry)), unfinished: outside,
      last: last ? { workbench: last.workbench, checks: last.checks, review: last.review, design: last.design, dependsOn: last.dependsOn.filter((entry) => taskIds.includes(entry)) } : null,
    });
  }
  return { project, tasks };
}

async function start(raw: unknown): Promise<Response> {
  const parsed = runSpecSchema.safeParse(raw);
  if (!parsed.success) return fail(parsed.error.issues.slice(0, 3).map((issue) => issue.message).join(' '), 400);
  const { items, ...spec } = parsed.data;
  const project = await projectOf(spec.projectId);
  const target = await resolveProviderTarget(spec.providerId, spec.model || undefined);
  const selected = new Set(items.map((item) => item.taskId));
  const prepared = [];
  for (const item of items) {
    const task = await readTask(item.taskId);
    if (Number(task.project_id) !== spec.projectId) return fail(`“${task.title}” belongs to another project.`, 400);
    if (!playable(task)) return fail(`“${task.title}” is ${String(task.status).replace('_', ' ')}. Move it to To Do before it can run.`, 409);
    for (const dependency of item.dependsOn) {
      if (selected.has(dependency)) continue;
      const other = await readTask(dependency);
      if (other.status !== 'done') return fail(`“${task.title}” depends on “${other.title}”, which is not done and not part of this run.`, 409);
    }
    prepared.push({ ...item, title: task.title, previousStatus: task.status });
  }
  const run = taskRuns().create({ spec: { ...spec, model: target.model }, projectName: project.name, projectPath: project.path, providerName: target.name, storage: activeStorageMode(), items: prepared });
  return Response.json({ run });
}
const playable = (task: Task) => ['backlog', 'todo', 'in_progress'].includes(task.status);

/** A task may have been finished, taken or deleted elsewhere since the run started; then it is not run again. */
async function confirmStart(run: RunRecord, taskId: number, taskToken: string): Promise<{ run: RunRecord; task?: Task }> {
  const item = run.items.find((entry) => entry.taskId === taskId)!;
  const store = taskRuns();
  let task: Task;
  try { task = await readTask(taskId); } catch (error) {
    return { run: store.skip(run.id, taskId, taskToken, 'failed', storageErrorStatus(error) === 404 ? 'The task was deleted.' : `The task could not be read: ${error instanceof Error ? error.message : String(error)}`) };
  }
  const first = item.log.length <= 1;
  if (first && task.status === 'done') return { run: store.skip(run.id, taskId, taskToken, 'done', 'The task was already marked done, so it was not run again.') };
  if (first && task.status === 'in_progress' && item.previousStatus !== 'in_progress') return { run: store.skip(run.id, taskId, taskToken, 'failed', 'The task was started somewhere else in the meantime.') };
  await syncTask(run, taskId);
  return { run, task };
}

export async function GET(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  try {
    const params = new URL(request.url).searchParams;
    if (params.has('history')) return Response.json({ runs: taskRuns().list() });
    if (params.has('id')) return Response.json({ run: taskRuns().get(Number(params.get('id'))) });
    const run = taskRuns().active();
    await syncInterrupted(run);
    return Response.json({ run });
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error), storageErrorStatus(error));
  }
}

export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail('Invalid task run request.', 400);
  const data = parsed.data;
  const store = taskRuns();
  try {
    if (data.action === 'preflight') return Response.json(await preflight(data.projectId, data.taskIds));
    if (data.action === 'played') return Response.json(await concludePlay({ ...data, root: await projectRoot(data.projectPath) }, request.signal));
    if (data.action === 'start') return await start(data.spec);
    if (data.action === 'tick') {
      const result = store.tick(data.id, data.owner, data.reports, { accept: data.accept, workbenches: data.workbenches });
      if (result.run.status === 'stopped') for (const item of result.run.items.filter((entry) => entry.status === 'cancelled')) await syncTask(result.run, item.taskId).catch(() => {});
      for (const taskId of result.lost ?? []) await syncTask(result.run, taskId).catch(() => {});
      if (!result.start) return Response.json(result);
      const { run, task } = await confirmStart(result.run, result.start.taskId, result.start.token);
      return Response.json({ ...result, run, start: task ? { ...result.start, task } : undefined });
    }
    let run: RunRecord;
    if ('used' in data) store.countLast(data.id, data.taskId, data.token, data.used);
    if (data.action === 'finish') run = await decideTask(store, data.id, data.taskId, data.token, data, request.signal);
    else if (data.action === 'error') run = store.settle(data.id, data.taskId, data.token, { outcome: 'error', reason: data.reason, retry: data.retry, actions: data.actions });
    else if (data.action === 'defer') run = store.defer(data.id, data.taskId, data.token, data.approval);
    else if (data.action === 'decide') run = store.decideDeferred(data.id, data.taskId, data.allow);
    else if (data.action === 'review') run = store.review(data.id, data.taskId, data.accept);
    else if (data.action === 'pause') run = store.pause(data.id);
    else if (data.action === 'stop') run = store.stop(data.id);
    else {
      const before = store.get(data.id);
      if (before.storage !== activeStorageMode()) return fail('The tasks of this run are in another storage provider than the one chosen now. Stop it and start a new run.', 409);
      run = store.resume(data.id, data.action === 'auto-resume');
    }
    const changed = 'taskId' in data ? [data.taskId] : isActiveRun(run.status) ? [] : run.items.filter((item) => item.status === 'cancelled').map((item) => item.taskId);
    let warning = '';
    for (const taskId of changed) await syncTask(run, taskId).catch((error: Error) => { warning = `The board was not updated: ${error.message}`; });
    return Response.json({ run, warning });
  } catch (error) {
    if (request.signal.aborted) return fail('Stopped.', 499);
    const status = error instanceof ProviderCallError || error instanceof FileAccessError ? error.status : storageErrorStatus(error);
    return fail(error instanceof Error ? error.message : String(error), status || 500);
  }
}
