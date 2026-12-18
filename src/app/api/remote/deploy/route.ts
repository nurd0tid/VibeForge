import { z } from 'zod';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { ciStatus, dispatchWorkflow } from '@/lib/remote/ci';
import { inspectRelease } from '@/lib/remote/release-prep';
import { artifacts, build, cancelJob, deploy, getTarget, history, jobStatus, listReleases, listTargets, removeTarget, rollback, saveTarget } from '@/lib/remote/deploy';

const confirmation = { destination: z.string().max(2048), checksum: z.string().regex(/^[0-9a-f]{64}$/).optional(), typedName: z.string().max(80).optional() };
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }),
  z.object({ action: z.literal('save'), target: z.unknown() }),
  z.object({ action: z.literal('remove'), id: z.uuid() }),
  z.object({ action: z.literal('releases'), id: z.uuid() }),
  z.object({ action: z.literal('history'), id: z.uuid() }),
  z.object({ action: z.literal('build'), id: z.uuid() }),
  z.object({ action: z.literal('artifacts'), id: z.uuid() }),
  z.object({ action: z.literal('deploy'), id: z.uuid(), artifact: z.string().max(64), ...confirmation }),
  z.object({ action: z.literal('inspect'), folder: z.string().min(1).max(4096) }),
  z.object({ action: z.literal('ci'), id: z.uuid() }),
  z.object({ action: z.literal('ci-dispatch'), id: z.uuid(), workflow: z.number().int().positive(), ref: z.string().min(1).max(255), confirmed: z.string().max(1024) }),
  z.object({ action: z.literal('rollback'), id: z.uuid(), release: z.string().max(64), ...confirmation }),
  z.object({ action: z.literal('status'), job: z.uuid() }),
  z.object({ action: z.literal('cancel'), job: z.uuid() }),
]);

export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: 'Invalid deployment request.' }, { status: 400 });
  const data = input.data;
  try {
    switch (data.action) {
      case 'list': return Response.json({ targets: listTargets() });
      case 'save': return Response.json({ target: saveTarget(data.target) });
      case 'remove': await removeTarget(data.id); return Response.json({ ok: true });
      case 'releases': return Response.json(await listReleases(getTarget(data.id), request.signal));
      case 'history': return Response.json({ history: history(data.id) });
      case 'build': return Response.json({ job: build(getTarget(data.id)) });
      case 'artifacts': return Response.json({ artifacts: (await artifacts().list(data.id)).map(({ files, ...manifest }) => ({ ...manifest, files: files.length })) });
      case 'deploy': return Response.json({ job: await deploy(getTarget(data.id), data.artifact, data) });
      case 'inspect': return Response.json({ release: await inspectRelease(data.folder) });
      case 'ci': return Response.json(await ciStatus(getTarget(data.id).projectFolder, request.signal));
      case 'ci-dispatch': return Response.json(await dispatchWorkflow(getTarget(data.id).projectFolder, data, request.signal));
      case 'rollback': return Response.json({ job: rollback(getTarget(data.id), data.release, data) });
      case 'status': return Response.json({ job: jobStatus(data.job) });
      case 'cancel': return Response.json({ job: cancelJob(data.job) });
    }
  } catch (error) {
    const message = error instanceof z.ZodError ? error.issues.map((issue) => issue.message).join(' ') : error instanceof Error ? error.message : 'The deployment request failed.';
    return Response.json({ error: message }, { status: 400 });
  }
}
