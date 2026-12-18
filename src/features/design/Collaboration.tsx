'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { designRequest, locationKey, type CommentThread, type DesignLocation, type DesignNode, type DesignVersion, type DesignView } from './client';
import { inputStyle } from './Inspector';

const when = (iso?: string) => (iso ? new Date(iso).toLocaleString() : '');
const newId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 16);

/**
 * Local version history: save the current state under a name, restore one (as a new, undoable revision that keeps
 * the replaced state as an automatic version), start a branch design from one, or delete it. Versions are files
 * beside the design; nothing is uploaded.
 */
export function VersionHistoryDialog({ location, id, revision, onRestored, onBranched, onClose }: {
  location: DesignLocation; id: string; revision: number;
  onRestored: (view: DesignView) => void; onBranched: (branch: { id: string; name: string; location: DesignLocation }) => void; onClose: () => void;
}) {
  const [versions, setVersions] = useState<DesignVersion[]>();
  const [name, setName] = useState('');
  const [branching, setBranching] = useState<string>();
  const [branchName, setBranchName] = useState('');
  const [currentBranch, setCurrentBranch] = useState('');
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  useEffect(() => {
    designRequest<DesignVersion[]>({ action: 'versions', location, id }).then(setVersions, (reason: Error) => setState({ error: reason.message }));
  }, [location, id]);
  const run = async <T,>(work: () => Promise<T>, then: (value: T) => void) => {
    setState({ busy: true });
    try { then(await work()); setState({}); } catch (reason) { setState({ error: reason instanceof Error ? reason.message : 'The version action failed.' }); }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-lg" aria-label="Version history">
        <DialogHeader>
          <DialogTitle>Version history</DialogTitle>
          <DialogDescription>Named versions are saved on this computer beside the design.</DialogDescription>
        </DialogHeader>
        <form className="flex gap-2" onSubmit={(event) => {
          event.preventDefault();
          void run(() => designRequest<DesignVersion[]>({ action: 'save-version', location, id, name: name.trim() || 'Untitled version' }), (rows) => { setVersions(rows); setName(''); });
        }}>
          <input className={`${inputStyle} flex-1`} aria-label="Version name" data-unsaved={name.trim() ? 'a version name' : undefined} placeholder="Version name" value={name} maxLength={64} onChange={(event) => setName(event.currentTarget.value)} />
          <Button type="submit" size="sm" disabled={state.busy}>Save version</Button>
        </form>
        {state.error && <p role="alert" className="text-xs text-destructive">{state.error}</p>}
        <form className="flex gap-2" onSubmit={(event) => {
          event.preventDefault();
          void run(() => designRequest<{ id: string; name: string; location: DesignLocation }>({ action: 'branch-version', location, id, name: currentBranch.trim() }), (branch) => { onBranched(branch); onClose(); });
        }}>
          <input className={`${inputStyle} flex-1`} aria-label="New branch name" placeholder="Branch name" value={currentBranch} maxLength={64} onChange={(event) => setCurrentBranch(event.currentTarget.value)} />
          <Button type="submit" size="sm" variant="outline" disabled={state.busy || !currentBranch.trim()}>Branch from now</Button>
        </form>
        <ul aria-label="Versions" className="max-h-80 space-y-1 overflow-y-auto">
          {versions?.length === 0 && <li className="text-xs text-muted-foreground">No versions yet. Save one to mark this state.</li>}
          {versions?.map((version) => (
            <li key={version.id} data-version={version.name} className="rounded-md border border-border p-2 text-xs">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-foreground">{version.name}</p>
                  <p className="text-muted-foreground">{when(version.created)} · revision {version.revision}{version.auto ? ' · automatic' : ''}</p>
                </div>
                <Button type="button" size="xs" variant="outline" disabled={state.busy} aria-label={`Restore ${version.name}`}
                  onClick={() => void run(() => designRequest<DesignView>({ action: 'restore-version', location, id, version: version.id, revision }), (view) => { onRestored(view); onClose(); })}>Restore</Button>
                <Button type="button" size="xs" variant="ghost" disabled={state.busy} aria-label={`Branch from ${version.name}`} onClick={() => { setBranching(version.id); setBranchName(''); }}>Branch</Button>
                <Button type="button" size="xs" variant="ghost" disabled={state.busy} aria-label={`Delete ${version.name}`}
                  onClick={() => void run(() => designRequest<DesignVersion[]>({ action: 'delete-version', location, id, version: version.id }), setVersions)}>Delete</Button>
              </div>
              {branching === version.id && (
                <form className="mt-2 flex gap-2" onSubmit={(event) => {
                  event.preventDefault();
                  void run(() => designRequest<{ id: string; name: string; location: DesignLocation }>({ action: 'branch-version', location, id, version: version.id, name: branchName.trim() }), (branch) => { onBranched(branch); onClose(); });
                }}>
                  <input className={`${inputStyle} flex-1`} aria-label="Branch name" data-unsaved={branchName.trim() ? 'a branch name' : undefined} placeholder="New design name" value={branchName} maxLength={64} autoFocus onChange={(event) => setBranchName(event.currentTarget.value)} />
                  <Button type="submit" size="xs" disabled={state.busy || !branchName.trim()}>Create branch</Button>
                </form>
              )}
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

export const messageId = newId;
export type Comments = {
  threads?: CommentThread[]; error: string;
  /** Store the threads; false when that failed (`error` says why). */
  save: (threads: CommentThread[]) => Promise<boolean>;
  message: (text: string) => CommentThread['messages'][number];
};

/** The comment threads of a design, shared by the Comments panel and the pins on the canvas. */
export function useComments(location?: DesignLocation, id?: string): Comments {
  const [state, setState] = useState<{ key: string; threads?: CommentThread[]; author: string; error: string }>({ key: '', author: 'You', error: '' });
  const key = location && id ? `${locationKey(location)}|${id}` : '';
  useEffect(() => {
    if (!location || !id) return;
    let current = true;
    designRequest<{ threads: CommentThread[]; author: string }>({ action: 'comments', location, id }).then(
      (data) => { if (current) setState({ key, ...data, error: '' }); },
      (reason: Error) => { if (current) setState({ key, author: 'You', error: reason.message }); });
    return () => { current = false; };
  }, [location, id, key]);
  const own = state.key === key ? state : undefined;
  return {
    threads: own?.threads, error: own?.error ?? '',
    save: async (threads) => {
      if (!location || !id || !own?.threads) return false;
      // What is shown is what is stored.
      const put = (next: { threads?: CommentThread[]; error: string }) => setState((now) => now.key === key ? { ...now, ...next } : now);
      try {
        put({ threads: (await designRequest<{ threads: CommentThread[] }>({ action: 'put-comments', location, id, threads })).threads, error: '' });
        return true;
      } catch (reason) {
        put({ error: reason instanceof Error ? reason.message : 'The comment was not saved.' });
        return false;
      }
    },
    message: (text) => ({ id: newId(), text, author: own?.author ?? 'You', created: new Date().toISOString() }),
  };
}

/** A thread's messages with reply, resolve and delete. `anchor` names what it is about. */
export function CommentThreadBody({ thread, comments, anchor, onRemoved }: { thread: CommentThread; comments: Comments; anchor?: ReactNode; onRemoved?: () => void }) {
  const [reply, setReply] = useState('');
  const threads = comments.threads ?? [];
  const change = (patch: Partial<CommentThread>) => comments.save(threads.map((item) => item.id === thread.id ? { ...item, ...patch } : item));
  return (<>
    <div className="mb-1 flex items-center gap-1">
      {anchor}
      <Button type="button" size="xs" variant="ghost" aria-label={thread.resolved ? 'Reopen thread' : 'Resolve thread'} onClick={() => void change({ resolved: !thread.resolved })}>{thread.resolved ? 'Reopen' : 'Resolve'}</Button>
      <Button type="button" size="xs" variant="ghost" aria-label="Delete thread" onClick={() => void comments.save(threads.filter((item) => item.id !== thread.id)).then((saved) => { if (saved) onRemoved?.(); })}>Delete</Button>
    </div>
    {thread.messages.map((entry) => (
      <div key={entry.id} className="mb-1">
        <p className="text-muted-foreground"><span className="font-medium text-foreground">{entry.author}</span> · {when(entry.created)}</p>
        <p className="whitespace-pre-wrap break-words text-foreground">{entry.text}</p>
      </div>
    ))}
    {!thread.resolved && (
      <form className="flex gap-1" onSubmit={(event) => {
        event.preventDefault();
        if (!reply.trim()) return;
        void change({ messages: [...thread.messages, comments.message(reply.trim())] }).then((saved) => { if (saved) setReply(''); });
      }}>
        <input className={`${inputStyle} min-w-0 flex-1`} aria-label="Reply" data-unsaved={reply.trim() ? 'an unsent reply' : undefined} placeholder="Reply" value={reply} maxLength={4000} onChange={(event) => setReply(event.currentTarget.value)} />
        <Button type="submit" size="xs" variant="outline">Reply</Button>
      </form>
    )}
  </>);
}

/**
 * The page's comment threads: add one to the selected layer or the page, reply, resolve and reopen, delete. A
 * thread's anchor selects its layer. Threads are stored beside the design, so they are not part of undo.
 */
export function CommentsPanel({ comments, pageId, nodes, selection, showResolved, onShowResolved, onReveal }: {
  comments: Comments; pageId: string; nodes: DesignNode[]; selection: string[]; showResolved: boolean; onShowResolved: (shown: boolean) => void; onReveal: (nodeId: string) => void;
}) {
  const [draft, setDraft] = useState('');
  const { threads, error } = comments;
  const anchor = selection.at(-1);
  const anchorName = anchor && nodes.find((node) => node.id === anchor)?.name;
  const shown = (threads ?? []).filter((thread) => (thread.pageId ?? pageId) === pageId && (showResolved || !thread.resolved));
  return (
    <section aria-label="Comments" className="space-y-2 text-xs">
      <form className="space-y-1.5" onSubmit={(event) => {
        event.preventDefault();
        if (!draft.trim() || !threads) return;
        void comments.save([...threads, { id: newId(), ...(anchor ? { nodeId: anchor } : {}), pageId, resolved: false, messages: [comments.message(draft.trim())] }]).then((saved) => { if (saved) setDraft(''); });
      }}>
        <textarea className={`${inputStyle} min-h-14 w-full`} aria-label="New comment" data-unsaved={draft.trim() ? 'an unsent comment' : undefined} placeholder={anchorName ? `Comment on ${anchorName}` : 'Comment on this page'}
          value={draft} maxLength={4000} onChange={(event) => setDraft(event.currentTarget.value)} />
        <div className="flex items-center justify-between">
          <label className="flex items-center gap-1.5 text-muted-foreground">
            <input type="checkbox" aria-label="Show resolved" checked={showResolved} onChange={(event) => onShowResolved(event.currentTarget.checked)} /> Show resolved
          </label>
          <Button type="submit" size="xs" disabled={!draft.trim() || !threads}>Comment</Button>
        </div>
      </form>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {threads && !shown.length && <p className="text-muted-foreground">No {showResolved ? '' : 'open '}comments on this page. Press C to pin one on the canvas.</p>}
      <ul className="space-y-2">
        {shown.map((thread) => {
          const target = thread.nodeId && nodes.find((node) => node.id === thread.nodeId);
          return (
            <li key={thread.id} aria-label={`Comment thread: ${thread.messages[0].text}`} data-resolved={thread.resolved ? '' : undefined}
              className={`rounded-md border border-border p-2 ${thread.resolved ? 'opacity-60' : ''}`}>
              <CommentThreadBody thread={thread} comments={comments} anchor={target
                ? <button type="button" className="min-w-0 flex-1 truncate text-left text-primary hover:underline" onClick={() => onReveal(target.id)}>{target.name}</button>
                : <span className="flex-1 text-muted-foreground">{thread.nodeId ? 'Deleted layer' : 'Page'}</span>} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
