'use client';

/* eslint-disable @next/next/no-img-element -- local blob URLs are already fetched and decoded by this preview. */

import { useEffect, useState } from 'react';

/** Load a local image through the workspace-authenticated endpoint and show it as an image, not editor text. */
export function WorkspaceImagePreview({ src, alt }: { src: string; alt: string }) {
  const [preview, setPreview] = useState<{ src: string; url?: string; error?: string }>();

  useEffect(() => {
    const controller = new AbortController();
    let url = '';
    void fetch(src, { signal: controller.signal, headers: { 'X-VibeForge-Client': 'workbench' } })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Image preview failed (${response.status}).`);
        url = URL.createObjectURL(await response.blob());
        if (!controller.signal.aborted) setPreview({ src, url });
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setPreview({ src, error: cause instanceof Error ? cause.message : 'Image preview failed.' });
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [src]);

  const current = preview?.src === src ? preview : undefined;

  return (
    <div className="flex h-full w-full items-center justify-center overflow-auto bg-[var(--ws-1c1c1c)] p-6" data-workspace-image-preview>
      {current?.error ? <p role="alert" className="text-sm text-red-300">{current.error}</p>
        : current?.url ? <img src={current.url} alt={alt} className="max-h-full max-w-full object-contain" />
          : <p role="status" className="text-sm text-[var(--ws-8a8a8a)]">Loading image…</p>}
    </div>
  );
}
