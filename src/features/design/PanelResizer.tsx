'use client';

import type { KeyboardEvent, PointerEvent } from 'react';
import type { SideLimits } from '@/components/layout/SideResizer';

/** A drag handle on the left edge of the properties panel: the mirror of the side panel's handle. */
export function PanelResizer({ width, onChange, limits, label }: { width: number; onChange: (width: number) => void; limits: SideLimits; label: string }) {
  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const [origin, from] = [event.clientX, width];
    handle.focus();
    handle.setPointerCapture(event.pointerId);
    const move = (next: globalThis.PointerEvent) => onChange(from - next.clientX + origin);
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 64 : 16;
    const next = { ArrowLeft: width + step, ArrowRight: width - step, Home: limits.min, End: limits.max }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onChange(next);
  };
  return (
    <div role="separator" aria-orientation="vertical" aria-label={label} tabIndex={0} aria-valuemin={limits.min} aria-valuemax={limits.max} aria-valuenow={width}
      title="Drag to resize · double-click to reset" onPointerDown={start} onKeyDown={keys} onDoubleClick={() => onChange(limits.fallback)}
      className="absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:right-[3px] after:w-0.5 after:bg-transparent after:transition-colors hover:after:bg-primary/60 focus-visible:after:bg-primary" />
  );
}
