import { z } from 'zod';
import { describeDatabaseObject, databaseObjects, databaseObjectTypes, listDatabaseSchemas, runDatabaseQuery, testDatabaseConnection } from '@/lib/remote/database';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { getProfile, testDatabaseProfile } from '@/lib/remote/profiles';

const name = z.string().min(1).max(255);
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('test'), profile: z.unknown() }),
  z.object({ action: z.literal('connect'), id: z.uuid() }),
  z.object({ action: z.literal('objects'), id: z.uuid(), schema: name }),
  z.object({
    action: z.literal('describe'), id: z.uuid(), schema: name, name,
    type: z.enum(databaseObjectTypes), key: z.string().regex(/^\d+$/).optional(),
  }),
  z.object({ action: z.literal('query'), id: z.uuid(), sql: z.string().trim().min(1).max(65536) }),
]);

export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: 'Invalid database request.' }, { status: 400 });
  const data = input.data;
  try {
    if (data.action === 'test') return Response.json(await testDatabaseConnection(testDatabaseProfile(data.profile), request.signal));
    const profile = getProfile('database', data.id);
    switch (data.action) {
      case 'connect': return Response.json(await listDatabaseSchemas(profile, request.signal));
      case 'objects': return Response.json(await databaseObjects(profile, data.schema, request.signal));
      case 'describe': return Response.json(await describeDatabaseObject(profile, data, request.signal));
      case 'query': return Response.json(await runDatabaseQuery(profile, data.sql, request.signal));
    }
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'Database operation failed.' }, { status: 400 });
  }
}
