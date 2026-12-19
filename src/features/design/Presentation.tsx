'use client';

// The prototype player: shows a page's screens full window and runs their interactions. Screens are painted with
// the editor's renderer; transitions use the Web Animations API; variables changed by actions repaint bound layers.
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { applyVariables, modesFor, normalize, resolve } from '@/lib/design-variables';
import { current, easeAt, easingCurve, instanceOf, reactionFor, runActions, smartAnimate, start, swapInstances, transitionFrames, type Effect, type PresentationState } from '@/lib/design-prototype';
import type { DesignNode, Flow, Transition, Trigger, Variables, VariableValue } from './client';
import { renderLayer, topLayerAt } from './DesignCanvas';
import type { ImageSource } from './paint';

type Point = { x: number; y: number };

/** World bounds of a screen's content, so a scrolling screen can show what lies past its box. */
function contentExtent(nodes: DesignNode[], screen: DesignNode): { width: number; height: number } {
  let [width, height] = [screen.width, screen.height];
  for (const node of nodes) {
    if (node.id === screen.id || node.alpha <= 0 || !within(nodes, node, screen.id)) continue;
    width = Math.max(width, node.x - screen.x + node.width);
    height = Math.max(height, node.y - screen.y + node.height);
  }
  return { width, height };
}

function within(nodes: DesignNode[], node: DesignNode, rootId: string) {
  const byId = new Map(nodes.map((item) => [item.id, item]));
  for (let at: DesignNode | undefined = node; at; at = at.parentId ? byId.get(at.parentId) : undefined) if (at.id === rootId) return true;
  return false;
}

/** One painted screen: its canvas, scaled to fit, with the gestures that drive the prototype. */
function Screen({ nodes, screen, images, scale, onGesture, scrollTarget }: {
  nodes: DesignNode[]; screen: DesignNode; images: ReadonlyMap<string, ImageSource>; scale: number;
  onGesture: (trigger: Trigger['type'], hitId: string | undefined, phase?: 'start' | 'end') => void;
  scrollTarget?: { id: string; nonce: number };
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const scrolling = screen.overflow;
  const extent = useMemo(() => (scrolling ? contentExtent(nodes, screen) : { width: screen.width, height: screen.height }), [nodes, screen, scrolling]);
  useEffect(() => {
    const slot = holder.current;
    if (!slot) return;
    // A scrolling screen paints its whole content; the viewport stays the screen's size.
    const grown = scrolling ? nodes.map((node) => node.id === screen.id ? {
      ...node, width: scrolling !== 'vertical' ? extent.width : node.width, height: scrolling !== 'horizontal' ? extent.height : node.height,
    } : node) : nodes;
    const ratio = window.devicePixelRatio || 1;
    const painted = renderLayer(grown, screen.id, scale * ratio, images);
    painted.style.width = `${painted.width / ratio}px`;
    painted.style.height = `${painted.height / ratio}px`;
    painted.style.display = 'block';
    slot.replaceChildren(painted);
  }, [nodes, screen.id, scrolling, extent, scale, images]);
  useEffect(() => {
    if (!scrollTarget || !scroller.current) return;
    const target = nodes.find((node) => node.id === scrollTarget.id);
    if (target) scroller.current.scrollTo({ left: (target.x - screen.x) * scale, top: (target.y - screen.y) * scale, behavior: 'smooth' });
  }, [scrollTarget, nodes, screen, scale]);
  const drag = useRef<{ at: Point; hit?: string; fired: boolean }>(undefined);
  const hover = useRef<string>(undefined);
  const worldAt = (event: PointerEvent<HTMLDivElement>): Point => {
    const box = holder.current!.getBoundingClientRect();
    return { x: screen.x + (event.clientX - box.left) / scale, y: screen.y + (event.clientY - box.top) / scale };
  };
  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const point = worldAt(event);
    return topLayerAt(nodes.filter((node) => within(nodes, node, screen.id)).map((node) => ({ ...node, interactive: true })), point)?.id;
  };
  return (
    <div ref={scroller} data-screen={screen.id} aria-label={screen.name} role="img"
      className={scrolling ? 'overflow-auto' : 'overflow-hidden'}
      style={{ width: screen.width * scale, height: screen.height * scale, overflowX: scrolling === 'vertical' ? 'hidden' : undefined, overflowY: scrolling === 'horizontal' ? 'hidden' : undefined }}
      onPointerDown={(event) => {
        const hit = pick(event);
        drag.current = { at: { x: event.clientX, y: event.clientY }, hit, fired: false };
        onGesture('press', hit, 'start');
      }}
      onPointerMove={(event) => {
        const hit = pick(event);
        if (hit !== hover.current) {
          if (hover.current) onGesture('hover', hover.current, 'end');
          hover.current = hit;
          if (hit) onGesture('hover', hit, 'start');
        }
        const pressed = drag.current;
        if (pressed && !pressed.fired && Math.hypot(event.clientX - pressed.at.x, event.clientY - pressed.at.y) > 8) {
          pressed.fired = true;
          onGesture('drag', pressed.hit);
        }
      }}
      onPointerLeave={() => { if (hover.current) onGesture('hover', hover.current, 'end'); hover.current = undefined; }}
      onPointerUp={(event) => {
        const pressed = drag.current;
        drag.current = undefined;
        onGesture('press', pressed?.hit, 'end');
        if (pressed && !pressed.fired) onGesture('click', pick(event));
      }}>
      <div ref={holder} />
    </div>
  );
}

