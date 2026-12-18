import path from 'node:path';
import { z } from 'zod';
import { tokenFile } from '@/lib/github-token';
import { CONFIG_FILE } from '@/lib/local-config';
import { storeFile as deploymentsFile } from '@/lib/remote/deploy';
import { isLocalWorkbenchRequest } from '@/lib/remote/local-request';
import { profileFile } from '@/lib/remote/profiles';
import { secretBoxState } from '@/lib/secret-box';
import { affectedSecrets, resetSecrets } from '@/lib/secret-reset';

export const dynamic = 'force-dynamic';

function stores() {
  const local = (name: string) => path.join(/* turbopackIgnore: true */ process.cwd(), name);
  return [
    { label: 'Server and database connections', file: profileFile() },
    { label: 'AI providers', file: CONFIG_FILE },
    { label: 'Deployment build variables', file: deploymentsFile() },
    { label: 'MCP servers', file: process.env.VIBEFORGE_MCP_CONFIG_FILE || local('.vibeforge/mcp.json') },
    { label: 'GitHub', file: tokenFile },
    { label: 'NocoDB', file: process.env.VIBEFORGE_ENV_FILE || local('.env.local') },
  ];
}

/**
 * P0-SEC-0002: whether secrets saved by this server are encrypted, and while they are locked, the names of those that
 * cannot be read. Never returns a value or a path.
 */
export function GET() {
  const files = stores();
  const state = secretBoxState(files.map((store) => store.file));
  if (state !== 'locked') return Response.json({ state });
  try { return Response.json({ state, affected: affectedSecrets(files) }); } catch (error) { return Response.json({ state, problem: (error as Error).message }); }
}

const body = z.object({ action: z.literal('reset'), confirmed: z.array(z.object({ label: z.string().max(100), items: z.array(z.string().max(1000)).max(10000) })).max(20) });

/** Takes the unreadable values out of the stores after the user confirmed the list; every file is backed up first. */
export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return Response.json({ error: 'Not allowed.' }, { status: 403 });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Invalid request.' }, { status: 400 });
  try { return Response.json({ backups: resetSecrets(stores(), parsed.data.confirmed) }); } catch (error) { return Response.json({ error: (error as Error).message }, { status: 409 }); }
}
