import { useLayoutEffect, useRef, useState } from 'react';
import { cornersOf, type Corners } from '@/lib/design-corners';

/** A dashed border drawn inside its box, like the generated Flutter painter: dash lengths are kept and corners may differ. */
export function DashedBorder({ color, width, dashes, corners }: { color: string; width: number; dashes: string; corners: Corners }) {
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const even = corners.every((radius) => radius === corners[0]);
  useLayoutEffect(() => {
    const box = svg.current?.parentElement;
    if (even || !box) return;
    // Layout sizes, so the canvas zoom does not count twice.
    const measure = () => setSize((was) => (was.width === box.offsetWidth && was.height === box.offsetHeight ? was : { width: box.offsetWidth, height: box.offsetHeight }));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [even]);
  const edge = width / 2, right = size.width - edge, bottom = size.height - edge;
  const [a, b, c, d] = cornersOf({ ...size, cornerRadius: 0, cornerRadii: corners }).map((radius) => Math.max(0, radius - edge));
  const line = { fill: 'none', stroke: color, strokeWidth: width, strokeDasharray: dashes };
  return (
    <svg ref={svg} data-dashed-border="" aria-hidden style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', overflow: 'visible', pointerEvents: 'none' }}>
      {even ? <rect {...line} style={{ x: edge, y: edge, width: `calc(100% - ${width}px)`, height: `calc(100% - ${width}px)`, rx: Math.max(0, corners[0] - edge) }} />
        : right > edge && bottom > edge && (
          <path {...line} d={`M${edge + a} ${edge} H${right - b} A${b} ${b} 0 0 1 ${right} ${edge + b} V${bottom - c} A${c} ${c} 0 0 1 ${right - c} ${bottom} H${edge + d} A${d} ${d} 0 0 1 ${edge} ${bottom - d} V${edge + a} A${a} ${a} 0 0 1 ${edge + a} ${edge} Z`} />
        )}
    </svg>
  );
}
