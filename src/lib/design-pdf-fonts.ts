// Fonts for PDF export: read a TrueType or OpenType face (also from a collection), map characters to glyphs,
// subset TrueType outlines to the glyphs used, and write the PDF objects of an embedded Type 0 font.
// Faces whose license forbids embedding (OS/2 fsType) are refused, as the license bits require.

export type FontFace = {
  postscriptName: string;
  /** TrueType (glyf) outlines can be subset; CFF (OpenType) outlines are embedded whole. */
  cff: boolean;
  unitsPerEm: number;
  numGlyphs: number;
  ascent: number;
  descent: number;
  capHeight: number;
  italicAngle: number;
  bbox: [number, number, number, number];
  fixedPitch: boolean;
  /** OS/2 embedding permissions. */
  fsType: number;
  /** Glyph for a Unicode code point; 0 (.notdef) when the face has none. */
  glyphFor: (codePoint: number) => number;
  /** Advance width of a glyph in font units. */
  advance: (glyph: number) => number;
  /** Table bytes by tag. */
  tables: Map<string, Uint8Array>;
};

export type Embedding = 'allowed' | 'restricted' | 'bitmapOnly';

const tag = (view: DataView, at: number) => String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));

function readTables(bytes: Uint8Array, start: number): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(start + 4);
  const tables = new Map<string, Uint8Array>();
  for (let index = 0; index < count; index++) {
    const record = start + 12 + index * 16;
    const offset = view.getUint32(record + 8);
    const length = view.getUint32(record + 12);
    if (offset + length > bytes.length) throw new Error('The font file is truncated.');
    tables.set(tag(view, record), bytes.subarray(offset, offset + length));
  }
  return tables;
}

/** The PostScript name (name ID 6) of a face. */
function postscriptNameOf(tables: Map<string, Uint8Array>): string {
  const table = tables.get('name');
  if (!table) return '';
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const count = view.getUint16(2);
  const strings = view.getUint16(4);
  for (let index = 0; index < count; index++) {
    const record = 6 + index * 12;
    const [platform, , , nameId, length, offset] = [0, 2, 4, 6, 8, 10].map((at) => view.getUint16(record + at));
    if (nameId !== 6) continue;
    const data = table.subarray(strings + offset, strings + offset + length);
    if (platform === 3 || platform === 0) {
      let text = '';
      for (let at = 0; at + 1 < data.length; at += 2) text += String.fromCharCode((data[at] << 8) | data[at + 1]);
      return text;
    }
    return String.fromCharCode(...data);
  }
  return '';
}

/** The table directories of a font file: one for a single face, several for a collection (TTC). */
function faces(bytes: Uint8Array): Map<string, Uint8Array>[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12) throw new Error('The font file is too short.');
  if (tag(view, 0) === 'ttcf') {
    const count = view.getUint32(8);
    return Array.from({ length: Math.min(count, 256) }, (_, index) => readTables(bytes, view.getUint32(12 + index * 4)));
  }
  return [readTables(bytes, 0)];
}

function cmapLookup(table: Uint8Array | undefined): (codePoint: number) => number {
  if (!table) return () => 0;
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const count = view.getUint16(2);
  const candidates: { score: number; offset: number }[] = [];
  for (let index = 0; index < count; index++) {
    const platform = view.getUint16(4 + index * 8);
    const encoding = view.getUint16(6 + index * 8);
    const offset = view.getUint32(8 + index * 8);
    const format = view.getUint16(offset);
    const score = format === 12 && (platform === 3 && encoding === 10 || platform === 0) ? 4
      : format === 4 && (platform === 3 && encoding === 1 || platform === 0) ? 3
        : format === 4 && platform === 3 && encoding === 0 ? 1 : 0;
    if (score) candidates.push({ score, offset });
  }
  const best = candidates.sort((a, b) => b.score - a.score)[0];
  if (!best) return () => 0;
  const at = best.offset;
  if (view.getUint16(at) === 12) {
    const groups = view.getUint32(at + 12);
    return (codePoint) => {
      let [low, high] = [0, groups - 1];
      while (low <= high) {
        const middle = (low + high) >> 1;
        const group = at + 16 + middle * 12;
        const [start, end] = [view.getUint32(group), view.getUint32(group + 4)];
        if (codePoint < start) high = middle - 1;
        else if (codePoint > end) low = middle + 1;
        else return view.getUint32(group + 8) + codePoint - start;
      }
      return 0;
    };
  }
  const segments = view.getUint16(at + 6) / 2;
  const ends = at + 14;
  const starts = ends + segments * 2 + 2;
  const deltas = starts + segments * 2;
  const ranges = deltas + segments * 2;
  return (codePoint) => {
    if (codePoint > 0xffff) return 0;
    for (let index = 0; index < segments; index++) {
      if (codePoint > view.getUint16(ends + index * 2)) continue;
      const start = view.getUint16(starts + index * 2);
      if (codePoint < start) return 0;
      const delta = view.getInt16(deltas + index * 2);
      const range = view.getUint16(ranges + index * 2);
      if (!range) return (codePoint + delta) & 0xffff;
      const glyphAt = ranges + index * 2 + range + (codePoint - start) * 2;
      if (glyphAt + 2 > table.byteLength) return 0;
      const glyph = view.getUint16(glyphAt);
      return glyph ? (glyph + delta) & 0xffff : 0;
    }
    return 0;
  };
}

