import { z } from 'zod';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { FileAccessError, projectRoot } from '@/lib/workspace-file-access';
import { replaceInFiles, SearchError, searchWorkspace, undoReplace, type SearchSummary } from '@/lib/workspace-search';

// Workspace search and replace (Code Workspace, Search view). Search streams NDJSON: one line per file with matches,
// then a summary. Replace writes only the files and matches shown in the preview, and can be undone.
const flags = { matchCase: z.boolean().default(false), wholeWord: z.boolean().default(false), regex: z.boolean().default(false), preserveCase: z.boolean().default(false) };
const root = z.string().min(1).max(4096);
const query = z.string().min(1).max(2000);
const input = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('search'), path: root, query, replace: z.string().max(10000).optional(), include: z.string().max(2000).default(''), exclude: z.string().max(2000).default(''),
    useExcludeSettings: z.boolean().default(true), files: z.array(z.string().max(4096)).max(500).nullable().default(null),
    buffers: z.record(z.string().max(4096), z.string().max(4 * 1024 * 1024)).default({}), ...flags,
  }),
  z.object({
    action: z.literal('replace'), path: root, query, replace: z.string().max(10000), ...flags,
    files: z.array(z.object({ file: z.string().max(4096), hash: z.string().max(64), skip: z.array(z.number().int().min(0)).max(10000).optional() })).min(1).max(5000),
  }),
  z.object({ action: z.literal('undo'), path: root, id: z.string().max(80) }),
]);

function failure(error: unknown) {
  if (error instanceof FileAccessError) return Response.json({ error: error.message }, { status: error.status });
  if (error instanceof SearchError) return Response.json({ error: error.message }, { status: 400 });
  return Response.json({ error: error instanceof Error ? error.message : 'Search failed.' }, { status: 500 });
}

export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Enter a search query for an open project folder.' }, { status: 400 });
  const data = parsed.data;
  try {
    const real = await projectRoot(data.path);
    // Results use the folder spelling the client opened (it may be a link, such as /tmp on macOS).
    const client = data.path.replace(/[\\/]+$/, '');
    const toReal = (file: string) => (file.startsWith(client) ? real + file.slice(client.length) : file);
    const toClient = (file: string) => (file.startsWith(real) ? client + file.slice(real.length) : file);
    if (data.action === 'undo') {
      const result = await undoReplace(real, data.id);
      return Response.json({ restored: result.restored.map(toClient), changed: result.changed.map(toClient) });
    }
    if (data.action === 'replace') {
      const result = await replaceInFiles(real, data, data.files.map((item) => ({ ...item, file: toReal(item.file) })));
      return Response.json({ undoId: result.undoId, outcomes: result.outcomes.map((item) => ({ ...item, file: toClient(item.file) })) });
    }
    const buffers = Object.fromEntries(Object.entries(data.buffers).map(([file, text]) => [toReal(file), text]));
    const generator = searchWorkspace(real, { ...data, files: data.files?.map(toReal) ?? null, buffers }, undefined, request.signal);
    // Validate the expression before the stream starts, so a bad pattern is a plain 400.
    const first = await generator.next();
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        const write = (value: unknown) => controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
        try {
          let next = first;
          while (!next.done) {
            write({ type: 'file', ...next.value, file: toClient(next.value.file) });
            next = await generator.next();
          }
          write({ type: 'done', ...(next.value as SearchSummary) });
        } catch (error) {
          if (!request.signal.aborted) write({ type: 'error', error: error instanceof Error ? error.message : 'Search failed.' });
        } finally {
          try { controller.close(); } catch { /* the client went away */ }
        }
      },
      cancel() { void generator.return({ files: 0, matches: 0, searched: 0, truncated: true, durationMs: 0 }); },
    });
    return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store, no-transform' } });
  } catch (error) {
    return failure(error);
  }
}
