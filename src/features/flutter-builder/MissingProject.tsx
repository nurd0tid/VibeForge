'use client';

import Link from 'next/link';
import { useState } from 'react';
import { FolderOpen, RefreshCw, Wrench } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { useUiStore } from '@/stores/ui.store';

/** The Builder needs a Flutter project. Instead of a dead end, offer the ways to get one. */
export function MissingProject({ message, onRetry }: { message: string; onRetry: () => void }) {
  const folder = useUiStore((state) => state.openedFolder);
  const openFolder = useUiStore((state) => state.openFolder);
  const [error, setError] = useState('');
  const choose = async () => {
    setError('');
    try {
      const bridge = (window as Window & { vibeforgeDesktop?: { openFolder?: () => Promise<string | null> } }).vibeforgeDesktop;
      if (!bridge?.openFolder) { setError('Choosing a folder needs the VibeForge desktop app.'); return; }
      const chosen = await bridge.openFolder();
      if (chosen) openFolder({ path: chosen, name: chosen.split(/[/\\]/).filter(Boolean).at(-1) || chosen });
    } catch { setError('The folder could not be opened.'); }
  };
  return (
    <section className="grid flex-1 place-content-center gap-3 p-6 text-center" data-builder-missing-project>
      <h1 className="text-lg font-semibold">Flutter Builder needs a Flutter project</h1>
      <p className="mx-auto max-w-md text-sm text-muted-foreground">
        {folder ? <><span className="font-medium text-foreground" title={folder.path}>{folder.name}</span> has no <code>pubspec.yaml</code>, so it is not a Flutter project. </> : message + ' '}
        Open a Flutter project, or create one. Setup checks the Flutter SDK first.
      </p>
      <div className="mx-auto flex flex-wrap justify-center gap-2">
        <Button type="button" onClick={() => void choose()}><FolderOpen />Open a Flutter project…</Button>
        <Link href="/setup" className={buttonVariants({ variant: 'outline' })}><Wrench />Create a Flutter project in Setup</Link>
        <Button type="button" variant="outline" onClick={onRetry}><RefreshCw />Check again</Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  );
}
