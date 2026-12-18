'use client';

import { useSyncExternalStore, type KeyboardEvent, type PointerEvent } from 'react';

/** Limits for a resizable side panel, in px. */
export type SideLimits = { min: number; max: number; fallback: number };
export const builderSideLimits: SideLimits = { min: 256, max: 640, fallback: 304 };
export const designSideLimits: SideLimits = { min: 208, max: 560, fallback: 240 };

const listeners = new Set<() => void>();
const clamp = (value: number, limits: SideLimits) => Math.round(Math.min(limits.max, Math.max(limits.min, value)));

/** The width of a side panel, kept per device in localStorage under `key`, shared by every panel using that key. */
export function useSideWidth(key: string, limits: SideLimits): [number, (width: number) => void] {
  const storageKey = `vibeforge.sideWidth.${key}`;
  const width = useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => {
      const stored = Number(globalThis.localStorage?.getItem(storageKey));
      return Number.isFinite(stored) && stored > 0 ? clamp(stored, limits) : limits.fallback;
    },
    () => limits.fallback,
  );
  const write = (value: number) => {
    try { globalThis.localStorage?.setItem(storageKey, String(clamp(value, limits))); } catch { /* storage full or disabled: the width still applies until reload */ }
    for (const listener of listeners) listener();
  };
  return [width, write];
}

/** A drag handle on the panel's right edge; arrow keys resize it, Home/End jump to the limits, double-click resets. */
export function SideResizer({ width, onChange, limits, label = 'Resize side panel' }: { width: number; onChange: (width: number) => void; limits: SideLimits; label?: string }) {
  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const origin = event.clientX;
    const from = width;
    const handle = event.currentTarget;
    // preventDefault stops text selection during the drag, and also focus: focus it so the keyboard works next.
    handle.focus();
    handle.setPointerCapture(event.pointerId);
    const move = (next: globalThis.PointerEvent) => onChange(from + next.clientX - origin);
    // Keep the resize cursor and stop text selection while the pointer is over other panels during the drag.
    const body = document.body.style;
    const previous = { cursor: body.cursor, userSelect: body.userSelect };
    body.cursor = 'col-resize';
    body.userSelect = 'none';
    handle.dataset.resizing = '';
    const end = () => {
      handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', end); handle.removeEventListener('pointercancel', end);
      body.cursor = previous.cursor;
      body.userSelect = previous.userSelect;
      delete handle.dataset.resizing;
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 64 : 16;
    const next = event.key === 'ArrowLeft' ? width - step : event.key === 'ArrowRight' ? width + step
      : event.key === 'Home' ? limits.min : event.key === 'End' ? limits.max : undefined;
    if (next === undefined) return;
    event.preventDefault();
    onChange(next);
  };
  return (
    <div role="separator" aria-orientation="vertical" aria-label={label} tabIndex={0}
      aria-valuemin={limits.min} aria-valuemax={limits.max} aria-valuenow={width} title="Drag to resize · double-click to reset"
      onPointerDown={start} onKeyDown={keys} onDoubleClick={() => onChange(limits.fallback)}
      className="absolute inset-y-0 -right-1 z-20 w-2 cursor-col-resize outline-none after:absolute after:inset-y-0 after:left-[3px] after:w-0.5 after:bg-transparent after:transition-colors hover:after:bg-primary/60 focus-visible:after:bg-primary data-resizing:after:bg-primary" />
  );
}
