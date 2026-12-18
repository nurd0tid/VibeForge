import { z } from 'zod';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { getProfile, listProfiles } from '@/lib/remote/profiles';
import { createRemoteEntry, deleteRemoteEntry, describeRemoteDelete, listRemoteFolder, MAX_REMOTE_DELETE, moveRemoteEntry, openRemoteProject, readRemoteText, renameRemoteEntry, searchRemoteText, writeRemoteText } from '@/lib/workspace-remote';

// Remote development in the Code Workspace (src/lib/workspace-remote.ts): open a folder on a saved VPS profile, list
// it, read a text file and save it back, create, rename, move and delete entries, search the text of its files. Profiles and their credentials stay on the server side; the workspace sends
// only the profile ID. The terminal uses /api/workspace/terminal/session with `vpsId`.
const id = z.uuid();
const remotePath = z.string().max(4096);
const name = z.string().min(1).max(255);
const input = z.discriminatedUnion('action', [
  z.object({ action: z.literal('profiles') }),
  z.object({ action: z.literal('open'), id, root: remotePath.min(1) }),
  z.object({ action: z.literal('list'), id, root: remotePath.min(1), path: remotePath.optional() }),
  z.object({ action: z.literal('read'), id, root: remotePath.min(1), path: remotePath.min(1) }),
  z.object({ action: z.literal('write'), id, root: remotePath.min(1), path: remotePath.min(1), content: z.string().max(4 * 1024 * 1024), expectedHash: z.string().regex(/^[a-f0-9]{64}$/).nullable() }),
  z.object({ action: z.literal('create'), id, root: remotePath.min(1), parent: remotePath, name, kind: z.enum(['file', 'directory']) }),
  z.object({ action: z.literal('rename'), id, root: remotePath.min(1), path: remotePath.min(1), name }),
  z.object({ action: z.literal('move'), id, root: remotePath.min(1), path: remotePath.min(1), folder: remotePath }),
  z.object({ action: z.literal('search'), id, root: remotePath.min(1), query: z.string().min(1).max(500), caseSensitive: z.boolean().optional(), regex: z.boolean().optional(), wholeWord: z.boolean().optional() }),
  // A delete is two requests: describe-delete counts what would go, and delete must repeat that count.
  z.object({ action: z.literal('describe-delete'), id, root: remotePath.min(1), path: remotePath.min(1) }),
  z.object({ action: z.literal('delete'), id, root: remotePath.min(1), path: remotePath.min(1), entries: z.number().int().min(1).max(MAX_REMOTE_DELETE) }),
]);

export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Invalid remote workspace request.' }, { status: 400 });
  const data = parsed.data;
  try {
    if (data.action === 'profiles') {
      const profiles = listProfiles().filter((profile) => profile.kind === 'vps').map((profile) => ({ id: profile.id, name: profile.name, host: profile.host, username: profile.username }));
      return Response.json({ profiles });
    }
    const profile = getProfile('vps', data.id);
    if (data.action === 'open') return Response.json(await openRemoteProject(profile, data.root, request.signal));
    if (data.action === 'list') return Response.json(await listRemoteFolder(profile, data.root, data.path ?? '', request.signal));
    if (data.action === 'read') return Response.json(await readRemoteText(profile, data.root, data.path, request.signal));
    if (data.action === 'create') return Response.json(await createRemoteEntry(profile, data.root, data.parent, data.name, data.kind, request.signal));
    if (data.action === 'rename') return Response.json(await renameRemoteEntry(profile, data.root, data.path, data.name, request.signal));
    if (data.action === 'move') return Response.json(await moveRemoteEntry(profile, data.root, data.path, data.folder, request.signal));
    if (data.action === 'search') return Response.json(await searchRemoteText(profile, data.root, data.query, data, request.signal));
    if (data.action === 'describe-delete') return Response.json(await describeRemoteDelete(profile, data.root, data.path, request.signal));
    if (data.action === 'delete') return Response.json(await deleteRemoteEntry(profile, data.root, data.path, data.entries, request.signal));
    return Response.json(await writeRemoteText(profile, data.root, data.path, data.content, data.expectedHash, request.signal));
  } catch (error) {
    const status = (error as { status?: number }).status === 409 ? 409 : 400;
    return Response.json({ error: error instanceof Error ? error.message : 'The remote request failed.' }, { status });
  }
}
