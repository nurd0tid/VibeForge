// The Search view's streamed search as an external store: a request is debounced, cancels the one before it, and its
// NDJSON results are published as they arrive (at most every 100 ms). React reads it with useSyncExternalStore, so
// the view has no setState calls inside effects. Safe for the browser bundle.

export type SearchMatch = { offset: number; length: number; line: number; column: number; text: string; start: number; end: number; replacement?: string };
export type SearchFileResult = { file: string; hash: string; matches: SearchMatch[]; unsaved?: boolean };
export type SearchSummary = { files: number; matches: number; searched: number; truncated: boolean; durationMs: number };
export type SearchSnapshot = { results: SearchFileResult[]; summary: SearchSummary | null; message: string; busy: boolean; generation: number };

type Fetch = (input: string, init: RequestInit) => Promise<Response>;

const EMPTY: SearchSnapshot = { results: [], summary: null, message: '', busy: false, generation: 0 };

export function createSearchStream({ fetcher = (input, init) => fetch(input, init), debounceMs = 250, flushMs = 100, now = () => Date.now() }: {
  fetcher?: Fetch; debounceMs?: number; flushMs?: number; now?: () => number;
} = {}) {
  const listeners = new Set<() => void>();
  let snapshot = EMPTY;
  let controller: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const publish = (change: Partial<SearchSnapshot>) => {
    snapshot = { ...snapshot, ...change };
    for (const listener of listeners) listener();
  };
  const cancel = () => {
    controller?.abort();
    controller = null;
    if (timer) clearTimeout(timer);
    timer = null;
  };

  async function run(body: unknown, signal: AbortSignal) {
    try {
      const response = await fetcher('/api/workspace/search', {
        method: 'POST', signal, headers: { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' }, body: JSON.stringify(body),
      });
      if (!response.ok || !response.body) throw new Error((await response.json().catch(() => null))?.error || 'Search failed.');
      const found: SearchFileResult[] = [];
      publish({ results: [], summary: null, message: '', generation: snapshot.generation + 1 });
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      let flushed = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        let summary: SearchSummary | undefined;
        let message: string | undefined;
        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line) as { type: string } & Partial<SearchFileResult & SearchSummary & { error: string }>;
          if (event.type === 'file') found.push(event as SearchFileResult);
          else if (event.type === 'done') summary = event as SearchSummary;
          else if (event.type === 'error') message = event.error || 'Search failed.';
        }
        if (signal.aborted) return;
        if (summary || message !== undefined) publish({ ...(summary ? { summary } : {}), ...(message !== undefined ? { message } : {}) });
        if (now() - flushed > flushMs) { flushed = now(); publish({ results: [...found] }); }
      }
      if (!signal.aborted) publish({ results: [...found] });
    } catch (error) {
      if (!signal.aborted) publish({ results: [], message: error instanceof Error ? error.message : 'Search failed.' });
    } finally {
      if (!signal.aborted) publish({ busy: false });
    }
  }

  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSnapshot: () => snapshot,
    getServerSnapshot: () => EMPTY,
    /** Starts a search for `body` after the debounce, or clears the results when `body` is null. */
    request(body: unknown | null) {
      cancel();
      if (body === null) {
        if (snapshot.results.length || snapshot.summary || snapshot.message || snapshot.busy) publish({ results: [], summary: null, message: '', busy: false });
        return;
      }
      const current = new AbortController();
      controller = current;
      if (!snapshot.busy) publish({ busy: true });
      timer = setTimeout(() => { timer = null; void run(body, current.signal); }, debounceMs);
    },
    cancel,
  };
}

export type SearchStream = ReturnType<typeof createSearchStream>;
