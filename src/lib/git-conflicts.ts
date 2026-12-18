// Merge-conflict markers in a working-tree file, as Git writes them (merge and diff3/zdiff3 styles):
//
//   <<<<<<< ours-label
//   current (ours) lines
//   ||||||| base-label        (diff3 only)
//   base lines
//   =======
//   incoming (theirs) lines
//   >>>>>>> theirs-label
//
// Lines keep their own endings (LF or CRLF), so a resolved file is written back byte-for-byte outside the hunks.

export type ConflictHunk = {
  type: 'conflict';
  index: number;
  /** 1-based line of the <<<<<<< marker. */
  line: number;
  oursLabel: string;
  theirsLabel: string;
  baseLabel: string | null;
  ours: string;
  theirs: string;
  /** Common ancestor text (diff3 style), or null when the file has no base section. */
  base: string | null;
};
export type ConflictSegment = { type: 'text'; text: string } | ConflictHunk;
export type ParsedConflicts = { segments: ConflictSegment[]; hunks: ConflictHunk[]; malformed: string | null };
export type ConflictChoice = 'ours' | 'theirs' | 'both';

const START = /^<{7}(?: (.*?))?\r?\n?$/;
const BASE = /^\|{7}(?: (.*?))?\r?\n?$/;
const SPLIT = /^={7}\r?\n?$/;
const END = /^>{7}(?: (.*?))?\r?\n?$/;

/** Lines with their line endings. */
function lines(text: string) {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

export function hasConflictMarkers(text: string) {
  return /^<{7}(?: |\r?$)/m.test(text) || /^>{7}(?: |\r?$)/m.test(text);
}

export function parseConflicts(text: string): ParsedConflicts {
  const segments: ConflictSegment[] = [];
  const hunks: ConflictHunk[] = [];
  let plain = '';
  let hunk: ConflictHunk | null = null;
  let part: 'ours' | 'base' | 'theirs' = 'ours';
  const all = lines(text);
  for (let index = 0; index < all.length; index++) {
    const line = all[index];
    if (!hunk) {
      const start = START.exec(line);
      if (!start) { plain += line; continue; }
      if (plain) segments.push({ type: 'text', text: plain });
      plain = '';
      hunk = { type: 'conflict', index: hunks.length, line: index + 1, oursLabel: start[1] ?? '', theirsLabel: '', baseLabel: null, ours: '', theirs: '', base: null };
      part = 'ours';
      continue;
    }
    if (START.test(line)) return { segments: [{ type: 'text', text }], hunks: [], malformed: `A conflict starting at line ${hunk.line} opens again at line ${index + 1} before it ends.` };
    const base = part === 'ours' ? BASE.exec(line) : null;
    if (base) { part = 'base'; hunk.base = ''; hunk.baseLabel = base[1] ?? ''; continue; }
    if (part !== 'theirs' && SPLIT.test(line)) { part = 'theirs'; continue; }
    const end = part === 'theirs' ? END.exec(line) : null;
    if (end) {
      hunk.theirsLabel = end[1] ?? '';
      segments.push(hunk);
      hunks.push(hunk);
      hunk = null;
      continue;
    }
    if (part === 'ours') hunk.ours += line;
    else if (part === 'base') hunk.base += line;
    else hunk.theirs += line;
  }
  if (hunk) return { segments: [{ type: 'text', text }], hunks: [], malformed: `The conflict starting at line ${hunk.line} has no closing >>>>>>> marker.` };
  if (plain) segments.push({ type: 'text', text: plain });
  return { segments, hunks, malformed: null };
}

function ending(text: string) {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

/** The text a hunk becomes for a choice. Both keeps current then incoming, joined on a line break. */
export function hunkText(hunk: ConflictHunk, choice: ConflictChoice) {
  if (choice === 'ours') return hunk.ours;
  if (choice === 'theirs') return hunk.theirs;
  if (!hunk.ours || !hunk.theirs || /\n$/.test(hunk.ours)) return hunk.ours + hunk.theirs;
  return hunk.ours + ending(hunk.theirs) + hunk.theirs;
}

/** The file with every chosen hunk replaced; hunks without a choice keep their markers. */
export function resolveConflicts(parsed: ParsedConflicts, choices: (ConflictChoice | null | undefined)[], source?: string) {
  let out = '';
  for (const segment of parsed.segments) {
    if (segment.type === 'text') { out += segment.text; continue; }
    const choice = choices[segment.index];
    if (choice) { out += hunkText(segment, choice); continue; }
    const eol = ending(source ?? segment.ours + segment.theirs);
    out += `<<<<<<<${segment.oursLabel ? ` ${segment.oursLabel}` : ''}${eol}${segment.ours}`;
    if (segment.base !== null) out += `|||||||${segment.baseLabel ? ` ${segment.baseLabel}` : ''}${eol}${segment.base}`;
    out += `=======${eol}${segment.theirs}>>>>>>>${segment.theirsLabel ? ` ${segment.theirsLabel}` : ''}${eol}`;
  }
  return out;
}
