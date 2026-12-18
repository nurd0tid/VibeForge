// "Worked for 1m 5s" under an agent turn: a tiny external store, so the elapsed time is measured where the run starts
// and stops (in an effect) and read during render through useSyncExternalStore, without setState inside effects.

export type WorkedTimer = {
  subscribe(listener: () => void): () => void;
  getSnapshot(): string;
  /** The run state changed: start timing, or stop and publish the label. */
  running(isRunning: boolean, now?: number): void;
};

export function formatWorked(ms: number) {
  const seconds = Math.max(1, Math.round(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return minutes > 0 ? `Worked for ${minutes}m ${rest}s` : `Worked for ${rest}s`;
}

export function createWorkedTimer(): WorkedTimer {
  const listeners = new Set<() => void>();
  let startedAt: number | null = null;
  let label = '';
  const publish = (next: string) => { if (next !== label) { label = next; for (const listener of listeners) listener(); } };
  return {
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSnapshot: () => label,
    running(isRunning, now = Date.now()) {
      if (isRunning) {
        startedAt ??= now;
        publish('');
        return;
      }
      if (startedAt === null) return;
      const elapsed = now - startedAt;
      startedAt = null;
      publish(formatWorked(elapsed));
    },
  };
}
