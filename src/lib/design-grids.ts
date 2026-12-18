// Layout grids of a frame: column and row bands, and square grid lines, in the frame's local box.
import type { LayoutGrid } from '@/features/design/client';

export type Band = { x: number; y: number; width: number; height: number };

/** Positions and sizes of `count` bands across `length`, as the reference's column and row grids place them. */
function bands(grid: LayoutGrid, length: number): { start: number; size: number }[] {
  const gutter = Math.max(0, grid.gutter);
  const offset = Math.max(0, grid.offset);
  if (grid.align === 'stretch') {
    const count = Math.max(1, grid.count ?? 1);
    const size = (length - 2 * offset - gutter * (count - 1)) / count;
    if (size <= 0) return [];
    return Array.from({ length: count }, (_, index) => ({ start: offset + index * (size + gutter), size }));
  }
  const size = Math.max(0, grid.size);
  if (size <= 0) return [];
  const count = Math.max(1, grid.count ?? Math.floor((length - offset + gutter) / (size + gutter)));
  const total = count * size + (count - 1) * gutter;
  const first = grid.align === 'min' ? offset : grid.align === 'max' ? length - offset - total : (length - total) / 2 + offset;
  return Array.from({ length: count }, (_, index) => ({ start: first + index * (size + gutter), size }));
}

/** Column or row bands of a grid within a box. */
export function gridBands(grid: LayoutGrid, width: number, height: number): Band[] {
  if (grid.pattern === 'columns') return bands(grid, width).map(({ start, size }) => ({ x: start, y: 0, width: size, height }));
  if (grid.pattern === 'rows') return bands(grid, height).map(({ start, size }) => ({ x: 0, y: start, width, height: size }));
  return [];
}

/** Line offsets of a square grid within a box (vertical lines' x, horizontal lines' y), capped for very fine grids. */
export function gridLines(grid: LayoutGrid, width: number, height: number): { xs: number[]; ys: number[] } {
  if (grid.pattern !== 'grid' || grid.size < 1) return { xs: [], ys: [] };
  const along = (length: number) => {
    const lines: number[] = [];
    for (let at = grid.size; at < length && lines.length < 2000; at += grid.size) lines.push(at);
    return lines;
  };
  return { xs: along(width), ys: along(height) };
}

/** A new grid of each kind with the reference's defaults. */
export function defaultGrid(pattern: LayoutGrid['pattern']): LayoutGrid {
  if (pattern === 'grid') return { pattern, size: 10, gutter: 0, offset: 0, align: 'stretch', color: '#ff00001a' };
  return { pattern, count: 5, size: 64, gutter: 20, offset: 0, align: 'stretch', color: '#ff00001a' };
}
