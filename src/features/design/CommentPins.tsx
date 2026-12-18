'use client';

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { CommentThread, DesignNode } from './client';
import { CommentThreadBody, messageId, type Comments } from './Collaboration';
import { inputStyle } from './Inspector';
import { apply, invert } from '@/lib/design-geometry';

type Point = { x: number; y: number };

type View = { x: number; y: number; scale: number };
/** Where a thread sits: a point in a layer's own coordinates, so the pin moves with the layer, or on the page. */
export type CommentAnchor = { nodeId?: string; x: number; y: number };

const initials = (thread: CommentThread) => (thread.messages[0].author ?? 'You').slice(0, 1).toUpperCase();
const round = (value: number) => Math.round(value * 100) / 100;

/** The anchor for a point on the canvas: in the layer found there, otherwise on the page. */
export function anchorAt(position: Point, node?: DesignNode): CommentAnchor {
  const local = node && invert(node.matrix, position);
  return local ? { nodeId: node.id, x: round(local.x), y: round(local.y) } : { x: round(position.x), y: round(position.y) };
}

/**
 * Comment pins over the canvas. A pin opens its thread beside it, dragging it moves the comment, and a new comment
 * starts where the comment tool was clicked. Pins keep their size at every zoom and stay out of exports.
 */
export function CommentPins({ view, size, nodes, pageId, comments, draft, openId, showResolved, hitTest, onOpen, onDraft }: {
  view: View; size: { width: number; height: number }; nodes: DesignNode[]; pageId: string; comments: Comments;
  draft?: CommentAnchor; openId?: string; showResolved?: boolean;
  hitTest: (position: Point) => DesignNode | undefined;
  onOpen: (threadId?: string) => void; onDraft: (anchor?: CommentAnchor) => void;
}) {
  const [text, setText] = useState('');
  const [drag, setDrag] = useState<{ id: string; start: Point; by: Point }>();
  const panel = useRef<HTMLDivElement>(null);
  // A drag ends with a click on the pin, which must not open the thread.
  const dragged = useRef(false);
  const place = (anchor: { nodeId?: string; x?: number; y?: number }): Point | undefined => {
    const node = anchor.nodeId ? nodes.find((item) => item.id === anchor.nodeId) : undefined;
    if (anchor.nodeId && (!node || node.alpha <= 0)) return undefined;
    if (!node && anchor.x === undefined) return undefined;
    const world = node ? apply(node.matrix, { x: anchor.x ?? 0, y: anchor.y ?? 0 }) : { x: anchor.x!, y: anchor.y! };
    return { x: view.x + world.x * view.scale, y: view.y + world.y * view.scale };
  };
  const threads = (comments.threads ?? []).filter((thread) => (thread.pageId ?? pageId) === pageId && (showResolved || !thread.resolved || thread.id === openId));
  const open = threads.find((thread) => thread.id === openId);
  const at = draft ? place(draft) : open && place(open);
  const opened = draft ? 'draft' : open?.id;
  useEffect(() => { panel.current?.querySelector<HTMLElement>('textarea, input')?.focus(); }, [opened]);

  const down = (event: PointerEvent<HTMLButtonElement>, thread: CommentThread) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ id: thread.id, start: { x: event.clientX, y: event.clientY }, by: { x: 0, y: 0 } });
  };
  const up = (event: PointerEvent<HTMLButtonElement>, thread: CommentThread) => {
    const by = drag && { x: event.clientX - drag.start.x, y: event.clientY - drag.start.y };
    const moved = by && Math.hypot(by.x, by.y) > 3 ? by : undefined;
    setDrag(undefined);
    dragged.current = Boolean(moved);
    if (!moved) return;
    const from = place(thread);
    if (!from) return;
    const position = { x: (from.x + moved.x - view.x) / view.scale, y: (from.y + moved.y - view.y) / view.scale };
    const { nodeId, x, y } = anchorAt(position, hitTest(position));
    void comments.save((comments.threads ?? []).map((item) => item.id === thread.id ? { ...item, nodeId, x, y } : item));
  };
  // The thread opens beside its pin, kept inside the canvas.
  const width = Math.min(280, size.width - 16);
  const left = at && Math.min(Math.max(8, at.x + 36 + width > size.width - 8 ? at.x - width - 8 : at.x + 36), Math.max(8, size.width - width - 8));
  return (
    <div className="pointer-events-none absolute inset-0 z-[5] overflow-hidden" aria-label="Canvas comments" role="group">
      {threads.map((thread) => {
        const pin = place(thread);
        if (!pin) return null;
        const by = drag?.id === thread.id ? drag.by : { x: 0, y: 0 };
        return (
          <button key={thread.id} type="button" aria-label={`Comment by ${thread.messages[0].author ?? 'You'}: ${thread.messages[0].text}`} aria-expanded={openId === thread.id} title={thread.messages[0].text}
            className={`pointer-events-auto absolute left-0 top-0 grid size-7 touch-none place-items-center rounded-full rounded-bl-none border-2 text-xs font-semibold shadow-md outline-none focus-visible:ring-2 focus-visible:ring-ring ${openId === thread.id ? 'border-primary bg-primary text-primary-foreground' : 'border-card bg-foreground text-background'} ${thread.resolved ? 'opacity-50' : ''}`}
            style={{ transform: `translate(${pin.x + by.x}px, ${pin.y + by.y - 28}px)` }}
            onPointerDown={(event) => down(event, thread)}
            onPointerMove={(event) => { if (drag?.id === thread.id) setDrag({ ...drag, by: { x: event.clientX - drag.start.x, y: event.clientY - drag.start.y } }); }}
            onPointerUp={(event) => up(event, thread)} onPointerCancel={() => setDrag(undefined)}
            onClick={() => { if (dragged.current) dragged.current = false; else { onDraft(undefined); onOpen(openId === thread.id ? undefined : thread.id); } }}>
            {initials(thread)}
          </button>
        );
      })}
      {draft && at && <span aria-hidden className="absolute left-0 top-0 size-7 rounded-full rounded-bl-none border-2 border-card bg-primary shadow-md" style={{ transform: `translate(${at.x}px, ${at.y - 28}px)` }} />}
      {at && (draft || open) && (
        <div ref={panel} role="dialog" aria-label={draft ? 'New canvas comment' : 'Comment'} className="pointer-events-auto absolute overflow-y-auto rounded-lg border border-border bg-popover p-2.5 text-xs text-popover-foreground shadow-lg"
          style={{ left, width, top: Math.min(Math.max(8, at.y - 28), Math.max(8, size.height - 180)), maxHeight: Math.max(120, size.height - Math.min(Math.max(8, at.y - 28), Math.max(8, size.height - 180)) - 70) }}
          onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Escape') { onDraft(undefined); onOpen(undefined); setText(''); } }}>
          {draft ? (
            <form className="space-y-1.5" onSubmit={(event) => {
              event.preventDefault();
              if (!text.trim() || !comments.threads) return;
              const id = messageId();
              void comments.save([...comments.threads, { id, ...draft, pageId, resolved: false, messages: [comments.message(text.trim())] }]).then((saved) => {
                if (!saved) return;
                setText('');
                onDraft(undefined);
                onOpen(id);
              });
            }}>
              <textarea className={`${inputStyle} min-h-14 w-full`} aria-label="Canvas comment" data-unsaved={text.trim() ? 'an unsent comment' : undefined} placeholder="Add a comment" value={text} maxLength={4000}
                onChange={(event) => setText(event.currentTarget.value)}
                onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
              <div className="flex justify-end gap-1">
                <Button type="button" size="xs" variant="ghost" onClick={() => { setText(''); onDraft(undefined); }}>Cancel</Button>
                <Button type="submit" size="xs" disabled={!text.trim() || !comments.threads}>Comment</Button>
              </div>
            </form>
          ) : open && (<>
            <Button type="button" size="icon-xs" variant="ghost" aria-label="Close comment" className="float-right" onClick={() => onOpen(undefined)}><X className="size-3" /></Button>
            <CommentThreadBody thread={open} comments={comments} onRemoved={() => onOpen(undefined)} />
          </>)}
          {comments.error && <p role="alert" className="mt-1 text-destructive">{comments.error}</p>}
        </div>
      )}
    </div>
  );
}
