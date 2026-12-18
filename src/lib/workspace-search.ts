import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

// Workspace-wide search and replace for the Code Workspace. ripgrep is not part of the app, so files are walked and
// read here, a few at a time, and results are yielded per file as soon as they are found. Every walk is bounded (files,
// file size, results) and can be cancelled. Replace never writes a file that changed since the preview, and keeps the
// previous contents so the replacement can be undone.

export type SearchFlags = { matchCase: boolean; wholeWord: boolean; regex: boolean; preserveCase?: boolean };
export type SearchRequest = SearchFlags & {
  query: string;
  include?: string;
  exclude?: string;
  /** Skip the default folders (node_modules, .git, build output) and the project's .gitignore. */
  useExcludeSettings?: boolean;
  /** Search only these files (open editors). */
  files?: string[] | null;
  /** Unsaved editor contents to search instead of the disk. */
  buffers?: Record<string, string>;
};
export type SearchMatch = {
  /** UTF-16 offset of the match in the file: identifies the match for replace. */
  offset: number;
  length: number;
  line: number;
  column: number;
  /** The line (clipped), with the match at [start, end). */
  text: string;
  start: number;
  end: number;
  /** The replacement text for this match (only when a replace string is given). */
  replacement?: string;
};
export type FileResult = { file: string; hash: string; matches: SearchMatch[]; unsaved?: boolean };
export type SearchLimits = { maxFiles: number; maxResults: number; maxFileBytes: number; concurrency: number };
export const DEFAULT_LIMITS: SearchLimits = { maxFiles: 20000, maxResults: 5000, maxFileBytes: 2 * 1024 * 1024, concurrency: 8 };

const DEFAULT_SKIP = ['node_modules', '.git', '.next', 'dist', 'release', 'coverage', '.turbo', 'out', 'build', '.dart_tool', '.gradle', 'Pods', '.venv', '__pycache__'];
const BINARY = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'icns', 'pdf', 'zip', 'gz', 'tgz', 'bz2', 'xz', '7z', 'woff', 'woff2', 'ttf', 'otf', 'eot', 'mp4', 'mov', 'mp3', 'wav', 'ogg', 'wasm', 'exe', 'dll', 'so', 'dylib', 'dmg', 'node', 'class', 'jar', 'o', 'a', 'pyc', 'sqlite', 'db']);

export class SearchError extends Error {}

export const sha1 = (text: string) => createHash('sha1').update(text).digest('hex');

// ------------------------------------------------------------------------------------------------ globs

function globSource(glob: string) {
  let out = '';
  for (let index = 0; index < glob.length; index++) {
    const char = glob[index];
    if (char === '*') {
      if (glob[index + 1] === '*') {
        // "**/" matches any number of folders (including none); a trailing "**" matches everything below.
        const slash = glob[index + 2] === '/';
        out += slash ? '(?:.*/)?' : '.*';
        index += slash ? 2 : 1;
      } else out += '[^/]*';
    } else if (char === '?') out += '[^/]';
    else if (char === '{') {
      const close = glob.indexOf('}', index);
      if (close < 0) { out += '\\{'; continue; }
      out += `(?:${glob.slice(index + 1, close).split(',').map(globSource).join('|')})`;
      index = close;
    } else if (char === '[') {
      const close = glob.indexOf(']', index);
      if (close < 0) { out += '\\['; continue; }
      out += `[${glob.slice(index + 1, close).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`;
      index = close;
    } else out += /[.+^$()|\\]/.test(char) ? `\\${char}` : char;
  }
  return out;
}

/**
 * Compiles a comma-separated list of glob patterns, as typed in "files to include/exclude". A pattern without a slash
 * matches a file or folder name anywhere ("*.ts", "node_modules"); one with a slash matches from the project root
 * ("src/**", "./lib/*.dart"). A folder pattern also matches everything inside it.
 */
