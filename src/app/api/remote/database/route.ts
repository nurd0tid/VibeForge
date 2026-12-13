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
    return Response.json({ error: explainDatabaseError(error) }, { status: 400 });
  }
}

function explainDatabaseError(error: unknown) {
  const message = error instanceof Error ? error.message : 'Database operation failed.';
  if (/password authentication failed|28P01|Access denied for user/i.test(message)) return 'The database rejected the username or password.';
  if (/ECONNREFUSED/i.test(message)) return 'The database refused the connection. The VPS can be up while PostgreSQL or MySQL is not listening on the saved host and port.';
  if (/timeout|aborted|ETIMEDOUT/i.test(message)) return 'The database did not answer in time. Check that it accepts connections on the saved host and port.';
  if (/ECONNRESET|terminated unexpectedly/i.test(message)) return 'The database closed the connection. Check the host, port, and whether it allows this login.';
  return message;
}