/** A page that can be presented: its layers, flows and variable modes. */
export type PresentedPage = { id: string; name: string; nodes: DesignNode[]; flows: Flow[]; variableModes?: Record<string, string> };

/** Starting points to choose from while presenting: every flow of every page, or a page's first frame when it has none. */
function startingPoints(pages: PresentedPage[]) {
  return pages.flatMap((page) => {
    const screens = page.nodes.filter((node) => !node.parentId && ['frame', 'component', 'instance', 'section'].includes(node.kind));
    if (page.flows.length) return page.flows.filter((flow) => screens.some((screen) => screen.id === flow.startId)).map((flow) => ({ key: `${page.id}:${flow.id}`, pageId: page.id, startId: flow.startId, label: `${page.name} — ${flow.name}` }));
    return screens.length ? [{ key: `${page.id}:`, pageId: page.id, startId: screens[0].id, label: page.name }] : [];
  });
}

type Tween = { fromNodes: DesignNode[]; fromRoot: string; toRoot: string; transition: Transition; started: number };

/**
 * Full-window presentation of a prototype, starting at `startId` on `pageId`; the header switches between the flows
 * of every page. Esc closes it; R restarts. Links open in the system browser after the person clicks them.
 */
export function Presentation({ pages, pageId: initialPage, startId: initialStart, variables, images, onClose }: {
  pages: PresentedPage[]; pageId: string; startId: string; variables?: Variables; images: ReadonlyMap<string, ImageSource>; onClose: () => void;
}) {
  const [{ pageId, startId }, setOrigin] = useState({ pageId: initialPage, startId: initialStart });
  const page = pages.find((item) => item.id === pageId) ?? pages[0];
  const nodes = useMemo(() => page?.nodes ?? [], [page]);
  const pageModes = page?.variableModes;
  const points = useMemo(() => startingPoints(pages), [pages]);
  const [state, setState] = useState<PresentationState>(() => start(startId));
  const [tween, setTween] = useState<Tween>();
  const [progress, setProgress] = useState(1);
  const [leaving, setLeaving] = useState<{ id: string; key: number }>();
  const [scrollTarget, setScrollTarget] = useState<{ id: string; nonce: number }>();
  const [note, setNote] = useState('');
  const stage = useRef<HTMLDivElement>(null);
  // Keep the first paint usable while ResizeObserver establishes the stage size. A
  // synthetic 1x1 size would scale a real screen to 1% for one render and makes
  // prototype interactions race the layout measurement.
  const [size, setSize] = useState({ width: 0, height: 0 });
  const set = useMemo(() => normalize(variables), [variables]);
  const live = useMemo(() => swapInstances(applyVariables(nodes, set, pageModes ?? {}, state.variables), state.swaps), [nodes, set, pageModes, state.variables, state.swaps]);
  const liveRef = useRef(live);
  useEffect(() => { liveRef.current = live; }, [live]);
  // Smart animate: tween matching layers frame by frame until the transition ends.
  useEffect(() => {
    if (!tween) return;
    let frame = 0;
    const step = () => {
      const fraction = Math.min(1, (performance.now() - tween.started) / Math.max(1, tween.transition.duration));
      setProgress(easeAt(tween.transition.easing, fraction));
      if (fraction < 1) frame = requestAnimationFrame(step);
      else setTween(undefined);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [tween]);
  const byId = useMemo(() => new Map(live.map((node) => [node.id, node])), [live]);
  const screenId = current(state);
  const screen = byId.get(screenId);
  const scale = screen && size.width > 0 && size.height > 0
    ? Math.min(1, Math.max(0.01, (size.width - 48) / screen.width), Math.max(0.01, (size.height - 48) / screen.height))
    : 1;
  // Hover and press interactions revert when the gesture ends.
  const reverts = useRef<Map<string, PresentationState>>(new Map());
  const stateRef = useRef(state);
  useEffect(() => { stateRef.current = state; }, [state]);
  const restart = useCallback((id: string) => {
    const fresh = start(id);
    stateRef.current = fresh;
    reverts.current.clear();
    setTween(undefined);
    setState(fresh);
  }, []);

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const initial = element.getBoundingClientRect();
    if (initial.width > 0 && initial.height > 0) setSize({ width: initial.width, height: initial.height });
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const animate = useCallback((selector: string, frames: Keyframe[], transition?: Transition) => {
    if (!transition || !frames.length || transition.duration <= 0) return;
    requestAnimationFrame(() => {
      const element = stage.current?.querySelector<HTMLElement>(selector);
      element?.animate(frames, { duration: transition.duration, easing: easingCurve(transition.easing), fill: 'both' });
    });
  }, []);

  const perform = useCallback((effects: Effect[], before: DesignNode[]) => {
    for (const effect of effects) {
      const smart = effect.kind === 'show' || effect.kind === 'change' ? effect.transition : undefined;
      if (smart?.kind === 'smartAnimate' && smart.duration > 0) {
        // Layers of the screen shown before (or of the instance before Change to) move to their new state.
        const fromRoot = effect.kind === 'show' ? effect.from : current(stateRef.current);
        const toRoot = effect.kind === 'show' ? effect.to : current(stateRef.current);
        setProgress(0);
        setTween({ fromNodes: before, fromRoot, toRoot, transition: smart, started: performance.now() });
        continue;
      }
      if (effect.kind === 'change') {
        const target = `[data-current]`;
        if (effect.transition?.kind === 'dissolve') animate(target, [{ opacity: 0.4 }, { opacity: 1 }], effect.transition);
      } else if (effect.kind === 'show') {
        const transition = effect.transition;
        const frames = transition ? transitionFrames(transition, effect.back) : { incoming: [] };
        if (transition && frames.outgoing && transition.duration > 0) {
          const key = Date.now();
          setLeaving({ id: effect.from, key });
          animate('[data-leaving]', frames.outgoing, transition);
          setTimeout(() => setLeaving((previous) => (previous?.key === key ? undefined : previous)), transition.duration + 30);
        }
        animate('[data-current]', frames.incoming, transition);
      } else if (effect.kind === 'overlay') {
        animate(`[data-overlay="${CSS.escape(effect.id)}"]`, effect.transition ? transitionFrames(effect.transition).incoming : [], effect.transition);
      } else if (effect.kind === 'scroll') {
        setScrollTarget({ id: effect.id, nonce: Date.now() });
      } else if (effect.kind === 'url') {
        if (/^(https?:|mailto:)/i.test(effect.url)) {
          window.open(effect.url, '_blank', 'noopener,noreferrer');
          setNote(`Opened ${effect.url} in the browser.`);
        }
      }
    }
  }, [animate]);

  const valueOf = useCallback((id: string, overrides: Record<string, VariableValue>) => {
    if (id in overrides) return overrides[id];
    return resolve(set, id, modesFor(byId, screenId, pageModes ?? {}));
  }, [set, byId, screenId, pageModes]);
  const isScreen = useCallback((id: string) => Boolean(byId.get(id)) && !byId.get(id)!.parentId, [byId]);

  const trigger = useCallback((type: Trigger['type'], hitId: string | undefined, phase?: 'start' | 'end', key?: string) => {
    const scope = live.filter((node) => within(live, node, current(stateRef.current)) || stateRef.current.overlays.some((overlay) => within(live, node, overlay.id)));
    if ((type === 'hover' || type === 'press') && phase === 'end') {
      const before = hitId ? reverts.current.get(`${type}:${hitId}`) : undefined;
      if (hitId) reverts.current.delete(`${type}:${hitId}`);
      if (before) setState(before);
      return;
    }
    const found = reactionFor(scope, hitId, type, key);
    if (!found) {
      // A click outside an overlay that allows it closes the overlay.
      const top = stateRef.current.overlays.at(-1);
      if (type === 'click' && top?.closeOnOutside && !(hitId && within(live, byId.get(hitId)!, top.id))) {
        setState((previous) => ({ ...previous, overlays: previous.overlays.slice(0, -1) }));
      }
      return;
    }
    const result = runActions(stateRef.current, found.reaction.actions, valueOf, isScreen, instanceOf(scope, found.node.id));
    if (type === 'hover' || type === 'press') reverts.current.set(`${type}:${hitId}`, stateRef.current);
    const before = liveRef.current;
    stateRef.current = result.state;
    setState(result.state);
    perform(result.effects, before);
  }, [live, byId, valueOf, isScreen, perform]);

  // After-delay interactions start when their screen (or overlay) appears.
  useEffect(() => {
    const ids = [screenId, ...state.overlays.map((overlay) => overlay.id)];
    const timers = live.filter((node) => ids.some((id) => within(live, node, id))).flatMap((node) => (node.reactions ?? []).flatMap((reaction) => reaction.trigger.type === 'afterDelay'
      ? [setTimeout(() => {
          const result = runActions(stateRef.current, reaction.actions, valueOf, isScreen, instanceOf(liveRef.current, node.id));
          const before = liveRef.current;
          stateRef.current = result.state;
          setState(result.state);
          perform(result.effects, before);
        }, reaction.trigger.delay)]
      : []));
    return () => timers.forEach(clearTimeout);
    // Restart timers only when the visible screens change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screenId, state.overlays.length, pageId]);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); return; }
      if (event.key.toLowerCase() === 'r' && !event.metaKey && !event.ctrlKey && !event.altKey && !live.some((node) => node.reactions?.some((reaction) => reaction.trigger.type === 'key' && reaction.trigger.key.toLowerCase() === 'r'))) {
        restart(startId);
        return;
      }
      const scope = live.filter((node) => within(live, node, current(stateRef.current)));
      const withKey = scope.find((node) => node.reactions?.some((reaction) => reaction.trigger.type === 'key' && reaction.trigger.key.toLowerCase() === event.key.toLowerCase()));
      if (withKey) { event.preventDefault(); trigger('key', withKey.id, undefined, event.key); }
    };
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
  }, [live, onClose, startId, trigger, restart]);

  const choose = (key: string) => {
    const point = points.find((item) => item.key === key);
    if (!point) return;
    setOrigin({ pageId: point.pageId, startId: point.startId });
    restart(point.startId);
  };
  const shown = tween && screen ? smartAnimate(tween.fromNodes, tween.fromRoot, live, tween.toRoot, progress) : live;
  const leavingScreen = leaving ? byId.get(leaving.id) : undefined;
  const chosen = points.find((item) => item.pageId === pageId && item.startId === startId)?.key ?? '';
  return (
    <div role="dialog" aria-modal="true" aria-label="Prototype presentation" className="fixed inset-0 z-50 flex flex-col bg-neutral-950 text-neutral-100">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-white/10 px-3 text-sm">
        {points.length > 1 && (
          <select aria-label="Flow" className="h-7 max-w-56 rounded-md border border-white/15 bg-neutral-900 px-2 text-xs" value={chosen} onChange={(event) => choose(event.currentTarget.value)}>
            {!chosen && <option value="">{page?.name ?? 'Page'}</option>}
            {points.map((point) => <option key={point.key} value={point.key}>{point.label}</option>)}
          </select>
        )}
        <span className="min-w-0 flex-1 truncate" aria-live="polite">{screen?.name ?? 'Missing screen'}</span>
        {note && <span role="status" className="truncate text-xs text-neutral-400">{note}</span>}
        <Button type="button" variant="ghost" size="sm" onClick={() => restart(startId)} title="Restart (R)"><RotateCcw className="size-4" />Restart</Button>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Close presentation" title="Close (Esc)" onClick={onClose}><X className="size-4" /></Button>
      </header>
      <div ref={stage} className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
        {leavingScreen && <div data-leaving className="absolute"><Screen nodes={live} screen={leavingScreen} images={images} scale={scale} onGesture={() => {}} /></div>}
        {screen ? (
          <div data-current key={screenId} className="relative">
            <Screen nodes={shown} screen={screen} images={images} scale={scale} onGesture={trigger} scrollTarget={scrollTarget} />
          </div>
        ) : <p className="text-sm text-neutral-400">This screen no longer exists.</p>}
        {state.overlays.map((overlay) => {
          const frame = byId.get(overlay.id);
          if (!frame) return null;
          return (
            <div key={overlay.id} className="absolute inset-0 flex items-center justify-center bg-black/40"
              onPointerUp={(event) => { if (event.target === event.currentTarget && overlay.closeOnOutside) setState((previous) => ({ ...previous, overlays: previous.overlays.filter((item) => item.id !== overlay.id) })); }}>
              <div data-overlay={overlay.id}><Screen nodes={live} screen={frame} images={images} scale={scale} onGesture={trigger} scrollTarget={scrollTarget} /></div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
