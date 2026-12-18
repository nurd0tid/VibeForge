import { z } from 'zod';
import {
  beginTransaction, cancelDatabaseRequest, describeDatabaseObject, databaseObjects, databaseObjectTypes, endTransaction, explainDatabaseQuery,
  importDatabaseRows, listDatabaseSchemas, releaseSession, runDatabaseQuery, testDatabaseConnection, writeDatabaseExport,
} from '@/lib/remote/database';
import { isLocalWorkbenchRequest, localWorkbenchOnly } from '@/lib/remote/local-request';
import { getProfile, testDatabaseProfile } from '@/lib/remote/profiles';
import { maxPageSize, toCsv, toJsonExport } from '@/lib/database-read-only';

const name = z.string().min(1).max(255);
const requestId = z.uuid().optional();
const sessionId = z.uuid();
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('test'), profile: z.unknown() }),
  z.object({ action: z.literal('connect'), id: z.uuid() }),
  z.object({ action: z.literal('objects'), id: z.uuid(), schema: name }),
  z.object({
    action: z.literal('describe'), id: z.uuid(), schema: name, name,
    type: z.enum(databaseObjectTypes), key: z.string().regex(/^\d+$/).optional(),
  }),
  z.object({
    action: z.literal('query'), id: z.uuid(), sql: z.string().trim().min(1).max(65536), requestId, sessionId: sessionId.optional(),
    page: z.number().int().min(0).max(10_000_000).optional(), pageSize: z.number().int().min(1).max(maxPageSize).optional(),
  }),
  z.object({ action: z.literal('explain'), id: z.uuid(), sql: z.string().trim().min(1).max(65536), requestId }),
  z.object({ action: z.literal('cancel'), requestId: z.uuid() }),
  z.object({ action: z.literal('begin'), id: z.uuid() }),
  z.object({ action: z.literal('commit'), id: z.uuid(), sessionId }),
  z.object({ action: z.literal('rollback'), id: z.uuid(), sessionId }),
  z.object({ action: z.literal('release'), sessionId }),
  z.object({
    action: z.literal('import'), id: z.uuid(), schema: name, table: name, columns: z.array(name).min(1).max(200),
    rows: z.array(z.array(z.string().max(1_000_000).nullable())).min(1).max(50000),
  }),
  z.object({
    action: z.literal('export'), folder: z.string().min(1).max(4096), fileName: z.string().min(1).max(200), format: z.enum(['csv', 'json']),
    columns: z.array(z.string().max(255)).max(2000), rows: z.array(z.record(z.string(), z.unknown())).max(maxPageSize * 10), overwrite: z.boolean().optional(),
  }),
]);

export async function POST(request: Request) {
  if (!isLocalWorkbenchRequest(request)) return localWorkbenchOnly();
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: 'Invalid database request.' }, { status: 400 });
  const data = input.data;
  try {
    switch (data.action) {
      case 'test': return Response.json(await testDatabaseConnection(testDatabaseProfile(data.profile), request.signal));
      case 'cancel': return Response.json(await cancelDatabaseRequest(data.requestId));
      case 'release': return Response.json(await releaseSession(data.sessionId));
      case 'export': {
        const content = data.format === 'csv' ? toCsv(data.columns, data.rows) : toJsonExport(data.columns, data.rows);
        return Response.json(await writeDatabaseExport(data.folder, data.fileName, content, data.overwrite === true));
      }
    }
    const profile = getProfile('database', data.id);
    switch (data.action) {
      case 'connect': return Response.json(await listDatabaseSchemas(profile, request.signal));
      case 'objects': return Response.json(await databaseObjects(profile, data.schema, request.signal));
      case 'describe': return Response.json(await describeDatabaseObject(profile, data, request.signal));
      case 'query': return Response.json(await runDatabaseQuery(profile, data.sql, request.signal, data));
      case 'explain': return Response.json(await explainDatabaseQuery(profile, data.sql, request.signal, data.requestId));
      case 'begin': return Response.json(await beginTransaction(profile, request.signal));
      case 'commit': return Response.json(await endTransaction(profile, data.sessionId, 'commit'));
      case 'rollback': return Response.json(await endTransaction(profile, data.sessionId, 'rollback'));
      case 'import': return Response.json(await importDatabaseRows(profile, data, data.columns, data.rows, request.signal));
    }
  } catch (error) {
    const code = (error as { code?: string }).code;
    return Response.json({ error: explainDatabaseError(error), ...(code === 'EEXIST' && { exists: true }) }, { status: code === 'EEXIST' ? 409 : 400 });
  }
}

function explainDatabaseError(error: unknown) {
  const message = error instanceof Error ? error.message : 'Database operation failed.';
  if (/password authentication failed|28P01|Access denied for user/i.test(message)) return 'The database rejected the username or password.';
  if (/self[- ]signed certificate|unable to verify the first certificate|unable to get local issuer|certificate has expired|UNABLE_TO_VERIFY_LEAF_SIGNATURE/i.test(message)) {
    return 'The database server certificate is not trusted. Paste the certificate authority that signed it into the profile’s CA field, or check that you are reaching the intended server.';
  }
  if (/does not support SSL/i.test(message)) return 'The server does not accept TLS connections. Turn TLS off only if the network path is private.';
  if (/ENOENT/.test(message) && /PGSQL|sock/i.test(message)) return 'No database is listening on that socket. Check the socket folder and that the server is running.';
  if (/EACCES/.test(message)) return 'Permission to open the database socket was denied. Check the socket’s permissions.';
  if (/ECONNREFUSED/i.test(message)) return 'The database refused the connection. Nothing accepts connections on the saved host and port, so check that the database server or its container is running.';
  if (/timeout|ETIMEDOUT/i.test(message)) return 'The database did not answer in time. Check that it accepts connections on the saved host and port.';
  if (/ECONNRESET|terminated unexpectedly/i.test(message)) return 'The database closed the connection. Check the host, port, and whether it allows this login.';
  return message;
}
