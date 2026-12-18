// Styling a selection of a text layer: text ranges are kept as non-overlapping runs of code points, each with the
// style it sets over the layer's own. Pure, so the canvas text editor and tests share it.
import type { TextRange } from '../features/design/client';

export type RangeStyle = Omit<TextRange, 'start' | 'end'>;
const KEYS = ['fill', 'fontFamily', 'fontWeight', 'fontSize', 'italic', 'letterSpacing', 'decoration'] as const;

/** Code-point offset of a UTF-16 offset in `text`, as a textarea's selection reports it. */
export function codePointOffset(text: string, utf16: number): number {
  return Array.from(text.slice(0, utf16)).length;
}

/** The style each character has from the ranges (later ranges win where they overlap). */
function perCharacter(ranges: readonly TextRange[], length: number): RangeStyle[] {
  const styles: RangeStyle[] = Array.from({ length }, () => ({}));
  for (const range of ranges) {
    for (let at = Math.max(0, range.start); at < Math.min(length, range.end); at++) {
      for (const key of KEYS) if (range[key] !== undefined) (styles[at] as Record<string, unknown>)[key] = range[key];
    }
  }
  return styles;
}

const same = (left: RangeStyle, right: RangeStyle) => KEYS.every((key) => left[key] === right[key]);

/**
 * Apply `patch` to characters `start` to `end` (code points). A key set to undefined removes that override, so the
 * layer's own value shows again. Returns the minimal list of runs; unstyled runs are dropped.
 */
export function styleRange(ranges: readonly TextRange[], length: number, start: number, end: number, patch: Partial<RangeStyle>): TextRange[] {
  const styles = perCharacter(ranges, length);
  for (let at = Math.max(0, start); at < Math.min(length, end); at++) {
    const next = { ...styles[at] } as Record<string, unknown>;
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === false && key === 'italic' || value === 'none' && key === 'decoration') delete next[key];
      else next[key] = value;
    }
    styles[at] = next as RangeStyle;
  }
  const result: TextRange[] = [];
  for (let at = 0; at < length;) {
    let stop = at + 1;
    while (stop < length && same(styles[stop], styles[at])) stop++;
    if (KEYS.some((key) => styles[at][key] !== undefined)) result.push({ start: at, end: stop, ...styles[at] });
    at = stop;
  }
  return result.slice(0, 1024);
}

/** The value a style key has on every character of a selection, or undefined when it is mixed or unset. */
export function selectionStyle<K extends keyof RangeStyle>(ranges: readonly TextRange[], length: number, start: number, end: number, key: K): RangeStyle[K] | undefined {
  const styles = perCharacter(ranges, length).slice(Math.max(0, start), Math.min(length, end));
  if (!styles.length) return undefined;
  const first = styles[0][key];
  return styles.every((style) => style[key] === first) ? first : undefined;
}

/** Ranges moved to follow a text edit from `before` to `after` (one changed span between a common prefix and suffix). */
export function followEdit(ranges: readonly TextRange[], before: string, after: string): TextRange[] {
  const a = Array.from(before);
  const b = Array.from(after);
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
  const removedEnd = a.length - suffix;
  const delta = b.length - a.length;
  const move = (offset: number, isEnd: boolean) => {
    if (offset < prefix || (offset === prefix && !isEnd)) return offset;
    if (offset >= removedEnd) return offset + delta;
    return isEnd ? prefix + (b.length - suffix - prefix) : prefix;
  };
  return ranges.map((range) => ({ ...range, start: move(range.start, false), end: move(range.end, true) })).filter((range) => range.end > range.start);
}
