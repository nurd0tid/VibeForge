import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { getProfile } from '@/lib/remote/profiles';
import { normalizeRemotePath } from '@/lib/remote/remote-parse';
import { listRemoteDirectory, openRemoteDownload, readRemoteFile, uploadRemoteFile } from '@/lib/remote/sftp';

// A download runs through a plain link so the browser's own download manager streams it to disk. The link carries a
// single-use, 60-second token issued to the workbench, never a profile ID or credential.
type Ticket = { vpsId: string; path: string; expires: number };
const runtime = globalThis as typeof globalThis & { vibeForgeSftpTickets?: Map<string, Ticket> };
const tickets = runtime.vibeForgeSftpTickets ??= new Map<string, Ticket>();

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list'), id: z.uuid(), path: z.string().max(4096).optional() }),
  z.object({ action: z.literal('read'), id: z.uuid(), path: z.string().min(1).max(4096) }),
  z.object({ action: z.literal('download'), id: z.uuid(), path: z.string().min(1).max(4096) }),
]);

function failure(error: unknown, fallback: string) {
  const status = (error as { status?: number }).status === 409 ? 409 : 400;
  return Response.json({ error: error instanceof Error ? error.message : fallback }, { status });
}

export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: 'Invalid file request.' }, { status: 400 });
  const data = input.data;
  try {
    const profile = getProfile('vps', data.id);
    if (data.action === 'list') return Response.json(await listRemoteDirectory(profile, data.path, request.signal));
    if (data.action === 'read') return Response.json(await readRemoteFile(profile, data.path, request.signal));
    const now = Date.now();
    for (const [key, ticket] of tickets) if (ticket.expires < now) tickets.delete(key);
    if (tickets.size > 64) return Response.json({ error: 'Too many downloads are waiting to start.' }, { status: 429 });
    const token = randomBytes(24).toString('base64url');
    tickets.set(token, { vpsId: profile.id, path: normalizeRemotePath(data.path), expires: now + 60000 });
    return Response.json({ url: `/api/remote/sftp?ticket=${token}` });
  } catch (error) {
    return failure(error, 'The file request failed.');
  }
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const host = request.headers.get('host') ?? '';
  const local = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host) && request.headers.get('sec-fetch-site') !== 'cross-site';
  const token = url.searchParams.get('ticket') ?? '';
  const ticket = tickets.get(token);
  tickets.delete(token);
  if (!local || !ticket || ticket.expires < Date.now()) return localWorkbenchOnly();
  try {
    const file = await openRemoteDownload(getProfile('vps', ticket.vpsId), ticket.path, request.signal);
    const ascii = file.name.replace(/[^\x20-\x7e]|["\\]/g, '_');
    return new Response(file.stream, {
      headers: {
        'Content-Type': 'application/octet-stream', 'Content-Length': String(file.size), 'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    return new Response(error instanceof Error ? error.message : 'The download failed.', { status: 400, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}

/** Upload: the request body is the file itself, streamed to the server. Metadata travels in one JSON header. */
export async function PUT(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  try {
    const meta = JSON.parse(decodeURIComponent(request.headers.get('x-vibeforge-upload') ?? ''));
    if (!request.body) throw new Error('Choose a file to upload.');
    const result = await uploadRemoteFile(getProfile('vps', String(meta.id)), {
      directory: meta.directory, name: meta.name, overwrite: meta.overwrite === true,
    }, request.body, request.signal);
    return Response.json(result);
  } catch (error) {
    return failure(error, 'The upload failed.');
  }
}
