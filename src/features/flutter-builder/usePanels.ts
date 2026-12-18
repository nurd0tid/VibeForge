'use client';

// Which side panels the Builder shows. A panel folds away by itself when the canvas would get too narrow to work on;
// opening or closing one by hand wins over that and is remembered until the choice matches the automatic one again.
import { useCallback, useState } from 'react';
import { panelLayout, type PanelChoices, type PanelSide } from '@/lib/flutter-builder/panels';

const storageKey = 'vibeforge.flutterBuilder.panels';

function stored(): PanelChoices {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? '{}') as Record<string, unknown> | null;
    return Object.fromEntries((['left', 'right'] as const).filter((side) => typeof value?.[side] === 'boolean').map((side) => [side, value![side]]));
  } catch { return {}; }
}

export function usePanels() {
  const [room, setRoom] = useState(Infinity);
  const [choices, setChoices] = useState<PanelChoices>(stored);
  // A callback ref: the row appears only once the app has loaded.
  const row = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const measure = () => setRoom(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const layout = panelLayout(room, choices);
  const show = useCallback((side: PanelSide, open: boolean) => {
    setChoices((current) => {
      const next = { ...current };
      delete next[side];
      if (panelLayout(room, next)[side] !== open) next[side] = open;
      try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* the choice still applies until reload */ }
      return next;
    });
  }, [room]);
  return { row, ...layout, show };
}
