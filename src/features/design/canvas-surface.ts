'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { resetCanvases } from './paint';

/** How long a lost drawing surface may take to come back by itself, and how many losses a session puts up with. */
const patience = 1500;
const tolerated = 3;

/**
 * Keeps the design canvas alive when the graphics process drops its drawing surface. The design lives outside the
 * canvas, so nothing is lost: a restored surface is drawn again, and one that stays away, or keeps going away, is
 * replaced by a canvas drawn by the processor. `generation` is the canvas element's key, `restored` a redraw signal.
 */
export function useCanvasSurface(canvas: RefObject<HTMLCanvasElement | null>) {
  const [surface, setSurface] = useState<{ generation: number; mode: 'gpu' | 'software'; lost: boolean; restored: number }>({ generation: 0, mode: 'gpu', lost: false, restored: 0 });
  const losses = useRef(0);
  const focused = useRef(false);
  const replace = useCallback((mode: 'gpu' | 'software') => {
    focused.current = document.activeElement?.getAttribute('aria-label') === 'Design canvas';
    if (mode === 'gpu') losses.current = 0;
    resetCanvases(mode === 'software');
    setSurface((current) => ({ generation: current.generation + 1, mode, lost: false, restored: current.restored + 1 }));
  }, []);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    if (focused.current) element.focus({ preventScroll: true });
    focused.current = false;
    let waiting: ReturnType<typeof setTimeout> | undefined;
    const lost = () => {
      losses.current++;
      setSurface((current) => ({ ...current, lost: true }));
      clearTimeout(waiting);
      waiting = setTimeout(() => replace('software'), losses.current > tolerated ? 0 : patience);
    };
    const restored = () => {
      clearTimeout(waiting);
      if (losses.current > tolerated) return replace('software');
      resetCanvases(surface.mode === 'software');
      setSurface((current) => ({ ...current, lost: false, restored: current.restored + 1 }));
    };
    element.addEventListener('contextlost', lost);
    element.addEventListener('contextrestored', restored);
    return () => {
      clearTimeout(waiting);
      element.removeEventListener('contextlost', lost);
      element.removeEventListener('contextrestored', restored);
    };
  }, [canvas, replace, surface.generation, surface.mode]);

  return { ...surface, retry: () => replace('gpu') };
}