export function compileGlobs(list: string): ((relative: string) => boolean) | null {
  // Commas separate patterns, except inside {a,b} alternatives.
  const patterns: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of list) {
    if (char === '{') depth++;
    if (char === '}') depth = Math.max(0, depth - 1);
    if (char === ',' && depth === 0) { patterns.push(current); current = ''; } else current += char;
  }
  patterns.push(current);
  for (let index = patterns.length - 1; index >= 0; index--) { patterns[index] = patterns[index].trim(); if (!patterns[index]) patterns.splice(index, 1); }
  if (!patterns.length) return null;
  const expressions = patterns.map((raw) => {
    let glob = raw.replace(/\\/g, '/').replace(/^\.\//, '');
    const anchored = glob.includes('/') && !glob.startsWith('**/');
    glob = glob.replace(/^\//, '').replace(/\/$/, '');
    const body = globSource(glob);
    return new RegExp(`^${anchored ? '' : '(?:.*/)?'}${body}(?:/.*)?$`, process.platform === 'win32' || process.platform === 'darwin' ? 'i' : '');
  });
  return (relative) => {
    const value = relative.replace(/\\/g, '/');
    return expressions.some((expression) => expression.test(value));
  };
}

/** The simple, positive patterns of a .gitignore (negations are not supported and are ignored). */
export function gitignoreGlobs(content: string) {
  return content.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#') && !line.startsWith('!')).join(',');
}

// ------------------------------------------------------------------------------------------------ matching

/** The search expression for the query, always global. Throws SearchError for an invalid regular expression. */
export function buildMatcher(query: string, flags: SearchFlags) {
  if (!query) throw new SearchError('Enter text to search for.');
  const source = flags.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const word = flags.wholeWord ? `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])` : source;
  try {
    // "m": ^ and $ match at line ends, as they do in an editor.
    return new RegExp(word, `gmu${flags.matchCase ? '' : 'i'}`);
  } catch {
    throw new SearchError('The regular expression is not valid.');
  }
}

function applyCase(sample: string, replacement: string) {
  if (!sample || !/[A-Za-z]/.test(sample)) return replacement;
  if (sample === sample.toUpperCase() && sample.length > 1) return replacement.toUpperCase();
  if (sample === sample.toLowerCase()) return replacement.toLowerCase();
  if (sample[0] === sample[0].toUpperCase() && sample.slice(1) === sample.slice(1).toLowerCase()) return replacement.charAt(0).toUpperCase() + replacement.slice(1);
  return replacement;
}

/**
 * The replacement for one match. With regular expressions, $1..$99, $<name>, $& and $$ insert groups, and \n, \t
 * insert a new line and a tab; \u, \l, \U, \L change the case of what follows (as in VS Code).
 */
export function replacementFor(match: RegExpExecArray, replace: string, flags: SearchFlags) {
  let out = replace;
  if (flags.regex) {
    let caseMode: '' | 'u' | 'l' | 'U' | 'L' = '';
    let built = '';
    const push = (text: string) => {
      if (!text) return;
      if (caseMode === 'U') built += text.toUpperCase();
      else if (caseMode === 'L') built += text.toLowerCase();
      else if (caseMode === 'u') { built += text[0].toUpperCase() + text.slice(1); caseMode = ''; }
      else if (caseMode === 'l') { built += text[0].toLowerCase() + text.slice(1); caseMode = ''; }
      else built += text;
    };
    for (let index = 0; index < replace.length; index++) {
      const char = replace[index];
      const next = replace[index + 1];
      if (char === '\\' && next !== undefined) {
        index++;
        if (next === 'n') push('\n');
        else if (next === 't') push('\t');
        else if (next === '\\') push('\\');
        else if (next === 'u' || next === 'l' || next === 'U' || next === 'L') caseMode = next;
        else if (next === 'E') caseMode = '';
        else push(`\\${next}`);
      } else if (char === '$' && next !== undefined) {
        if (next === '$') { push('$'); index++; }
        else if (next === '&') { push(match[0]); index++; }
        else if (next === '<') {
          const close = replace.indexOf('>', index);
          const name = close > 0 ? replace.slice(index + 2, close) : '';
          if (name && match.groups && name in match.groups) { push(match.groups[name] ?? ''); index = close; } else push('$');
        } else if (/\d/.test(next)) {
          const two = replace.slice(index + 1, index + 3);
          const group = /^\d\d$/.test(two) && Number(two) < match.length ? Number(two) : Number(next);
          if (group > 0 && group < match.length) { push(match[group] ?? ''); index += String(group).length; } else push('$');
        } else push('$');
      } else push(char);
    }
    out = built;
  }
  return flags.preserveCase ? applyCase(match[0], out) : out;
}

const lineStarts = (text: string) => {
  const starts = [0];
  for (let index = 0; index < text.length; index++) if (text.charCodeAt(index) === 10) starts.push(index + 1);
  return starts;
};

function lineOf(starts: number[], offset: number) {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle] <= offset) low = middle; else high = middle - 1;
  }
  return low;
}

/** Every match in `text` (bounded by `limit`), with line, column and a clipped preview line. */
export function findMatches(text: string, expression: RegExp, limit: number, replace?: string, flags?: SearchFlags): SearchMatch[] {
  const matches: SearchMatch[] = [];
  const starts = lineStarts(text);
  expression.lastIndex = 0;
  let found: RegExpExecArray | null;
  while (matches.length < limit && (found = expression.exec(text))) {
    if (found[0].length === 0) { expression.lastIndex++; continue; }
    const line = lineOf(starts, found.index);
    const lineStart = starts[line];
    const lineEnd = line + 1 < starts.length ? starts[line + 1] - 1 : text.length;
    const full = text.slice(lineStart, lineEnd).replace(/\r$/, '');
    const start = found.index - lineStart;
    const end = Math.min(full.length, start + found[0].length);
    let preview = { text: full, start, end };
    if (full.length > 240) {
      const from = Math.max(0, start - 80);
      const to = Math.min(full.length, Math.max(end, start) + 140);
      preview = { text: full.slice(from, to), start: start - from, end: end - from };
    }
    matches.push({
      offset: found.index, length: found[0].length, line: line + 1, column: start + 1, ...preview,
      ...(replace !== undefined && flags ? { replacement: replacementFor(found, replace, flags) } : {}),
    });
  }
  return matches;
}

