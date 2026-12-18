'use client';

import { useState, type PointerEvent } from 'react';
import type { RulerGuide } from './client';

type View = { x: number; y: number; scale: number };
/** Thickness of a ruler in px. */
export const rulerSize = 20;

/** Distance between labelled ruler marks: 1, 2 or 5 times a power of ten, at least 50 px apart on screen. */
export function rulerStep(scale: number) {
  const least = 50 / scale;
  const power = 10 ** Math.floor(Math.log10(least));
  return ([1, 2, 5, 10].find((factor) => factor * power >= least) ?? 10) * power;
}

function Ruler({ axis, view, length }: { axis: 'x' | 'y'; view: View; length: number }) {
  const step = rulerStep(view.scale);
  const origin = axis === 'x' ? view.x : view.y;
  const marks: number[] = [];
  for (let value = Math.ceil(-origin / view.scale / step) * step; value * view.scale + origin < length; value += step) marks.push(Math.round(value * 1000) / 1000);
  const horizontal = axis === 'x';
  return (
    <svg aria-hidden className="block size-full" width={horizontal ? length : rulerSize} height={horizontal ? rulerSize : length}>
      {marks.map((value) => {
        const at = value * view.scale + origin;
        return (
          <g key={value} transform={horizontal ? `translate(${at} 0)` : `translate(0 ${at})`}>
            <line x1={horizontal ? 0 : 14} x2={horizontal ? 0 : rulerSize} y1={horizontal ? 14 : 0} y2={horizontal ? rulerSize : 0} stroke="currentColor" />
            <text fontSize={9} fill="currentColor" {...(horizontal ? { x: 3, y: 10 } : { x: -3, y: 10, transform: 'rotate(-90)', textAnchor: 'end' })}>{value}</text>
          </g>
        );
      })}
    </svg>
  );
}

/**
 * Rulers and guides over the canvas. Dragging out of a ruler makes a guide, dragging a guide moves it, and dropping
 * it back on its ruler (or pressing Delete on it) removes it. Guides snap to whole pixels.
 */
export function Rulers({ view, size, guides, disabled, onChange }: {
  view: View; size: { width: number; height: number }; guides: RulerGuide[]; disabled: boolean; onChange: (guides: RulerGuide[]) => void;
}) {
  // The guide being dragged: its index, or -1 while a new one is pulled out of a ruler.
  const [drag, setDrag] = useState<{ index: number; axis: 'x' | 'y'; offset: number }>();
  const offsetOf = (event: PointerEvent<HTMLElement>, axis: 'x' | 'y') => {
    const box = event.currentTarget.closest('[data-rulers]')!.getBoundingClientRect();
    return axis === 'x' ? event.clientX - box.left : event.clientY - box.top;
  };
  const toPosition = (axis: 'x' | 'y', offset: number) => Math.round((offset - (axis === 'x' ? view.x : view.y)) / view.scale);
  const handlers = (index: number, axis: 'x' | 'y') => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || disabled) return;
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      setDrag({ index, axis, offset: offsetOf(event, axis) });
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => { if (drag) setDrag({ ...drag, offset: offsetOf(event, drag.axis) }); },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      if (!drag) return;
      const offset = offsetOf(event, drag.axis);
      setDrag(undefined);
      const position = toPosition(drag.axis, offset);
      const inside = offset > rulerSize;
      if (drag.index < 0) { if (inside) onChange([...guides, { axis: drag.axis, position }]); return; }
      if (!inside) onChange(guides.filter((_, at) => at !== drag.index));
      else if (position !== guides[drag.index].position) onChange(guides.map((guide, at) => at === drag.index ? { ...guide, position } : guide));
    },
    onPointerCancel: () => setDrag(undefined),
  });
  const line = (guide: RulerGuide, index: number) => {
    const active = drag?.index === index;
    const offset = active ? drag.offset : guide.position * view.scale + (guide.axis === 'x' ? view.x : view.y);
    const shown = active ? toPosition(guide.axis, offset) : guide.position;
    const vertical = guide.axis === 'x';
    if (offset < rulerSize && !active) return null;
    return (
      <div key={index} role="separator" tabIndex={0} aria-orientation={vertical ? 'vertical' : 'horizontal'} aria-label={`${vertical ? 'Vertical' : 'Horizontal'} guide at ${shown}`} title={`${shown} · drag to move, drop on the ruler to remove`}
        aria-valuenow={shown} {...(index >= 0 ? handlers(index, guide.axis) : {})}
        onKeyDown={(event) => {
          if (event.key !== 'Delete' && event.key !== 'Backspace') return;
          event.preventDefault();
          event.stopPropagation();
          onChange(guides.filter((_, at) => at !== index));
        }}
        className={`pointer-events-auto absolute touch-none outline-none focus-visible:bg-primary/30 ${vertical ? 'inset-y-0 w-[5px] -translate-x-1/2 cursor-ew-resize' : 'inset-x-0 h-[5px] -translate-y-1/2 cursor-ns-resize'}`}
        style={vertical ? { left: offset } : { top: offset }}>
        <span aria-hidden className={`absolute bg-[#f24822] ${vertical ? 'inset-y-0 left-1/2 w-px' : 'inset-x-0 top-1/2 h-px'}`} />
        {active && <span className={`absolute rounded bg-[#f24822] px-1 text-[10px] text-white ${vertical ? 'left-2 top-6' : 'left-6 top-2'}`}>{shown}</span>}
      </div>
    );
  };
  return (
    <div data-rulers className="pointer-events-none absolute inset-0 z-[5] overflow-hidden text-[#8b8f9c]">
      {guides.map(line)}
      {drag?.index === -1 && line({ axis: drag.axis, position: toPosition(drag.axis, drag.offset) }, -1)}
      <div aria-label="Horizontal ruler" role="img" title="Drag down to add a guide" {...handlers(-1, 'y')} className="pointer-events-auto absolute inset-x-0 top-0 cursor-ns-resize touch-none border-b border-border bg-card" style={{ height: rulerSize }}><Ruler axis="x" view={view} length={size.width} /></div>
      <div aria-label="Vertical ruler" role="img" title="Drag right to add a guide" {...handlers(-1, 'x')} className="pointer-events-auto absolute inset-y-0 left-0 cursor-ew-resize touch-none border-r border-border bg-card" style={{ width: rulerSize }}><Ruler axis="y" view={view} length={size.height} /></div>
      <div aria-hidden className="pointer-events-auto absolute left-0 top-0 border-b border-r border-border bg-card" style={{ width: rulerSize, height: rulerSize }} />
    </div>
  );
}
