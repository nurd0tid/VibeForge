'use client';

import { useEffect, useState } from 'react';

export function DesktopTitlebar() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const mac = /Mac/.test(navigator.platform) || /Mac OS/.test(navigator.userAgent);
    const electron = navigator.userAgent.includes('Electron');
    setVisible(mac && electron);
  }, []);

  if (!visible) return null;

  return (
    <div
      className="h-11 shrink-0 bg-[#141414]"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    />
  );
}