/** Replaces the matches of `expression` in `text`, except those whose offset is in `skip`. */
export function replaceMatches(text: string, expression: RegExp, replace: string, flags: SearchFlags, skip: ReadonlySet<number> = new Set()) {
  let count = 0;
  expression.lastIndex = 0;
  const result = text.replace(expression, (...args) => {
    const groups = typeof args[args.length - 1] === 'object' ? args[args.length - 1] as Record<string, string> : undefined;
    const offset = args[groups ? args.length - 3 : args.length - 2] as number;
    const matched = args[0] as string;
    if (!matched.length || skip.has(offset)) return matched;
    count++;
    const execLike = Object.assign(args.slice(0, groups ? args.length - 3 : args.length - 2) as string[], { index: offset, input: text, groups }) as unknown as RegExpExecArray;
    return replacementFor(execLike, replace, flags);
  });
  return { text: result, count };
}

// ------------------------------------------------------------------------------------------------ files

function inside(root: string, file: string) {
  const relative = path.relative(root, file);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

async function readText(file: string, maxBytes: number) {
  const info = await fs.stat(file).catch(() => null);
  if (!info?.isFile() || info.size > maxBytes) return null;
  const buffer = await fs.readFile(file).catch(() => null);
  if (!buffer || buffer.subarray(0, 8000).includes(0)) return null;
  return buffer.toString('utf8');
}

/** The files a search covers: walked breadth-first from the project root, filtered and bounded. */
export async function* walkFiles(root: string, request: Pick<SearchRequest, 'include' | 'exclude' | 'useExcludeSettings' | 'files'>, limits: SearchLimits, signal?: AbortSignal) {
  const include = compileGlobs(request.include ?? '');
  const userExclude = compileGlobs(request.exclude ?? '');
  const useDefaults = request.useExcludeSettings !== false;
  const ignore = useDefaults ? compileGlobs([DEFAULT_SKIP.join(','), gitignoreGlobs(await fs.readFile(path.join(root, '.gitignore'), 'utf8').catch(() => ''))].filter(Boolean).join(',')) : compileGlobs('.git');
  const excluded = (relative: string) => Boolean(userExclude?.(relative) || ignore?.(relative));
  const accept = (relative: string, name: string) => {
    const extension = name.split('.').pop()?.toLowerCase() ?? '';
    // Secrets stay out of search results.
    if (name === '.env' || name.startsWith('.env.') || BINARY.has(extension)) return false;
    return (!include || include(relative)) && !excluded(relative);
  };
  if (request.files) {
    for (const file of request.files.slice(0, limits.maxFiles)) {
      if (signal?.aborted) return;
      const full = path.resolve(file);
      if (inside(root, full) && accept(path.relative(root, full), path.basename(full))) yield full;
    }
    return;
  }
  let yielded = 0;
  const queue = [root];
  while (queue.length) {
    if (signal?.aborted) return;
    const directory = queue.shift()!;
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(directory, entry.name);
      const relative = path.relative(root, full);
      if (entry.isDirectory()) {
        if (!excluded(relative)) queue.push(full);
      } else if (entry.isFile() && accept(relative, entry.name)) {
        yield full;
        if (++yielded >= limits.maxFiles) return;
      }
    }
  }
}

export type SearchSummary = { files: number; matches: number; searched: number; truncated: boolean; durationMs: number };

/**
 * Searches the project and yields one result per file with matches, in walk order. `buffers` (unsaved editor text)
 * replace the disk contents of those files. Stops at the limits or when `signal` aborts.
 */
