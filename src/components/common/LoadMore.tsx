'use client';

import { useEffect, useRef } from 'react';

export function LoadMore({ hasMore, loading, onLoad }: { hasMore?: boolean; loading?: boolean; onLoad: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const onLoadRef = useRef(onLoad);
  useEffect(() => { onLoadRef.current = onLoad; }, [onLoad]);

  useEffect(() => {
    if (!hasMore || !ref.current) return;
    const node = ref.current;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) onLoadRef.current();
    }, { rootMargin: '240px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore]);

  if (!hasMore) return null;
  return <div ref={ref} className="py-4 text-center text-xs text-muted-foreground">{loading ? 'Loading more…' : 'Scroll for more'}</div>;
}
