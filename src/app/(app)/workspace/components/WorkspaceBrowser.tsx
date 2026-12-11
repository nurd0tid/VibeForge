'use client';

import { createElement } from 'react';

export function WorkspaceBrowser({ url }: { url: string }) {
  if (!url) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-center text-[13px] text-[#9a9a9a]">
        Type an address above and press Return. The page opens here.
      </div>
    );
  }
  const desktop = typeof window !== 'undefined' && 'vibeforgeDesktop' in window;
  if (desktop) {
    return createElement('webview', {
      src: url,
      className: 'min-h-0 min-w-0 w-full flex-1 bg-white',
      style: { flex: 1, width: '100%', height: '100%' },
    });
  }
  return <iframe title="Workspace browser" src={url} className="min-h-0 min-w-0 w-full flex-1 bg-white" />;
}
