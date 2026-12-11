'use client';

import { useEffect, useState } from 'react';

type UpdateInfo = { version: string };

type DesktopBridge = {
  onUpdate?: (callback: (info: UpdateInfo) => void) => () => void;
  installUpdate?: () => Promise<void>;
};

export function UpdateNotice() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const desktop = (window as Window & { vibeforgeDesktop?: DesktopBridge }).vibeforgeDesktop;
    if (!desktop?.onUpdate) return;
    return desktop.onUpdate((next) => setInfo(next));
  }, []);

  if (!info) return null;

  return (
    <div className="pointer-events-none absolute bottom-4 right-4 z-[80] flex justify-end">
      <div className="pointer-events-auto w-[320px] rounded-xl border border-white/10 bg-[#1c1c1c] p-4 text-[#e8e8e8] shadow-2xl">
        <p className="text-[13px] font-medium">Update available</p>
        <p className="mt-1 text-[13px] leading-5 text-[#b5b5b5]">
          VibeForge {info.version} is ready. Restart downloads the installer and quits this window so you can replace the app.
        </p>
        <div className="mt-3 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => setInfo(null)}
            className="rounded-md px-3 py-1.5 text-[13px] text-[#d0d0d0] hover:bg-white/10"
          >
            Later
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              const desktop = (window as Window & { vibeforgeDesktop?: DesktopBridge }).vibeforgeDesktop;
              setBusy(true);
              void desktop?.installUpdate?.().finally(() => setBusy(false));
            }}
            className="rounded-md bg-white px-3 py-1.5 text-[13px] font-medium text-black disabled:opacity-60"
          >
            {busy ? 'Downloading…' : 'Restart to update'}
          </button>
        </div>
      </div>
    </div>
  );
}
