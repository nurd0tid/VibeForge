'use client';

import { useEffect, useState } from 'react';
import { LoaderCircle } from 'lucide-react';

const SLOW_ROUTE_HINT_MS = 8_000;

export function LoadingState() {
  const [isTakingLong, setIsTakingLong] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setIsTakingLong(true), SLOW_ROUTE_HINT_MS);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-8">
      <div role="status" aria-live="polite" className="flex max-w-sm flex-col items-center gap-3 text-center">
        <LoaderCircle aria-hidden="true" className="size-5 animate-spin text-muted-foreground motion-reduce:animate-none" />
        <p className="text-sm font-medium text-foreground">
          {isTakingLong ? 'This page is taking longer than expected.' : 'Opening page…'}
        </p>
        {isTakingLong && (
          <>
            <p className="text-sm text-muted-foreground">The page has not finished loading. You can retry without sending your prompt again.</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-1 rounded-md border border-border px-3 py-1.5 text-sm text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Reload page
            </button>
          </>
        )}
      </div>
    </div>
  );
}
