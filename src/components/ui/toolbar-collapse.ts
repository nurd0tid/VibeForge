'use client';

import { useCallback, useLayoutEffect, useRef, useState } from 'react';

/**
 * Priority collapse for a single-line toolbar: when the row is too narrow, optional items leave the row in `order`
 * (first id first) and the caller shows them in an overflow menu instead. Nothing wraps, shrinks under its content or
 * overlaps.
 *
 * Mark the row's elements:
 * - `data-toolbar-item="id"`: optional; collapsed in `order` order. It may also sit inside an always-visible child (a label
 *   inside a button); add `data-toolbar-extra="px"` for the gap it leaves behind and list it in `nested`.
 * - `data-toolbar-min="px"` on a direct child: flexible (it truncates); it counts as this minimum width.
 * - `data-toolbar-overflow`: the overflow button, present only while something is collapsed (`overflowWidth`).
 * - Any other direct child counts at its measured width.
 *
 * `order` must list only the items that apply right now. Widths are re-measured whenever an item is shown, and the row
 * is observed for size changes, so the result follows pane resizing, label changes and font loading.
 */
export function useToolbarCollapse(order: readonly string[], { estimates = {}, nested = [], overflowWidth = 28 }: { estimates?: Record<string, number>; nested?: readonly string[]; overflowWidth?: number } = {}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const widths = useRef<Record<string, number>>({});
  const [collapsed, setCollapsed] = useState(0);
  const key = order.join('|');
  const nestedKey = nested.join('|');
  const estimateKey = JSON.stringify(estimates);

  const compute = useCallback(() => {
    const row = rowRef.current;
    if (!row || !row.isConnected) return;
    const ids = key ? key.split('|') : [];
    const nestedIds = new Set(nestedKey ? nestedKey.split('|') : []);
    const fallback = JSON.parse(estimateKey) as Record<string, number>;
    const style = getComputedStyle(row);
    const gap = parseFloat(style.columnGap) || 0;
    const available = row.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
    if (available <= 0) return;
    const shownNested: Record<string, number> = {};
    for (const element of row.querySelectorAll<HTMLElement>('[data-toolbar-item]')) {
      const id = element.dataset.toolbarItem!;
      const width = element.getBoundingClientRect().width + (Number(element.dataset.toolbarExtra) || 0);
      widths.current[id] = width;
      if (nestedIds.has(id)) shownNested[id] = width;
    }
    let base = 0;
    let count = 0;
    for (const child of Array.from(row.children) as HTMLElement[]) {
      if (child.dataset.toolbarItem || child.hasAttribute('data-toolbar-overflow')) continue;
      if (getComputedStyle(child).display === 'none') continue;
      count++;
      if (child.dataset.toolbarMin !== undefined) { base += Number(child.dataset.toolbarMin) || 0; continue; }
      let width = child.getBoundingClientRect().width;
      // A nested optional item that is shown is counted on its own below, not as part of its parent.
      for (const inner of child.querySelectorAll<HTMLElement>('[data-toolbar-item]')) if (nestedIds.has(inner.dataset.toolbarItem!)) width -= shownNested[inner.dataset.toolbarItem!] ?? 0;
      base += width;
    }
    const need = (hidden: number) => {
      let total = base;
      let items = count;
      for (const id of ids.slice(hidden)) {
        total += widths.current[id] ?? fallback[id] ?? 28;
        if (!nestedIds.has(id)) items++;
      }
      if (hidden > 0 && ids.slice(0, hidden).some((id) => !nestedIds.has(id))) { total += overflowWidth; items++; }
      return total + gap * Math.max(0, items - 1);
    };
    let next = ids.length;
    for (let hidden = 0; hidden <= ids.length; hidden++) {
      if (need(hidden) <= available + 0.5) { next = hidden; break; }
    }
    setCollapsed((current) => (current === next ? current : next));
  }, [key, nestedKey, estimateKey, overflowWidth]);

  // After every render: a shown item may have changed width (a longer label, a different picker).
  useLayoutEffect(() => { compute(); });
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => compute());
    observer.observe(row);
    return () => observer.disconnect();
  }, [compute]);

  const ids = key ? key.split('|') : [];
  const hiddenIds = ids.slice(0, Math.min(collapsed, ids.length));
  const isHidden = (id: string) => hiddenIds.includes(id);
  const nestedSet = new Set(nested);
  return { rowRef, isHidden, hiddenIds, hasOverflow: hiddenIds.some((id) => !nestedSet.has(id)) };
}
