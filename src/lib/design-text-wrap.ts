// Line breaking for text layers: greedy wrapping of styled text to a width, with no knowledge of fonts (the caller
// measures). Shared by the canvas, the text editor's live view and the SVG, PNG and PDF exporters.

/** A stretch of characters with one style. */
export type Piece<S> = { text: string; style: S };
/** One laid out line. `last` marks the end of a paragraph, where paragraph spacing applies; `rtl` its direction. */
export type WrappedLine<S> = { pieces: Piece<S>[]; last: boolean; rtl: boolean; truncated?: boolean };

const rtlScript = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;
/** The base direction of a line, from its first strongly directional character. */
export function lineDirection(text: string): 'ltr' | 'rtl' {
  const strong = /\p{L}/u.exec(text)?.[0];
  return strong && rtlScript.test(strong) ? 'rtl' : 'ltr';
}

// Scripts written without spaces: Chinese and Japanese break between characters, the others between dictionary words.
const ideographic = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const dictionary = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
// Punctuation that may not start a line, and that may not end one.
const closing = /^[\p{Pe}\p{Pf}、。，．：；？！ー々ぁぃぅぇぉっゃゅょァィゥェォッャュョ…‥]/u;
const opening = /[\p{Ps}\p{Pi}]$/u;
// Only these spaces allow a break; a no-break space joins its words.
const breakingSpace = /[ \t\u1680\u2000-\u2006\u2008-\u200a\u200b\u205f\u3000]/;

const segmenters = new Map<string, Intl.Segmenter>();
function segment(text: string, granularity: 'grapheme' | 'word'): string[] {
  let segmenter = segmenters.get(granularity);
  if (!segmenter) segmenters.set(granularity, segmenter = new Intl.Segmenter(undefined, { granularity }));
  return Array.from(segmenter.segment(text), (entry) => entry.segment);
}

/** Split a paragraph into unbreakable parts; a line may break after any part. Spaces stay with the part before them. */
export function breakParts(text: string): string[] {
  const words: string[] = [];
  let current = '';
  const characters = Array.from(text);
  characters.forEach((character, index) => {
    current += character;
    const next = characters[index + 1];
    if (next === undefined || breakingSpace.test(next)) return;
    // After spaces, or after a hyphen or dash inside a word ("well-known", but not "-5" or "--flag").
    const afterHyphen = /[-\u2010\u2013\u2014]/.test(character) && /[\p{L}\p{N}]/u.test(characters[index - 1] ?? '') && /\p{L}/u.test(next);
    if (breakingSpace.test(character) || afterHyphen) { words.push(current); current = ''; }
  });
  if (current) words.push(current);
  return words.flatMap((word) => {
    if (!ideographic.test(word) && !dictionary.test(word)) return [word];
    const parts: string[] = [];
    let held = '';
    for (const entry of segment(word, dictionary.test(word) ? 'word' : 'grapheme')) {
      const before = parts.at(-1);
      const joins = before !== undefined && (closing.test(entry) || opening.test(before) || breakingSpace.test(entry[0])
        || (!ideographic.test(entry) && !dictionary.test(entry) && !ideographic.test(before) && !dictionary.test(before)));
      if (joins) parts[parts.length - 1] += entry;
      else parts.push(held + entry);
      held = '';
    }
    return parts;
  });
}

const trimEnd = (text: string) => {
  let end = text.length;
  while (end > 0 && breakingSpace.test(text[end - 1])) end--;
  return text.slice(0, end);
};

/** Cut a range of characters (UTF-16 offsets) out of a paragraph's pieces. */
function slice<S>(pieces: Piece<S>[], start: number, end: number): Piece<S>[] {
  const out: Piece<S>[] = [];
  let at = 0;
  for (const piece of pieces) {
    const [from, to] = [Math.max(start, at), Math.min(end, at + piece.text.length)];
    if (to > from) out.push({ text: piece.text.slice(from - at, to - at), style: piece.style });
    at += piece.text.length;
  }
  return out;
}

