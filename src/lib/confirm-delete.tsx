'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';

type Pending = { title: string; text: string; resolve: (confirmed: boolean) => void };

let openConfirm: ((title: string, text: string) => Promise<boolean>) | null = null;

export function confirmDelete(title: string, text: string) {
  if (!openConfirm) return Promise.resolve({ isConfirmed: false });
  return openConfirm(title, text).then((isConfirmed) => ({ isConfirmed }));
}

export function ConfirmDialog() {
  const [pending, setPending] = useState<Pending | null>(null);

  useEffect(() => {
    openConfirm = (title, text) => new Promise((resolve) => {
      setPending({ title, text, resolve });
    });
    return () => { openConfirm = null; };
  }, []);

  useEffect(() => {
    if (!pending) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      pending.resolve(false);
      setPending(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pending]);

  if (!pending) return null;

  function finish(confirmed: boolean) {
    pending?.resolve(confirmed);
    setPending(null);
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4" onMouseDown={() => finish(false)}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="vf-confirm-title"
        aria-describedby="vf-confirm-text"
        className="w-full max-w-sm rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="vf-confirm-title" className="text-sm font-semibold">{pending.title}</h2>
        <p id="vf-confirm-text" className="mt-2 text-sm text-muted-foreground">{pending.text}</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" autoFocus onClick={() => finish(false)}>Cancel</Button>
          <Button className="bg-destructive text-white hover:bg-destructive/90" onClick={() => finish(true)}>Delete</Button>
        </div>
      </div>
    </div>
  );
}