export async function* searchWorkspace(root: string, request: SearchRequest & { replace?: string }, limits: SearchLimits = DEFAULT_LIMITS, signal?: AbortSignal): AsyncGenerator<FileResult, SearchSummary> {
  const started = Date.now();
  const expression = buildMatcher(request.query, request);
  const buffers = new Map(Object.entries(request.buffers ?? {}).map(([file, text]) => [path.resolve(file), text]));
  const summary: SearchSummary = { files: 0, matches: 0, searched: 0, truncated: false, durationMs: 0 };
  const walker = walkFiles(root, request, limits, signal);
  const pending: Promise<FileResult | null>[] = [];
  const scan = async (file: string): Promise<FileResult | null> => {
    const unsaved = buffers.has(file);
    const text = unsaved ? buffers.get(file)! : await readText(file, limits.maxFileBytes);
    if (text === null) return null;
    summary.searched++;
    const matches = findMatches(text, new RegExp(expression.source, expression.flags), limits.maxResults, request.replace, request);
    return matches.length ? { file, hash: sha1(text), matches, ...(unsaved ? { unsaved: true } : {}) } : null;
  };
  let done = false;
  while (!done || pending.length) {
    while (!done && pending.length < limits.concurrency) {
      const next = await walker.next();
      if (next.done) { done = true; break; }
      pending.push(scan(next.value));
    }
    if (!pending.length) break;
    const result = await pending.shift()!;
    if (signal?.aborted) break;
    if (!result) continue;
    const room = limits.maxResults - summary.matches;
    if (result.matches.length > room) { result.matches = result.matches.slice(0, room); summary.truncated = true; }
    summary.files++;
    summary.matches += result.matches.length;
    yield result;
    if (summary.matches >= limits.maxResults) { summary.truncated = true; break; }
  }
  await walker.return(undefined);
  summary.durationMs = Date.now() - started;
  return summary;
}

// ------------------------------------------------------------------------------------------------ replace and undo

export type ReplaceFile = { file: string; hash: string; skip?: number[] };
export type ReplaceOutcome = { file: string; replaced: number; status: 'replaced' | 'changed' | 'unreadable' | 'nothing' };
type UndoRecord = { id: string; root: string; files: { file: string; before: string; afterHash: string }[]; bytes: number; at: number };

const store = globalThis as typeof globalThis & { vibeForgeSearchUndo?: UndoRecord[] };
const undoRecords = (store.vibeForgeSearchUndo ??= []);
const MAX_UNDO = 10;
const MAX_UNDO_BYTES = 32 * 1024 * 1024;

/**
 * Replaces in each listed file the matches seen in the preview (minus the dismissed ones in `skip`). A file whose
 * contents changed since the preview (hash differs) is left alone. Returns an undo id for the files written.
 */
export async function replaceInFiles(root: string, request: SearchFlags & { query: string; replace: string }, files: ReplaceFile[], limits: SearchLimits = DEFAULT_LIMITS) {
  const expression = buildMatcher(request.query, request);
  const outcomes: ReplaceOutcome[] = [];
  const record: UndoRecord = { id: crypto.randomUUID(), root, files: [], bytes: 0, at: Date.now() };
  for (const item of files) {
    const file = path.resolve(item.file);
    if (!inside(root, file)) throw new SearchError('A file to replace in is outside the project.');
    const text = await readText(file, limits.maxFileBytes);
    if (text === null) { outcomes.push({ file, replaced: 0, status: 'unreadable' }); continue; }
    if (sha1(text) !== item.hash) { outcomes.push({ file, replaced: 0, status: 'changed' }); continue; }
    const next = replaceMatches(text, new RegExp(expression.source, expression.flags), request.replace, request, new Set(item.skip ?? []));
    if (!next.count || next.text === text) { outcomes.push({ file, replaced: 0, status: 'nothing' }); continue; }
    await writeAtomic(file, next.text);
    record.files.push({ file, before: text, afterHash: sha1(next.text) });
    record.bytes += text.length * 2;
    outcomes.push({ file, replaced: next.count, status: 'replaced' });
  }
  if (record.files.length) {
    undoRecords.push(record);
    while (undoRecords.length > MAX_UNDO || undoRecords.reduce((sum, entry) => sum + entry.bytes, 0) > MAX_UNDO_BYTES) undoRecords.shift();
  }
  return { undoId: record.files.length ? record.id : null, outcomes };
}

/** Puts back the files of a replace, unless a file was changed again since (then it is reported and left as it is). */
export async function undoReplace(root: string, id: string) {
  const index = undoRecords.findIndex((entry) => entry.id === id && entry.root === root);
  if (index < 0) throw new SearchError('This replace can no longer be undone.');
  const [record] = undoRecords.splice(index, 1);
  const restored: string[] = [];
  const changed: string[] = [];
  for (const entry of record.files) {
    const current = await fs.readFile(entry.file, 'utf8').catch(() => null);
    if (current === null || sha1(current) !== entry.afterHash) { changed.push(entry.file); continue; }
    await writeAtomic(entry.file, entry.before);
    restored.push(entry.file);
  }
  return { restored, changed };
}

async function writeAtomic(file: string, content: string) {
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.vf-${process.pid}-${Date.now()}.tmp`);
  const mode = (await fs.stat(file).catch(() => null))?.mode;
  await fs.writeFile(temporary, content, mode ? { mode } : undefined);
  try {
    await fs.rename(temporary, file);
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
}