/**
 * Read a face from a font file. For a collection, `postscriptName` picks the face (the first face otherwise).
 */
export function parseFont(bytes: Uint8Array, postscriptName?: string): FontFace {
  const all = faces(bytes);
  const tables = (postscriptName && all.find((candidate) => postscriptNameOf(candidate) === postscriptName)) || all[0];
  const need = (name: string) => {
    const table = tables.get(name);
    if (!table) throw new Error(`The font has no ${name} table.`);
    return new DataView(table.buffer, table.byteOffset, table.byteLength);
  };
  const head = need('head');
  const hhea = need('hhea');
  const maxp = need('maxp');
  const hmtx = need('hmtx');
  const cff = tables.has('CFF ') || tables.has('CFF2');
  if (!cff && (!tables.has('glyf') || !tables.has('loca'))) throw new Error('The font has no outlines that PDF can embed.');
  const unitsPerEm = head.getUint16(18) || 1000;
  const metrics = hhea.getUint16(34);
  const numGlyphs = maxp.getUint16(4);
  const os2 = tables.get('OS/2');
  const os2View = os2 && new DataView(os2.buffer, os2.byteOffset, os2.byteLength);
  const post = tables.get('post');
  const postView = post && new DataView(post.buffer, post.byteOffset, post.byteLength);
  const ascent = hhea.getInt16(4);
  return {
    postscriptName: postscriptNameOf(tables) || postscriptName || 'Font',
    cff,
    unitsPerEm,
    numGlyphs,
    ascent,
    descent: hhea.getInt16(6),
    capHeight: os2View && os2View.getUint16(0) >= 2 && os2View.byteLength >= 90 ? os2View.getInt16(88) : Math.round(ascent * 0.7),
    italicAngle: postView ? postView.getInt32(4) / 65536 : 0,
    bbox: [head.getInt16(36), head.getInt16(38), head.getInt16(40), head.getInt16(42)],
    fixedPitch: Boolean(postView && postView.byteLength >= 16 && postView.getUint32(12)),
    fsType: os2View ? os2View.getUint16(8) : 0,
    glyphFor: cmapLookup(tables.get('cmap')),
    advance: (glyph) => {
      if (!metrics) return unitsPerEm / 2;
      const index = Math.min(glyph, metrics - 1);
      return hmtx.getUint16(index * 4);
    },
    tables,
  };
}

/** What the face's license allows: embedding, nothing (restricted), or bitmaps only. */
export function embedding(face: Pick<FontFace, 'fsType'>): Embedding {
  if ((face.fsType & 0x000f) === 0x0002) return 'restricted';
  if (face.fsType & 0x0200) return 'bitmapOnly';
  return 'allowed';
}

/** Whether the license forbids subsetting (fsType bit 8): the whole face is embedded then. */
export const noSubsetting = (face: Pick<FontFace, 'fsType'>) => Boolean(face.fsType & 0x0100);

