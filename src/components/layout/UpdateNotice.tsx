'use client';

import { useEffect, useState } from 'react';

type UpdateInfo = { version: string };
type Progress = { received: number; total: number };

type DesktopBridge = {
  onUpdate?: (callback: (info: UpdateInfo) => void) => () => void;
  onUpdateProgress?: (callback: (progress: Progress) => void) => () => void;
  installUpdate?: () => Promise<void>;
  updateLater?: () => void;
};

function desktopBridge() {
  return (window as Window & { vibeforgeDesktop?: DesktopBridge }).vibeforgeDesktop;
}

export function UpdateNotice() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Progress>({ received: 0, total: 0 });
  const [error, setError] = useState('');

  useEffect(() => {
    const desktop = desktopBridge();
    if (!desktop?.onUpdate) return;
    const stopUpdate = desktop.onUpdate((next) => {
      setInfo(next);
      setError('');
    });
    const stopProgress = desktop.onUpdateProgress?.((next) => setProgress(next));
    return () => {
      stopUpdate?.();
      stopProgress?.();
    };
  }, []);

  async function startDownload() {
    const desktop = desktopBridge();
    setBusy(true);
    setError('');
    setProgress({ received: 0, total: 0 });
    try {
      await desktop?.installUpdate?.();
    } catch (caught) {
      setBusy(false);
      setError(caught instanceof Error ? caught.message : 'The download did not finish.');
    }
  }

  if (!info) return null;

  if (busy || error) {
    const percent = progress.total > 0 ? Math.min(100, Math.round((progress.received / progress.total) * 100)) : 0;
    return (
      <div className="absolute inset-0 z-[90] flex items-center justify-center bg-background text-foreground">
        <div className="w-[min(440px,86vw)] text-center">
          <p className="text-[28px] font-semibold tracking-tight">VibeForge</p>
          <p className="mt-4 text-[16px] font-medium">{error ? 'The update did not finish' : `Downloading ${info.version}`}</p>
          <p className="mt-2 text-[13px] leading-5 text-muted-foreground">
            {error || 'The workspace is paused while the new installer downloads. It opens when the file is ready.'}
          </p>
          <div className="mt-6 h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-[width]"
              style={{ width: error ? '0%' : progress.total > 0 ? `${percent}%` : '35%' }}
            />
          </div>
          <p className="mt-3 text-[13px] text-muted-foreground">{error ? '' : progress.total > 0 ? `${percent}%` : 'Starting the download…'}</p>
          {error && (
            <div className="mt-5 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => { setError(''); desktopBridge()?.updateLater?.(); setInfo(null); }}
                className="rounded-md px-3 py-1.5 text-[13px] text-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                Later
              </button>
              <button
                type="button"
                onClick={() => { void startDownload(); }}
                className="rounded-md bg-primary px-3 py-1.5 text-[13px] font-medium text-primary-foreground outline-none hover:bg-primary/88 focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                Try again
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="pointer-events-none absolute bottom-4 right-4 z-[80] flex justify-end">
      <div className="pointer-events-auto w-[320px] rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-2xl">
        <p className="text-[13px] font-medium">Update available</p>
        <p className="mt-1 text-[13px] leading-5 text-muted-foreground">
          VibeForge {info.version} is ready. Update downloads it on this screen, then opens the installer.
        </p>
        <div className="mt-3 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => { desktopBridge()?.updateLater?.(); setInfo(null); }}
            className="rounded-md px-3 py-1.5 text-[13px] text-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Later
          </button>
          <button
            type="button"
            onClick={() => { void startDownload(); }}
            className="rounded-md bg-primary px-3 py-1.5 text-[13px] font-medium text-primary-foreground outline-none hover:bg-primary/88 focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Update
          </button>
        </div>
      </div>
    </div>
  );
}
