'use client';

import { createElement, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Play, RefreshCw, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useUiStore } from '@/stores/ui.store';
import { previewBridge, previewRequest, type PreviewState } from '@/features/flutter-preview/client';

const listen = () => () => {};
const available = () => Boolean(previewBridge()?.flutterWebPreview);
const onServer = () => false;
const queryKey = ['flutter-web-preview'];
const active = (state?: PreviewState['state']) => state === 'starting' || state === 'ready' || state === 'stopping';

function PreviewBrowser({ url }: { url: string }) {
  const view = useRef<HTMLElement | null>(null);
  const [message, setMessage] = useState('');

  useEffect(() => {
    const element = view.current;
    if (!element) return;
    const failed = (event: Event) => {
      const details = event as Event & { isMainFrame?: boolean; errorCode?: number };
      if (details.isMainFrame && details.errorCode !== -3) setMessage('The local preview page could not be loaded.');
    };
    const loaded = () => setMessage('');
    element.addEventListener('did-fail-load', failed);
    element.addEventListener('did-finish-load', loaded);
    return () => {
      element.removeEventListener('did-fail-load', failed);
      element.removeEventListener('did-finish-load', loaded);
    };
  }, []);

  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-label="Flutter application preview">
      <div className="flex items-center gap-2 border-b border-border px-3 py-1">
        <Button type="button" size="icon-xs" variant="ghost" aria-label="Reload preview page" onClick={() => {
          (view.current as (HTMLElement & { reload?: () => void }) | null)?.reload?.();
        }}><RefreshCw className="size-3.5" /></Button>
        <output className="truncate font-mono text-xs text-muted-foreground">{url}</output>
      </div>
      {message && <p role="alert" className="px-3 py-2 text-sm text-destructive">{message}</p>}
      {createElement('webview', {
        ref: view, src: url, partition: 'vibeforge-flutter-preview',
        title: 'Flutter application', 'aria-label': 'Flutter application',
        className: 'w-full min-h-0 flex-1 bg-white',
      })}
    </section>
  );
}

/**
 * Real Flutter Web output of the open project in an isolated webview; hosted by Flutter Builder's Web preview surface.
 * `target` runs one project file instead of the whole app, such as a single widget of Flutter Builder; a new one starts at once.
 */
export type PreviewTarget = { entry: string; label: string; id: number };

export function FlutterWebPreviewPanel({ onOpenDevices, target, onWholeApp }: { onOpenDevices?: () => void; target?: PreviewTarget; onWholeApp?: () => void }) {
  const desktop = useSyncExternalStore(listen, available, onServer);
  const folder = useUiStore((state) => state.openedFolder);
  const openFolder = useUiStore((state) => state.openFolder);
  const ownsSession = useRef(false);
  const queryClient = useQueryClient();
  const [showOutput, setShowOutput] = useState(false);
  const [folderError, setFolderError] = useState('');
  const status = useQuery({
    queryKey, enabled: desktop, retry: false, gcTime: 0,
    refetchInterval: (query) => active(query.state.data?.state) ? 900 : false,
    queryFn: () => previewRequest({ action: 'status' }),
  });
  const action = useMutation({
    // One preview runs at a time, so starting another one ends the running one first.
    mutationFn: async (request: Parameters<typeof previewRequest>[0]) => {
      if (request.action === 'start' && active((await previewRequest({ action: 'status' })).state)) await previewRequest({ action: 'stop' });
      return previewRequest(request);
    },
    onSuccess: (state) => queryClient.setQueryData(queryKey, state),
  });
  const preview = status.data;
  const running = active(preview?.state);
  const error = action.error?.message || status.error?.message || folderError;

  useEffect(() => () => {
    if (ownsSession.current) void previewRequest({ action: 'stop' }).catch(() => {});
  }, []);

  const { mutate } = action;
  const path = folder?.path;
  const start = useCallback((entry?: string) => {
    if (!path) return;
    ownsSession.current = true;
    mutate({ action: 'start', projectPath: path, entry }, { onError: () => { ownsSession.current = false; } });
  }, [mutate, path]);
  const started = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!target || !desktop || started.current === target.id) return;
    // Once the panel is mounted for good: a request sent while React mounts it twice (development) loses its answer.
    const timer = setTimeout(() => { started.current = target.id; start(target.entry); });
    return () => clearTimeout(timer);
  }, [desktop, start, target]);

  async function chooseFolder() {
    setFolderError('');
    try {
      const chosen = await previewBridge()?.openFolder?.();
      if (chosen) openFolder({ path: chosen, name: chosen.split(/[/\\]/).filter(Boolean).at(-1) || chosen });
    } catch {
      setFolderError('The project folder could not be opened.');
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{target ? `Widget preview: ${target.label}` : 'Flutter Web preview'}</h2>
          {folder && <p className="truncate text-xs text-muted-foreground" title={folder.path}>{folder.name}</p>}
        </div>
        {desktop && (
          <div className="flex flex-wrap items-center gap-2">
            {!folder && <Button type="button" size="sm" variant="outline" onClick={() => void chooseFolder()}>Open project folder</Button>}
            {onOpenDevices && <Button type="button" size="sm" variant="outline" onClick={onOpenDevices}>Devices & SDK</Button>}
            <Button type="button" size="sm" variant="outline" aria-expanded={showOutput} onClick={() => setShowOutput(!showOutput)}>Output</Button>
            {target && onWholeApp && <Button type="button" size="sm" variant="outline" disabled={preview?.state === 'stopping' || action.isPending} onClick={() => { onWholeApp(); start(); }}>Run the whole app</Button>}
            {running ? (
              <Button type="button" size="sm" variant="outline" disabled={preview?.state === 'stopping' || action.isPending}
                onClick={() => action.mutate({ action: 'stop' })}><Square className="size-3.5" /> Stop preview</Button>
            ) : (
              <Button type="button" size="sm" disabled={!folder || action.isPending} onClick={() => start(target?.entry)}><Play className="size-3.5" /> {target ? 'Run widget preview' : 'Run web preview'}</Button>
            )}
          </div>
        )}
      </header>
      {error && <p role="alert" className="border-b border-border px-4 py-3 text-sm text-destructive">{error}</p>}
      {running && Boolean(preview?.pluginsWithoutWeb?.length) && (
        <p role="status" className="border-b border-border px-4 py-2 text-xs text-muted-foreground">
          No web support: {preview!.pluginsWithoutWeb!.join(', ')}. Parts that use {preview!.pluginsWithoutWeb!.length === 1 ? 'it' : 'them'} fail here; run those on a device.
        </p>
      )}
      {preview?.state === 'ready' && preview.url
        ? <PreviewBrowser key={preview.url} url={preview.url} />
        : <div className="grid min-h-48 flex-1 place-items-center p-6 text-center text-sm text-muted-foreground">
            <p role={preview?.state === 'failed' ? 'alert' : 'status'}>
              {!desktop ? 'Open this workbench in VibeForge Desktop.'
                : preview?.message || (folder ? 'Run this project with the installed Flutter SDK.' : 'Open a Flutter project folder to preview it.')}
            </p>
          </div>}
      {showOutput && (
        <section aria-label="Flutter preview output" className="h-44 shrink-0 overflow-auto border-t border-border px-4 py-3">
          <h2 className="mb-2 text-xs font-medium">Flutter output</h2>
          <pre className="whitespace-pre-wrap break-words font-mono text-xs text-muted-foreground">{preview?.logs.join('\n') || 'No output yet.'}</pre>
        </section>
      )}
    </div>
  );
}
