// Bounded per-document undo/redo history of whole canonical snapshots.
// A history is discarded when the file no longer matches what this session last saved.

function makeSnapshotHistory({ maxEntries = 100, maxBytes = 48 * 1024 * 1024, maxDocuments = 8 } = {}) {
  const histories = new Map();

  function trim(history) {
    while (history.undo.length > maxEntries || (history.bytes > maxBytes && history.undo.length + history.redo.length > 1)) {
      const dropped = history.undo.length ? history.undo.shift() : history.redo.shift();
      history.bytes -= dropped.length;
    }
  }

  return {
    /** The history for a key, reset if `current` is not the last known content. */
    get(key, current) {
      let history = histories.get(key);
      histories.delete(key);
      if (!history || history.current !== current) history = { undo: [], redo: [], bytes: 0, current };
      histories.set(key, history);
      while (histories.size > maxDocuments) histories.delete(histories.keys().next().value);
      return history;
    },
    /** Record a new edit: the previous content becomes undoable and redo is cleared. */
    edited(history, next) {
      history.undo.push(history.current);
      history.bytes += history.current.length;
      for (const snapshot of history.redo) history.bytes -= snapshot.length;
      history.redo = [];
      history.current = next;
      trim(history);
    },
    peek(history, direction) {
      return history[direction === 'undo' ? 'undo' : 'redo'].at(-1);
    },
    /** Commit an undo or redo after its restored content was saved. */
    moved(history, direction, next) {
      const [from, to] = direction === 'undo' ? ['undo', 'redo'] : ['redo', 'undo'];
      history.bytes -= history[from].pop().length;
      history[to].push(history.current);
      history.bytes += history.current.length;
      history.current = next;
      trim(history);
    },
    flags(history) {
      return { canUndo: Boolean(history?.undo.length), canRedo: Boolean(history?.redo.length) };
    },
  };
}

module.exports = { makeSnapshotHistory };
