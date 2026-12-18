'use client';

import { createElement, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { describeLoadError } from '@/lib/browser-load-error';
import type { BrowserLoadError } from '@/lib/browser-load-error';

type Webview = HTMLElement & { loadURL(url: string): Promise<void> };
type FailEvent = Event & { errorCode: number; validatedURL: string; isMainFrame: boolean };

/** The desktop page view. A page that cannot load gets an explanation and a retry instead of a blank area (XWB-0010). */
function DesktopPage({ url }: { url: string }) {
  const ref = useRef<Webview>(null);
  const [failure, setFailure] = useState<(BrowserLoadError & { url: string }) | null>(null);

  useEffect(() => {
    const view = ref.current;
    if (!view) return;
    const failed = (event: Event) => {
      const { errorCode, validatedURL, isMainFrame } = event as FailEvent;
      if (!isMainFrame) return;
      const reason = describeLoadError(errorCode, validatedURL, navigator.onLine);
      if (reason) setFailure({ ...reason, url: validatedURL });
    };
    const started = (event: Event) => {
      const { isMainFrame, isInPlace } = event as Event & { isMainFrame: boolean; isInPlace: boolean };
      if (isMainFrame && !isInPlace) setFailure(null);
    };
    view.addEventListener('did-fail-load', failed);
    view.addEventListener('did-start-navigation', started);
    return () => {
      view.removeEventListener('did-fail-load', failed);
      view.removeEventListener('did-start-navigation', started);
    };
  }, []);

  return (
    <div className="relative flex min-h-0 min-w-0 w-full flex-1">
      {createElement('webview', {
        ref,
        src: url,
        partition: 'persist:vibeforge-preview',
        className: 'min-h-0 min-w-0 w-full flex-1 bg-ws-ink',
        style: { flex: 1, width: '100%', height: '100%' },
      })}
      {failure && (
        <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-2 overflow-auto bg-background px-6 text-center">
          <p className="text-sm font-medium text-foreground">{failure.title}</p>
          <p className="max-w-md text-[13px] text-muted-foreground">{failure.detail}</p>
          {/* A failed retry is reported by did-fail-load, so its rejection needs no handling here. */}
          <Button size="sm" variant="outline" className="mt-2" onClick={() => void ref.current?.loadURL(failure.url).catch(() => {})}>Try again</Button>
        </div>
      )}
    </div>
  );
}

export function WorkspaceBrowser({ url }: { url: string }) {
  if (!url) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-center text-[13px] text-[var(--ws-9a9a9a)]">
        Type an address above and press Return. The page opens here.
      </div>
    );
  }
  const desktop = typeof window !== 'undefined' && 'vibeforgeDesktop' in window;
  if (desktop) return <DesktopPage url={url} />;
  return <iframe title="Workspace browser" src={url} className="min-h-0 min-w-0 w-full flex-1 bg-ws-ink" />;
}
