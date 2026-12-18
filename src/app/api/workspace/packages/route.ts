import path from 'node:path';
import { z } from 'zod';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { applyChange, detectManager, previewChange } from '@/lib/package-changes';

const folder = z.string().max(4096).refine(path.isAbsolute);
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('detect'), project: folder }),
  z.object({
    action: z.literal('preview'), project: folder,
    change: z.object({ op: z.enum(['add', 'remove', 'upgrade']), name: z.string().max(220).optional(), version: z.string().max(520).optional(), dev: z.boolean().optional() }),
  }),
  z.object({ action: z.literal('apply'), id: z.uuid(), allowMajor: z.boolean().optional() }),
]);

export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: 'Invalid package request.' }, { status: 400 });
  const data = input.data;
  try {
    if (data.action === 'detect') return Response.json({ manager: await detectManager(data.project) });
    if (data.action === 'preview') return Response.json({ preview: await previewChange(data.project, { ...data.change, name: data.change.name?.trim() || undefined, version: data.change.version?.trim() || undefined }, request.signal) });
    return Response.json(await applyChange(data.id, { allowMajor: data.allowMajor }));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'The package change failed.' }, { status: 400 });
  }
}
