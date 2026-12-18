'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { openDesign, requestFromLink, useDesignOpen, type OpenDesignRequest } from '@/lib/design-open';
import { designRequest, locationKey, type DesignRef, type DesignView } from './client';

type Editor = {
  current: DesignRef | null;
  view: DesignView | undefined;
  /** A save, or a file being opened, is still running. Requests wait for it, as for a drag on the canvas. */
  busy: boolean;
  /** Work that closing the design would lose, besides what fields on screen report with `data-unsaved`. */
  unfinished: string[];
  onOpen: (view: DesignView, request: OpenDesignRequest) => void;
  onReveal: (request: OpenDesignRequest) => void;
};

/** Everything not yet saved: what the editor names, marked fields, and a field that saves when it is left. */
function unsaved(listed: string[]): string[] {
  const marked = [...document.querySelectorAll<HTMLElement>('[data-unsaved]')].map((element) => element.dataset.unsaved!);
  const field = document.activeElement;
  const typing = (field instanceof HTMLInputElement && !['checkbox', 'radio', 'range', 'file'].includes(field.type) || field instanceof HTMLTextAreaElement)
    && !field.closest('[data-unsaved]') && field.value !== field.defaultValue;
  return [...new Set([...listed, ...marked, ...(typing ? ['a value you are typing'] : [])])];
}

const same = (left: DesignRef | null, right: DesignRef) => left !== null && left.id === right.id && locationKey(left.location) === locationKey(right.location);

/** Opens the designs other parts of the app ask for, and asks first when that would leave unfinished work. */
export function OpenRequests(editor: Editor) {
  const latest = useRef(editor);
  useEffect(() => { latest.current = editor; });
  const pending = useDesignOpen((state) => state.pending);
  const [question, setQuestion] = useState<{ name: string; items: string[]; answer: (open: boolean) => void }>();
  const keep = useRef<HTMLButtonElement>(null);

  const { current } = editor;
  useEffect(() => { useDesignOpen.setState({ current: editor.view ? current : null }); }, [current, editor.view]);
  useEffect(() => {
    useDesignOpen.setState({ ready: true });
    return () => useDesignOpen.setState({ ready: false, current: null });
  }, []);

  useEffect(() => {
    if (!pending) return;
    let alive = true;
    const { request } = pending;
    const idle = async () => { while (alive && (latest.current.busy || document.querySelector('[data-dragging]'))) await new Promise((resolve) => setTimeout(resolve, 50)); };
    const ask = (name: string, items: string[]) => new Promise<boolean>((resolve) => {
      useDesignOpen.setState({ asking: true });
      setQuestion({ name, items, answer: (open) => { setQuestion(undefined); useDesignOpen.setState({ asking: false }); resolve(open); } });
    });
    const pageOf = (view: DesignView) => {
      const layerPage = request.layerId ? view.scene.nodes.find((node) => node.id === request.layerId)?.pageId : undefined;
      if (request.layerId && !layerPage) throw new Error(`${view.document.name} has no layer ${request.layerId}.`);
      if (request.pageId && !view.document.pages.some((page) => page.id === request.pageId)) throw new Error(`${view.document.name} has no page ${request.pageId}.`);
      return layerPage ?? request.pageId;
    };
    const run = async () => {
      await idle();
      if (!alive) return;
      const open = latest.current;
      if (same(open.current, request) && open.view) {
        const pageId = pageOf(open.view);
        open.onReveal({ ...request, pageId });
        return pending.settle({ status: 'opened', name: open.view.document.name, pageId: pageId ?? open.view.document.pages[0].id });
      }
      const read = () => designRequest<DesignView>({ action: 'open', location: request.location, id: request.id });
      // Read first: a design that cannot be opened must not close the one on screen.
      let view = await read();
      pageOf(view);
      const accepted = new Set<string>();
      for (;;) {
        await idle();
        if (!alive) return;
        const items = latest.current.current ? unsaved(latest.current.unfinished).filter((item) => !accepted.has(item)) : [];
        if (!items.length) break;
        if (!await ask(view.document.name, items)) return alive ? pending.settle({ status: 'declined' }) : undefined;
        items.forEach((item) => accepted.add(item));
        view = await read();
      }
      const pageId = pageOf(view);
      latest.current.onOpen(view, { ...request, pageId });
      pending.settle({ status: 'opened', name: view.document.name, pageId: pageId ?? view.lastPage ?? view.document.pages[0].id });
    };
    run().catch((reason: unknown) => { if (alive) pending.fail(reason instanceof Error ? reason : new Error(String(reason))); });
    return () => { alive = false; setQuestion(undefined); };
  }, [pending]);

  if (!question) return null;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) question.answer(false); }}>
      <DialogContent className="sm:max-w-md" aria-label="Open another design" initialFocus={keep}>
        <DialogHeader>
          <DialogTitle>Open “{question.name}”?</DialogTitle>
          <DialogDescription>Another part of VibeForge asks for this design. The open design still has {question.items.join(', ')}. Opening the other one leaves that unsaved.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => question.answer(true)}>Leave it and open</Button>
          <Button type="button" ref={keep} onClick={() => question.answer(false)}>Keep working here</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Follows `/design?open=…` links, also while Design Studio is already on screen. */
export function OpenFromLink({ projectPath, onProblem }: { projectPath?: string; onProblem: (message: string) => void }) {
  const params = useSearchParams();
  const report = useRef(onProblem);
  useEffect(() => { report.current = onProblem; });
  useEffect(() => {
    const request = requestFromLink(params, projectPath);
    if (!request) return;
    // The address keeps no request, so reloading or going back does not open the design again.
    window.history.replaceState(window.history.state, '', window.location.pathname);
    if ('problem' in request) report.current(request.problem);
    else openDesign(request).catch((reason: unknown) => report.current(reason instanceof Error ? reason.message : 'The design could not be opened.'));
  }, [params, projectPath]);
  return null;
}
