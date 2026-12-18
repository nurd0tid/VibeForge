import { createTerminal, terminalAction, terminalStream } from '@/lib/remote/terminal';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { z } from 'zod';

const cols = z.number().int().min(2).max(500).default(100);
const rows = z.number().int().min(2).max(300).default(28);
const input = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('open'), cwd: z.string().max(4096).optional(), vpsId: z.uuid().optional(), cols, rows,
    docker: z.object({ endpoint: z.string().max(4096), container: z.string().max(64), shell: z.string().max(32) }).optional(),
  }),
  z.object({ action: z.enum(['write', 'resize', 'close']), id: z.uuid(), data: z.string().max(65536).optional(), cols, rows }),
]);

export async function GET(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  const id = new URL(request.url).searchParams.get('id') || '';
  const body = terminalStream(id, request.signal);
  if (!body) return Response.json({ error: 'This terminal session expired.' }, { status: 404 });
  return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } });
}

export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Invalid terminal request.' }, { status: 400 });
  const data = parsed.data;
  try {
    if (data.action === 'open') return Response.json({ id: await createTerminal(data, request.signal) });
    if (!terminalAction(data.id, data.action, data)) return Response.json({ error: 'This terminal session expired.' }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'Could not open the terminal.' }, { status: 400 });
  }
}
