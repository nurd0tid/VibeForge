import type { Method } from './collections';
import type { SendPayload } from '@/lib/api-workbench-model';

export type RequestField = { name: string; value: string; enabled: boolean };
export type BodyType = 'none' | 'json' | 'text';
/** The original single-request shape, still used by the Flutter Builder API panel. */
export type RequestDraft = {
  method: Method;
  url: string;
  headers: RequestField[];
  query: RequestField[];
  bodyType: BodyType;
  body: string;
};
export type ResponsePreview = {
  status: number;
  statusText: string;
  durationMs: number;
  bytes: number;
  truncated: boolean;
  binary: boolean;
  headers: { name: string; value: string }[];
  preview: string;
};
export type SecretStorage = 'encrypted' | 'session';
type Result<T> = { data: T } | { error: string };
export type SocketEvent = {
  seq: number; at: number; direction: 'sent' | 'received' | 'system'; kind: 'text' | 'binary' | 'info' | 'error';
  data: string; bytes?: number; truncated?: boolean;
};
export type SocketPoll = {
  state: 'connecting' | 'open' | 'closing' | 'closed'; protocol: string; extensions: string; error: string;
  closeCode: number | null; closeReason: string; wasClean: boolean; seq: number; dropped: number; events: SocketEvent[];
};
type SecretScope = { environmentId: string | null; secretRefs: { name: string; id: string }[] };
export type SocketConnectPayload = SecretScope & {
  action: 'ws-connect'; id: string; url: string; timeoutMs: number; protocols: string[];
  headers: { name: string; value: string; enabled: boolean }[]; auth: SendPayload['auth'];
};
type Bridge = {
  apiWorkbench: {
    (payload: RequestDraft & { action: 'send'; id: string }): Promise<Result<ResponsePreview>>;
    (payload: Omit<SendPayload, 'unresolved'> & { action: 'send'; id: string }): Promise<Result<ResponsePreview>>;
    (payload: { action: 'cancel'; id: string }): Promise<Result<boolean>>;
    (payload: { action: 'load-state' }): Promise<Result<{ state: string | null; secretStorage: SecretStorage; secrets: string[] }>>;
    (payload: { action: 'save-state'; state: string }): Promise<Result<boolean>>;
    (payload: { action: 'set-secret'; environmentId: string; variableId: string; value: string | null }): Promise<Result<SecretStorage>>;
    (payload: { action: 'remove-environment'; environmentId: string }): Promise<Result<boolean>>;
    (payload: { action: 'export-file'; defaultName: string; content: string }): Promise<Result<string | null>>;
    (payload: SocketConnectPayload): Promise<Result<{ protocol: string; extensions: string }>>;
    (payload: SecretScope & { action: 'ws-send'; id: string; data: string }): Promise<Result<number>>;
    (payload: { action: 'ws-poll'; id: string; after: number }): Promise<Result<SocketPoll>>;
    (payload: { action: 'ws-disconnect'; id: string; code?: number; reason?: string }): Promise<Result<boolean>>;
  };
};

export function apiBridge() {
  return (window as Window & { vibeforgeDesktop?: Partial<Bridge> }).vibeforgeDesktop?.apiWorkbench;
}
