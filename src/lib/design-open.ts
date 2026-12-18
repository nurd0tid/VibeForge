import { create } from 'zustand';
import type { DesignLocation, DesignRef } from '../features/design/client';

/** A design to open in Design Studio, optionally on a page and with a layer selected. */
export type OpenDesignRequest = DesignRef & { pageId?: string; layerId?: string };
export type OpenDesignResult =
  | { status: 'opened'; name: string; pageId: string }
  /** The user chose to keep working on the design that was open. */
  | { status: 'declined' }
  /** Another request to open a design came first. */
  | { status: 'replaced' };

export type PendingOpen = { request: OpenDesignRequest; settle: (result: OpenDesignResult) => void; fail: (error: Error) => void };
type OpenState = {
  /** The design open in Design Studio now, or null while the page is closed or shows its home. */
  current: DesignRef | null;
  /** Design Studio is on screen and takes requests. */
  ready: boolean;
  pending?: PendingOpen;
  /** The request waits for the user to say whether unfinished work may be left. */
  asking: boolean;
};
export const useDesignOpen = create<OpenState>()(() => ({ current: null, ready: false, asking: false }));

/** How long Design Studio may take to appear after `navigate`. */
const SHOW_MS = 30_000;

/**
 * Open a design from anywhere in the app. Resolves when the design is on screen, or when the user keeps the open one.
 * Rejects when the design cannot be opened (the design that was open stays) or when `signal` is aborted.
 * Unfinished work in the open design is never left without asking, so this may wait for an answer: see `asking`.
 */
export function openDesign(request: OpenDesignRequest, options: { navigate?: (route: string) => void; signal?: AbortSignal; showWithin?: number } = {}): Promise<OpenDesignResult> {
  const { navigate, signal, showWithin = SHOW_MS } = options;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const done = () => {
      clearTimeout(timer);
      stopWatching();
      signal?.removeEventListener('abort', abort);
      if (useDesignOpen.getState().pending === pending) useDesignOpen.setState({ pending: undefined, asking: false });
    };
    const pending: PendingOpen = {
      request,
      settle: (result) => { done(); resolve(result); },
      fail: (error) => { done(); reject(error); },
    };
    const abort = () => pending.fail(signal!.reason);
    const shown = useDesignOpen.getState().ready;
    const timer = shown ? undefined : setTimeout(() => pending.fail(new Error('Design Studio did not open.')), showWithin);
    const stopWatching = useDesignOpen.subscribe((state) => { if (state.ready) clearTimeout(timer); });
    signal?.addEventListener('abort', abort);
    useDesignOpen.getState().pending?.settle({ status: 'replaced' });
    useDesignOpen.setState({ pending, asking: false });
    if (!shown) navigate?.('/design');
  });
}

/**
 * The link form: `/design?open=<id>&in=drafts` or `&in=project` (the open project folder), with optional `page` and `layer`.
 * A design kept as a file elsewhere has no link, because its path does not belong in an address; use `openDesign`.
 */
export function designLink(request: OpenDesignRequest): string | undefined {
  if (request.location.kind === 'file') return undefined;
  const query = new URLSearchParams({ open: request.id, in: request.location.kind === 'project' ? 'project' : 'drafts' });
  if (request.pageId) query.set('page', request.pageId);
  if (request.layerId) query.set('layer', request.layerId);
  return `/design?${query}`;
}

/** What a link asks for: nothing, a design, or the reason it cannot be opened. */
export function requestFromLink(params: Pick<URLSearchParams, 'get'>, projectPath?: string): OpenDesignRequest | { problem: string } | undefined {
  const id = params.get('open');
  if (!id) return undefined;
  const source = params.get('in') ?? 'drafts';
  let location: DesignLocation;
  if (source === 'drafts') location = { kind: 'library' };
  else if (source === 'project' && projectPath) location = { kind: 'project', path: projectPath };
  else return { problem: source === 'project' ? 'Open the project this design belongs to, then use the link again.' : 'This link does not name a design.' };
  const pageId = params.get('page') ?? undefined;
  const layerId = params.get('layer') ?? undefined;
  return { location, id, ...(pageId ? { pageId } : {}), ...(layerId ? { layerId } : {}) };
}