/**
 * Wrap paragraphs to a width. Words move whole; one wider than the line breaks between characters. Spaces at a
 * break hang past the edge and are not part of the line. `width` absent keeps one line per paragraph. With
 * `maxLines`, the last line is cut with an ellipsis when text is left over or it does not fit by itself.
 */
export function wrapParagraphs<S>(
  paragraphs: Piece<S>[][],
  measure: (text: string, style: S) => number,
  { width, maxLines, ellipsisWidth = width }: { width?: number; maxLines?: number; ellipsisWidth?: number },
): WrappedLine<S>[] {
  const lines: WrappedLine<S>[] = [];
  const limit = maxLines ?? Infinity;
  const widthOf = (pieces: Piece<S>[]) => pieces.reduce((sum, piece) => sum + measure(piece.text, piece.style), 0);
  // Rounding in saved boxes must not push a word to the next line.
  const room = width === undefined ? Infinity : width + 0.5;
  let cut = false;
  for (const pieces of paragraphs) {
    if (lines.length >= limit) { cut = true; break; }
    const text = pieces.map((piece) => piece.text).join('');
    const rtl = lineDirection(text) === 'rtl';
    const full = text.length;
    if (room === Infinity || widthOf(slice(pieces, 0, trimEnd(text).length)) <= room) {
      lines.push({ pieces, last: true, rtl });
      continue;
    }
    // Split once; a part cut in the middle leaves its rest at the front.
    const parts = breakParts(text);
    let next = 0;
    let start = 0;
    while (start < full) {
      // The last allowed line takes everything left; the ellipsis below cuts it.
      if (lines.length === limit - 1) { lines.push({ pieces: slice(pieces, start, full), last: true, rtl }); break; }
      let end = start;
      let used = 0;
      for (; next < parts.length; next++) {
        const part = parts[next];
        const visible = widthOf(slice(pieces, end, end + trimEnd(part).length));
        if (used + visible > room) break;
        used += widthOf(slice(pieces, end, end + part.length));
        end += part.length;
      }
      if (end === start) {
        // A word wider than the line: as many characters as fit, at least one.
        const word = parts[next];
        for (const character of segment(word, 'grapheme')) {
          if (end > start && widthOf(slice(pieces, start, end + character.length)) > room) break;
          end += character.length;
        }
        // Spaces after the piece hang with it.
        while (end < start + word.length && breakingSpace.test(text[end])) end++;
        if (end - start >= word.length) next++;
        else parts[next] = word.slice(end - start);
      }
      const done = end >= full;
      const shown = done ? full : start + trimEnd(text.slice(start, end)).length;
      lines.push({ pieces: slice(pieces, start, shown), last: done, rtl });
      start = end;
    }
  }
  const last = lines.at(-1);
  if (maxLines !== undefined && last && ellipsisWidth !== undefined && (cut || widthOf(last.pieces) > ellipsisWidth)) {
    const text = last.pieces.map((piece) => piece.text).join('');
    const characters = segment(text, 'grapheme');
    const style = (end: number) => slice(last.pieces, Math.max(0, end - 1), Math.max(1, end))[0]?.style ?? last.pieces[0]?.style;
    let end = text.length;
    const fits = (at: number) => {
      const kept = slice(last.pieces, 0, at);
      const mark = style(at);
      if (kept.length && mark === kept.at(-1)!.style) kept[kept.length - 1] = { ...kept.at(-1)!, text: `${kept.at(-1)!.text}…` };
      return widthOf(kept) <= ellipsisWidth;
    };
    while (characters.length && !fits(end)) end -= characters.pop()!.length;
    const kept = slice(last.pieces, 0, trimEnd(text.slice(0, end)).length);
    const mark = style(end);
    if (kept.length) kept[kept.length - 1] = { ...kept.at(-1)!, text: `${kept.at(-1)!.text}…` };
    else if (last.pieces.length) kept.push({ text: '…', style: mark });
    lines[lines.length - 1] = { ...last, pieces: kept, truncated: true };
  }
  return lines;
}
