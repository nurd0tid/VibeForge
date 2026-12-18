// Pure helpers shared by the workspace language client: text edits, workspace edits and document symbols (LSP shapes).

export type LspPosition = { line: number; character: number };
export type LspRange = { start: LspPosition; end: LspPosition };
export type LspTextEdit = { range: LspRange; newText: string };
export type LspDocumentSymbol = { name: string; detail?: string; kind: number; range: LspRange; selectionRange: LspRange; children?: LspDocumentSymbol[] };
export type LspSymbolInformation = { name: string; kind: number; location: { uri: string; range: LspRange }; containerName?: string };
export type FileEdit = { uri: string; edits: LspTextEdit[] };

function offsetAt(lineStarts: number[], text: string, position: LspPosition) {
  if (position.line >= lineStarts.length) return text.length;
  const start = lineStarts[Math.max(0, position.line)];
  const end = position.line + 1 < lineStarts.length ? lineStarts[position.line + 1] : text.length;
  return Math.min(start + Math.max(0, position.character), end);
}

function lineStartsOf(text: string) {
  const starts = [0];
  for (let index = 0; index < text.length; index++) if (text.charCodeAt(index) === 10) starts.push(index + 1);
  return starts;
}

/** Applies LSP text edits (positions in the original text, UTF-16 columns). Overlapping edits are refused. */
export function applyTextEdits(text: string, edits: LspTextEdit[]) {
  const starts = lineStartsOf(text);
  const spans = edits.map((edit, order) => ({ from: offsetAt(starts, text, edit.range.start), to: offsetAt(starts, text, edit.range.end), text: edit.newText, order }))
    .sort((a, b) => a.from - b.from || a.to - b.to || a.order - b.order);
  for (let index = 1; index < spans.length; index++) {
    if (spans[index].from < spans[index - 1].to) throw new Error('The language server returned overlapping edits.');
  }
  let out = '';
  let cursor = 0;
  for (const span of spans) {
    out += text.slice(cursor, span.from) + span.text;
    cursor = Math.max(cursor, span.to);
  }
  return out + text.slice(cursor);
}

/** The per-file text edits of a WorkspaceEdit. File creation, renaming and deletion are refused. */
export function workspaceEditFiles(edit: unknown): FileEdit[] {
  if (!edit || typeof edit !== 'object') return [];
  const value = edit as { changes?: Record<string, LspTextEdit[]>; documentChanges?: unknown[] };
  const byUri = new Map<string, LspTextEdit[]>();
  const add = (uri: string, edits: LspTextEdit[]) => byUri.set(uri, [...(byUri.get(uri) ?? []), ...edits]);
  if (Array.isArray(value.documentChanges)) {
    for (const change of value.documentChanges) {
      const item = change as { kind?: string; textDocument?: { uri: string }; edits?: LspTextEdit[] };
      if (item.kind) throw new Error(`This change would ${item.kind} a file, which VibeForge does not apply from a rename.`);
      if (item.textDocument?.uri && Array.isArray(item.edits)) add(item.textDocument.uri, item.edits);
    }
  } else if (value.changes) {
    for (const [uri, edits] of Object.entries(value.changes)) if (Array.isArray(edits)) add(uri, edits);
  }
  return [...byUri.entries()].map(([uri, edits]) => ({ uri, edits }));
}

/** Lines touched by edits, as before/after text, for a rename preview. */
export function previewLines(text: string, edits: LspTextEdit[]) {
  const after = applyTextEdits(text, edits);
  const before = text.split('\n');
  const changed = after.split('\n');
  const lines = [...new Set(edits.map((edit) => edit.range.start.line))].sort((a, b) => a - b);
  // A rename keeps the number of lines, so line numbers line up; otherwise show the first edited line only.
  const sameShape = before.length === changed.length;
  return (sameShape ? lines : lines.slice(0, 1)).map((line) => ({ line: line + 1, before: before[line] ?? '', after: sameShape ? changed[line] ?? '' : '(several lines change)' }));
}

const contains = (range: LspRange, position: LspPosition) =>
  (position.line > range.start.line || (position.line === range.start.line && position.character >= range.start.character))
  && (position.line < range.end.line || (position.line === range.end.line && position.character <= range.end.character));

/** Normalizes documentSymbol results: hierarchical symbols as they are, flat SymbolInformation as a single level. */
export function documentSymbols(result: unknown): LspDocumentSymbol[] {
  if (!Array.isArray(result)) return [];
  return result.flatMap((item) => {
    if (item && typeof item === 'object' && 'selectionRange' in item) return [item as LspDocumentSymbol];
    const info = item as LspSymbolInformation;
    if (!info?.location?.range) return [];
    return [{ name: info.name, kind: info.kind, detail: info.containerName, range: info.location.range, selectionRange: info.location.range }];
  });
}

/** The chain of symbols around a position (outermost first), for breadcrumbs. */
export function symbolPath(symbols: LspDocumentSymbol[], position: LspPosition): LspDocumentSymbol[] {
  const hit = symbols.find((symbol) => contains(symbol.range, position));
  return hit ? [hit, ...symbolPath(hit.children ?? [], position)] : [];
}

/** Symbols flattened with their depth, for an outline list. */
export function flattenSymbols(symbols: LspDocumentSymbol[], depth = 1, limit = 400): { symbol: LspDocumentSymbol; depth: number }[] {
  const out: { symbol: LspDocumentSymbol; depth: number }[] = [];
  const walk = (items: LspDocumentSymbol[], level: number) => {
    for (const symbol of [...items].sort((a, b) => a.range.start.line - b.range.start.line || a.range.start.character - b.range.start.character)) {
      if (out.length >= limit) return;
      out.push({ symbol, depth: level });
      if (symbol.children?.length) walk(symbol.children, level + 1);
    }
  };
  walk(symbols, depth);
  return out;
}

export const SYMBOL_KIND_NAMES = ['', 'file', 'module', 'namespace', 'package', 'class', 'method', 'property', 'field', 'constructor', 'enum', 'interface', 'function', 'variable', 'constant', 'string', 'number', 'boolean', 'array', 'object', 'key', 'null', 'enum member', 'struct', 'event', 'operator', 'type parameter'];