/** The glyphs a composite TrueType glyph refers to. */
function components(glyph: Uint8Array): number[] {
  if (glyph.length < 10) return [];
  const view = new DataView(glyph.buffer, glyph.byteOffset, glyph.byteLength);
  if (view.getInt16(0) >= 0) return [];
  const found: number[] = [];
  let at = 10;
  for (let guard = 0; guard < 256 && at + 4 <= glyph.length; guard++) {
    const flags = view.getUint16(at);
    found.push(view.getUint16(at + 2));
    at += 4 + (flags & 0x0001 ? 4 : 2) + (flags & 0x0008 ? 2 : flags & 0x0040 ? 4 : flags & 0x0080 ? 8 : 0);
    if (!(flags & 0x0020)) break;
  }
  return found;
}

function checksum(data: Uint8Array): number {
  let sum = 0;
  const padded = new Uint8Array((data.length + 3) & ~3);
  padded.set(data);
  const view = new DataView(padded.buffer);
  for (let at = 0; at < padded.length; at += 4) sum = (sum + view.getUint32(at)) >>> 0;
  return sum;
}

/** Write an sfnt file from tables. */
function writeFont(tables: [string, Uint8Array][]): Uint8Array {
  const sorted = [...tables].sort(([a], [b]) => (a < b ? -1 : 1));
  const headerLength = 12 + sorted.length * 16;
  const total = headerLength + sorted.reduce((sum, [, data]) => sum + ((data.length + 3) & ~3), 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  const power = 2 ** Math.floor(Math.log2(sorted.length));
  view.setUint32(0, 0x00010000);
  view.setUint16(4, sorted.length);
  view.setUint16(6, power * 16);
  view.setUint16(8, Math.log2(power));
  view.setUint16(10, sorted.length * 16 - power * 16);
  let offset = headerLength;
  let headAt = -1;
  sorted.forEach(([name, data], index) => {
    const record = 12 + index * 16;
    for (let at = 0; at < 4; at++) view.setUint8(record + at, name.charCodeAt(at));
    view.setUint32(record + 4, checksum(data));
    view.setUint32(record + 8, offset);
    view.setUint32(record + 12, data.length);
    out.set(data, offset);
    if (name === 'head') headAt = offset;
    offset += (data.length + 3) & ~3;
  });
  if (headAt >= 0) view.setUint32(headAt + 8, (0xb1b0afba - checksum(out)) >>> 0);
  return out;
}

/**
 * A TrueType font with only the given glyphs' outlines (and the glyphs their composites use); glyph IDs stay the
 * same, so text can address them directly. Hinting programs are kept.
 */
export function subsetTrueType(face: FontFace, glyphs: Iterable<number>): Uint8Array {
  const head = face.tables.get('head')!;
  const loca = face.tables.get('loca')!;
  const glyf = face.tables.get('glyf')!;
  const long = new DataView(head.buffer, head.byteOffset, head.byteLength).getInt16(50) === 1;
  const locaView = new DataView(loca.buffer, loca.byteOffset, loca.byteLength);
  const offsetOf = (glyph: number) => (long ? locaView.getUint32(glyph * 4) : locaView.getUint16(glyph * 2) * 2);
  const outline = (glyph: number) => (glyph < face.numGlyphs ? glyf.subarray(offsetOf(glyph), Math.max(offsetOf(glyph), offsetOf(glyph + 1))) : new Uint8Array());
  const keep = new Set<number>([0]);
  const pending = [...glyphs].filter((glyph) => glyph < face.numGlyphs);
  while (pending.length) {
    const glyph = pending.pop()!;
    if (keep.has(glyph) && glyph !== 0) continue;
    keep.add(glyph);
    for (const part of components(outline(glyph))) if (!keep.has(part) && part < face.numGlyphs) pending.push(part);
  }
  const parts: Uint8Array[] = [];
  const newLoca = new DataView(new ArrayBuffer((face.numGlyphs + 1) * 4));
  let length = 0;
  for (let glyph = 0; glyph < face.numGlyphs; glyph++) {
    newLoca.setUint32(glyph * 4, length);
    if (!keep.has(glyph)) continue;
    const data = outline(glyph);
    const padded = new Uint8Array((data.length + 3) & ~3);
    padded.set(data);
    parts.push(padded);
    length += padded.length;
  }
  newLoca.setUint32(face.numGlyphs * 4, length);
  const newGlyf = new Uint8Array(length);
  let at = 0;
  for (const part of parts) { newGlyf.set(part, at); at += part.length; }
  const newHead = head.slice();
  new DataView(newHead.buffer).setInt16(50, 1);
  new DataView(newHead.buffer).setUint32(8, 0);
  const tables: [string, Uint8Array][] = [['head', newHead], ['loca', new Uint8Array(newLoca.buffer)], ['glyf', newGlyf]];
  for (const name of ['hhea', 'hmtx', 'maxp', 'cvt ', 'fpgm', 'prep']) {
    const table = face.tables.get(name);
    if (table) tables.push([name, table]);
  }
  return writeFont(tables);
}

/** A whole face as a standalone font file (a face taken out of a collection). */
export function standalone(face: FontFace): Uint8Array {
  return writeFont([...face.tables].filter(([name]) => name !== 'DSIG'));
}

/** A ToUnicode CMap mapping 2-byte glyph codes back to their text, so the PDF's text can be searched and copied. */
export function toUnicode(map: ReadonlyMap<number, string>): string {
  const hex = (value: number) => value.toString(16).padStart(4, '0').toUpperCase();
  const utf16 = (text: string) => [...text].map((char) => {
    const code = char.codePointAt(0)!;
    if (code <= 0xffff) return hex(code);
    const high = 0xd800 + ((code - 0x10000) >> 10);
    const low = 0xdc00 + ((code - 0x10000) & 0x3ff);
    return hex(high) + hex(low);
  }).join('');
  const entries = [...map].sort(([a], [b]) => a - b);
  const blocks: string[] = [];
  for (let start = 0; start < entries.length; start += 100) {
    const chunk = entries.slice(start, start + 100);
    blocks.push(`${chunk.length} beginbfchar\n${chunk.map(([glyph, text]) => `<${hex(glyph)}> <${utf16(text)}>`).join('\n')}\nendbfchar`);
  }
  return [
    '/CIDInit /ProcSet findresource begin', '12 dict begin', 'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def', '/CMapName /Adobe-Identity-UCS def', '/CMapType 2 def',
    '1 begincodespacerange', '<0000> <FFFF>', 'endcodespacerange', ...blocks, 'endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end',
  ].join('\n');
}

/** The /W array of glyph widths in 1/1000 em, for the glyphs used. */
export function widths(face: FontFace, glyphs: Iterable<number>): string {
  const scale = 1000 / face.unitsPerEm;
  return `[${[...new Set(glyphs)].sort((a, b) => a - b).map((glyph) => `${glyph} [${Math.round(face.advance(glyph) * scale)}]`).join(' ')}]`;
}

/** A six-letter subset tag derived from the glyphs used, as PDF subset font names require. */
export function subsetTag(seed: string): string {
  let hash = 2166136261;
  for (const char of seed) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  let name = '';
  for (let index = 0; index < 6; index++) { name += String.fromCharCode(65 + (hash % 26)); hash = Math.floor(hash / 26) + index * 7919; }
  return name;
}

/** Font weight implied by a style name such as "Demi Bold Italic". */
export function styleWeight(style: string): number {
  const text = style.toLowerCase().replace(/[\s_-]/g, '');
  const table: [string, number][] = [['thin', 100], ['hairline', 100], ['extralight', 200], ['ultralight', 200], ['semibold', 600], ['demibold', 600],
    ['extrabold', 800], ['ultrabold', 800], ['heavy', 900], ['black', 900], ['light', 300], ['medium', 500], ['bold', 700]];
  for (const [word, weight] of table) if (text.includes(word)) return weight;
  return 400;
}

/** The installed face that best matches a family, weight and italic: same family, closest weight, then italic. */
export function pickFace<T extends { family: string; style: string }>(candidates: readonly T[], family: string, weight: number, italic: boolean): T | undefined {
  const named = candidates.filter((candidate) => candidate.family.toLowerCase() === family.toLowerCase());
  const slanted = (style: string) => /italic|oblique/i.test(style);
  // Condensed and other widths are separate looks; prefer the regular width.
  const width = (style: string) => (/condensed|compressed|expanded|extended|narrow|wide/i.test(style) ? 1 : 0);
  return named.sort((a, b) =>
    (Number(slanted(a.style) !== italic) - Number(slanted(b.style) !== italic)) * 10_000
    + (width(a.style) - width(b.style)) * 1000
    + Math.abs(styleWeight(a.style) - weight) - Math.abs(styleWeight(b.style) - weight))[0];
}
