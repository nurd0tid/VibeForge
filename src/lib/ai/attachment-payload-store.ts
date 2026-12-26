import type { ChatAttachment } from './attachments.ts';
import type { KeptMessage } from '../agent-history.ts';

const DATABASE = 'vibeforge-agent-attachment-payloads';
const STORE = 'payloads';
const VERSION = 1;

type AttachmentPayload = Pick<ChatAttachment, 'id'> & Pick<ChatAttachment, 'data' | 'text'>;

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB is unavailable.'));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open local attachment storage.'));
    request.onblocked = () => reject(new Error('Local attachment storage is blocked by another VibeForge window.'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('Local attachment storage transaction was aborted.'));
    transaction.onerror = () => reject(transaction.error ?? new Error('Local attachment storage transaction failed.'));
  });
}

function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not read local attachment data.'));
  });
}

/** Persist bytes/text the user explicitly sent, outside localStorage's small JSON quota. */
export async function persistAttachmentPayloads(attachments: readonly ChatAttachment[]): Promise<void> {
  const payloads: AttachmentPayload[] = attachments
    .filter((attachment) => attachment.data !== undefined || attachment.text !== undefined)
    .map(({ id, data, text }) => ({ id, ...(data !== undefined ? { data } : {}), ...(text !== undefined ? { text } : {}) }));
  if (!payloads.length) return;
  const database = await openDatabase();
  try {
    const transaction = database.transaction(STORE, 'readwrite');
    const done = transactionDone(transaction);
    const store = transaction.objectStore(STORE);
    for (const payload of payloads) store.put(payload);
    await done;
  } finally {
    database.close();
  }
}

/** Restore attachment payloads after AgentDock rehydrates its lightweight localStorage transcript. */
export async function restoreAttachmentPayloads(messages: readonly KeptMessage[]): Promise<KeptMessage[]> {
  const needed = [...new Set(messages.flatMap((message) => message.attachments ?? [])
    .filter((attachment) => attachment.data === undefined && attachment.text === undefined).map((attachment) => attachment.id))];
  if (!needed.length || typeof indexedDB === 'undefined') return [...messages];
  let database: IDBDatabase;
  try { database = await openDatabase(); } catch { return [...messages]; }
  try {
    const transaction = database.transaction(STORE, 'readonly');
    const done = transactionDone(transaction);
    const store = transaction.objectStore(STORE);
    const values = await Promise.all(needed.map((id) => requestValue(store.get(id) as IDBRequest<AttachmentPayload | undefined>)));
    await done;
    const payloadById = new Map(values.filter((item): item is AttachmentPayload => Boolean(item)).map((item) => [item.id, item]));
    return messages.map((message) => message.attachments ? {
      ...message,
      attachments: message.attachments.map((attachment) => {
        const payload = payloadById.get(attachment.id);
        return payload ? { ...attachment, ...(payload.data !== undefined ? { data: payload.data } : {}), ...(payload.text !== undefined ? { text: payload.text } : {}) } : attachment;
      }),
    } : message);
  } finally {
    database.close();
  }
}
