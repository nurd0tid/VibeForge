'use client';

import { createElement, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { describeLoadError } from '@/lib/browser-load-error';
import type { BrowserLoadError } from '@/lib/browser-load-error';

type Webview = HTMLElement & { loadURL(url: string): Promise<void> };
type FailEvent = Event & { errorCode: number; validatedURL: string; isMainFrame: boolean };

/** The desktop page view. A page that cannot load gets an explanation and a retry instead of a blank area (XWB-0010). */
function DesktopPage({ url }: { url: string }) {
  const ref = useRef<Webview>(null);
  const ready = useRef(false);
  const [failure, setFailure] = useState<(BrowserLoadError & { url: string }) | null>(null);
  const [loading, setLoading] = useState(true);

  useLayoutEffect(() => {
    const view = ref.current;
    if (!view) return;
    let current = true;
    setFailure(null);
    setLoading(true);
    const failed = (event: Event) => {
      const { errorCode, validatedURL, isMainFrame } = event as FailEvent;
      if (!isMainFrame) return;
      const reason = describeLoadError(errorCode, validatedURL, navigator.onLine);
      if (reason) setFailure({ ...reason, url: validatedURL || url });
      setLoading(false);
    };
    const started = (event: Event) => {
      const { isMainFrame, isInPlace } = event as Event & { isMainFrame: boolean; isInPlace: boolean };
      if (isMainFrame && !isInPlace) { setFailure(null); setLoading(true); }
    };
    const finished = () => setLoading(false);
    const navigate = () => {
      ready.current = true;
      void view.loadURL(url).catch(() => {
        if (!current) return;
        setFailure({ title: 'Page did not load', detail: `VibeForge could not open ${url}. Check the address and try again.`, url });
        setLoading(false);
      });
    };
    view.addEventListener('did-fail-load', failed);
    view.addEventListener('did-start-navigation', started);
    view.addEventListener('did-finish-load', finished);
    if (ready.current) navigate();
    else view.addEventListener('dom-ready', navigate, { once: true });
    return () => {
      current = false;
      view.removeEventListener('did-fail-load', failed);
      view.removeEventListener('did-start-navigation', started);
      view.removeEventListener('did-finish-load', finished);
      view.removeEventListener('dom-ready', navigate);
    };
  }, [url]);

  return (
    <div className="relative flex min-h-0 min-w-0 w-full flex-1 overflow-hidden">
      {createElement('webview', {
        ref,
        src: 'about:blank',
        partition: 'persist:vibeforge-preview',
        className: 'min-h-0 min-w-0 max-w-full w-full flex-1 bg-ws-ink',
        style: { flex: 1, width: '100%', height: '100%' },
      })}
      {loading && !failure && <div role="status" className="absolute inset-0 flex items-center justify-center bg-background/90 text-sm text-muted-foreground">Loading page…</div>}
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
  return <iframe title="Workspace browser" src={url} className="min-h-0 min-w-0 max-w-full w-full flex-1 bg-ws-ink" />;
}
