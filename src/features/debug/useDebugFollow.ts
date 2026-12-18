'use client';

import { useEffect, useRef } from 'react';
import { stoppedLocation, useDebugStore } from './debug.store';

/**
 * Opens the file and line where the program stopped (breakpoint, step, pause, exception), once per stop, as the
 * editor follows execution. Mount it once in the workspace page.
 */
export function useDebugFollow(onOpen: (path: string, line: number, column?: number) => void) {
  const open = useRef(onOpen);
  useEffect(() => { open.current = onOpen; });
  useEffect(() => useDebugStore.subscribe((state, previous) => {
    if (state.frames === previous.frames || !state.frames.length || state.stopEpoch === followed.epoch) return;
    const location = stoppedLocation(state);
    if (!location) return;
    followed.epoch = state.stopEpoch;
    open.current(location.path, location.line, location.column);
  }), []);
}

const followed = { epoch: 0 };
