import { isLocalEndpoint } from './ai/protocol.ts';
import { getField, getFieldBool } from './nocodb-fields.ts';

/** Whom the design would be sent to. */
export type ConsentTarget = { id: string; name: string };
export type ConsentState = {
  allowed: Record<string, boolean>;
  /** The question on screen. `done` settles when it has been answered. */
  pending?: ConsentTarget & { earlier?: boolean; answer: (allowed: boolean) => void; done: Promise<unknown> };
};
type Store = { getState: () => ConsentState; setState: (change: (state: ConsentState) => Partial<ConsentState>) => void };
type Row = Record<string, unknown>;

/** The provider `id` (or the active one) when it is outside this computer; nothing when the design stays here. */
export function remoteTarget(rows: Row[] | undefined, id: string): ConsentTarget | undefined {
  const chosen = rows?.find((row) => String(row.Id) === id) ?? rows?.find((row) => getFieldBool(row, 'is_active', 'Is Active')) ?? rows?.[0];
  if (chosen && isLocalEndpoint(getField(chosen, 'base_url', 'Base URL') || undefined)) return undefined;
  return { id: chosen ? String(chosen.Id) : id, name: (chosen && getField(chosen, 'name', 'Name')) || 'the AI provider' };
}

/**
 * Ask whether `target` may receive the design, once per provider. Two runs can ask at the same time, about different
 * providers: the questions are shown one after the other, and each answer counts for its own provider only.
 * Stopping a run takes its question away, or its place in the queue, and answers no.
 */
export async function askConsent(store: Store, target: ConsentTarget, signal: AbortSignal, earlier = false): Promise<boolean> {
  for (let open; (open = store.getState().pending) && !signal.aborted;) {
    let stop = () => {};
    await Promise.race([open.done, new Promise<void>((resolve) => { stop = resolve; signal.addEventListener('abort', stop); })]);
    signal.removeEventListener('abort', stop);
  }
  if (store.getState().allowed[target.id]) return !signal.aborted;
  if (signal.aborted) return false;
  let settle: (value: boolean) => void = () => {};
  const done = new Promise<boolean>((resolve) => { settle = resolve; });
  const answer = (value: boolean) => {
    signal.removeEventListener('abort', stop);
    store.setState((state) => ({ pending: undefined, ...(value ? { allowed: { ...state.allowed, [target.id]: true } } : {}) }));
    settle(value);
  };
  const stop = () => answer(false);
  signal.addEventListener('abort', stop);
  store.setState(() => ({ pending: { ...target, earlier, answer, done } }));
  return done;
}
