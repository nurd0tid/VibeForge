'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArchiveRestore, MoreHorizontal, RotateCw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { designRequest, locationKey, type DesignLocation } from './client';
import { inputStyle } from './Inspector';

/**
 * The designs of the library or a project, with rename, move and delete. A deleted design can be restored until it
 * is erased.
 */
export function DocumentList({ source, projectPath, busy, onOpen }: { source: DesignLocation; projectPath?: string; busy: boolean; onOpen: (id: string) => void }) {
  const client = useQueryClient();
  const key = ['design', 'list', locationKey(source)];
  const list = useQuery({ queryKey: key, queryFn: () => designRequest<{ id: string; name: string }[]>({ action: 'list', location: source }), retry: false, refetchOnWindowFocus: false });
  const deleted = useQuery({ queryKey: [...key, 'deleted'], queryFn: () => designRequest<{ id: string; name: string }[]>({ action: 'deleted', location: source }), retry: false, refetchOnWindowFocus: false });
  const [renaming, setRenaming] = useState<string>();
  const [erasing, setErasing] = useState<{ id: string; name: string }>();
  const change = useMutation({
    mutationFn: (request: Parameters<typeof designRequest>[0]) => designRequest<unknown>(request),
    onSettled: () => {
      // The open document is cached by name and place, and both can change here.
      client.removeQueries({ queryKey: ['design', 'document'] });
      void client.invalidateQueries({ queryKey: ['design', 'list'] });
      void client.invalidateQueries({ queryKey: ['design', 'recent'] });
    },
  });
  const elsewhere: DesignLocation | undefined = source.kind === 'project' ? { kind: 'library' } : projectPath ? { kind: 'project', path: projectPath } : undefined;
  const blocked = busy || change.isPending;
  const error = list.error ?? deleted.error ?? change.error;
  return (
    <>
      {list.isPending && <p className="px-1 text-xs text-muted-foreground">Reading designs…</p>}
      {error && <p role="alert" className="px-1 text-xs text-destructive">{error.message}</p>}
      <ul aria-label="Designs" className="space-y-0.5">
        {list.data?.length === 0 && <li className="px-1 text-xs text-muted-foreground">{source.kind === 'library' ? 'No drafts yet.' : 'No designs in this project yet.'}</li>}
        {list.data?.map((document) => (
          <li key={document.id} className="group flex items-center rounded hover:bg-muted">
            {renaming === document.id ? (
              <input autoFocus aria-label="Design name" maxLength={64} defaultValue={document.name} className={`${inputStyle} w-full`} onFocus={(event) => event.currentTarget.select()}
                onKeyDown={(event) => { if (event.key === 'Escape') event.currentTarget.value = document.name; if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur(); }}
                onBlur={(event) => {
                  const name = event.currentTarget.value.trim();
                  setRenaming(undefined);
                  if (name && name !== document.name) change.mutate({ action: 'rename-document', location: source, id: document.id, name });
                }} />
            ) : (
              <>
                <button type="button" disabled={blocked} title={document.name} className="min-w-0 flex-1 truncate px-2 py-1.5 text-left text-sm" onClick={() => onOpen(document.id)}>{document.name}</button>
                <DropdownMenu>
                  <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-xs" disabled={blocked} aria-label={`${document.name} actions`} className="mr-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100" />}><MoreHorizontal className="size-3.5" /></DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="min-w-44">
                    <DropdownMenuItem onClick={() => setRenaming(document.id)}>Rename</DropdownMenuItem>
                    {elsewhere && <DropdownMenuItem onClick={() => change.mutate({ action: 'move-document', location: source, id: document.id, target: elsewhere })}>{elsewhere.kind === 'library' ? 'Move to Drafts' : 'Move to this project'}</DropdownMenuItem>}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => change.mutate({ action: 'delete-document', location: source, id: document.id })}>Delete</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            )}
          </li>
        ))}
      </ul>
      {Boolean(deleted.data?.length) && (
        <details className="border-t border-border pt-2">
          <summary className="cursor-pointer px-1 text-xs text-muted-foreground">Deleted ({deleted.data!.length})</summary>
          <ul aria-label="Deleted designs" className="mt-1 space-y-0.5">
            {deleted.data!.map((document) => (
              <li key={document.id} className="flex items-center gap-0.5 rounded px-1 hover:bg-muted">
                <span className="min-w-0 flex-1 truncate px-1 py-1 text-sm text-muted-foreground" title={document.name}>{document.name}</span>
                <Button type="button" variant="ghost" size="icon-xs" disabled={blocked} aria-label={`Restore ${document.name}`} title="Restore" onClick={() => change.mutate({ action: 'restore-document', location: source, id: document.id })}><ArchiveRestore className="size-3.5" /></Button>
                <Button type="button" variant="ghost" size="icon-xs" disabled={blocked} aria-label={`Erase ${document.name}`} title="Erase permanently" onClick={() => setErasing(document)}><Trash2 className="size-3.5" /></Button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {erasing && (
        <Dialog open onOpenChange={(open) => { if (!open) setErasing(undefined); }}>
          <DialogContent aria-label="Erase design" className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Erase {erasing.name}?</DialogTitle>
              <DialogDescription>This removes the design with its versions and comments. It cannot be undone.</DialogDescription>
            </DialogHeader>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setErasing(undefined)}>Cancel</Button>
              <Button type="button" variant="destructive" size="sm" onClick={() => { change.mutate({ action: 'erase-document', location: source, id: erasing.id }); setErasing(undefined); }}>Erase</Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

export function RefreshDocuments({ source }: { source: DesignLocation }) {
  const client = useQueryClient();
  return <Button type="button" variant="ghost" size="icon-sm" aria-label="Refresh design documents" onClick={() => void client.invalidateQueries({ queryKey: ['design', 'list', locationKey(source)] })}><RotateCw className="size-3.5" /></Button>;
}
