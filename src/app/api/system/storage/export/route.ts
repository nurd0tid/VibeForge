import { listRecords, storageErrorStatus, activeStorageMode } from '@/lib/nocodb';
import { MANAGEMENT_TABLES } from '@/lib/storage-tables';

export const dynamic = 'force-dynamic';

/**
 * Downloads every project-management record of the active provider as JSON, read a page at a time and streamed, so a
 * large store is never held in memory. Works for local storage and for NocoDB (a NocoDB → file export).
 */
export async function GET() {
  const mode = activeStorageMode();
  // Fail before streaming when the provider cannot be read, so the error reaches the user as an error.
  try { await listRecords('projects', { limit: 1 }); } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: storageErrorStatus(error) });
  }
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (text: string) => controller.enqueue(encoder.encode(text));
      try {
        write(`{"format":"vibeforge-management-export","version":1,"provider":${JSON.stringify(mode)},"exportedAt":${JSON.stringify(new Date().toISOString())},"tables":{`);
        for (const [index, table] of MANAGEMENT_TABLES.entries()) {
          write(`${index ? ',' : ''}${JSON.stringify(table)}:[`);
          let first = true;
          for (let offset = 0; ; offset += 200) {
            const page = await listRecords<Record<string, unknown>>(table, { limit: 200, offset });
            for (const record of page.list) { write(`${first ? '' : ','}${JSON.stringify(record)}`); first = false; }
            if (page.list.length < 200) break;
          }
          write(']');
        }
        write('}}');
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });
  const day = new Date().toISOString().slice(0, 10);
  return new Response(stream, { headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="vibeforge-${mode}-export-${day}.json"`, 'cache-control': 'no-store' } });
}
