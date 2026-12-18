'use client';

import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};
// A drag strip for the hidden macOS title bar, only in the desktop app (never during server rendering).
const isMacDesktop = () => (/Mac/.test(navigator.platform) || /Mac OS/.test(navigator.userAgent)) && navigator.userAgent.includes('Electron');

export function DesktopTitlebar() {
  const visible = useSyncExternalStore(subscribe, isMacDesktop, () => false);
  if (!visible) return null;

  return (
    <div
      className="h-11 shrink-0 border-b border-black/5 bg-[#f3f3f3] dark:border-transparent dark:bg-[#141414]"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    />
  );
}
