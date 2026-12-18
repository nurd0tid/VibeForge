import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Source maps (version 3) for the Node.js debugger: a breakpoint in a TypeScript file maps to the generated JavaScript
// location, and a paused location in generated code maps back to the TypeScript line. Maps are read from a data: URL or
// from a file next to the script, only inside the debugged program's folder and up to a size limit.

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const DIGIT = new Map([...BASE64].map((char, index) => [char, index]));
const MAX_MAP_BYTES = 16 * 1024 * 1024;

/** Segment: [generatedColumn, sourceIndex, originalLine, originalColumn] (all 0-based); segments without a source are dropped. */
export type Segment = [number, number, number, number];

export function decodeMappings(mappings: string): Segment[][] {
  const lines: Segment[][] = [];
  let source = 0, originalLine = 0, originalColumn = 0;
  for (const text of mappings.split(';')) {
    const line: Segment[] = [];
    let column = 0;
    for (const segment of text.split(',')) {
      if (!segment) continue;
      const values: number[] = [];
      let value = 0, shift = 0;
      for (const char of segment) {
        const digit = DIGIT.get(char);
        if (digit === undefined) throw new Error('The source map has invalid mappings.');
        value += (digit & 31) << shift;
        if (digit & 32) { shift += 5; continue; }
        values.push(value & 1 ? -(value >>> 1) : value >>> 1);
        value = 0; shift = 0;
      }
      column += values[0] ?? 0;
      if (values.length >= 4) {
        source += values[1]; originalLine += values[2]; originalColumn += values[3];
        line.push([column, source, originalLine, originalColumn]);
      }
    }
    line.sort((a, b) => a[0] - b[0]);
    lines.push(line);
  }
  return lines;
}

export class SourceMap {
  readonly sources: string[];
  private lines: Segment[][];

  /** `json` is the parsed map; `base` is the directory relative source paths resolve against. */
  constructor(json: { sources?: unknown; sourceRoot?: unknown; mappings?: unknown }, base: string) {
    const root = typeof json.sourceRoot === 'string' ? json.sourceRoot : '';
    this.sources = (Array.isArray(json.sources) ? json.sources : []).map((entry) => {
      const name = `${root ? `${root.replace(/\/$/, '')}/` : ''}${String(entry ?? '')}`;
      if (name.startsWith('file://')) { try { return fileURLToPath(name); } catch { return name; } }
      return path.resolve(base, name);
    });
    this.lines = decodeMappings(typeof json.mappings === 'string' ? json.mappings : '');
  }

  /** The index of a source file in this map (paths compared after resolving symbolic links), or -1. */
  sourceIndex(file: string) {
    const target = realpath(file);
    return this.sources.findIndex((source) => source === file || realpath(source) === target);
  }

  /**
   * The first generated location of an original line (0-based). A line without code (a comment, a type) snaps to the
   * next line that has code, within `reach` lines, like other debuggers do.
   */
  generatedFor(sourceIndex: number, line: number, reach = 20) {
    for (let wanted = line; wanted <= line + reach; wanted++) {
      let best: { line: number; column: number } | null = null;
      this.lines.forEach((segments, generatedLine) => {
        for (const [column, source, originalLine] of segments) {
          if (source !== sourceIndex || originalLine !== wanted) continue;
          if (!best || generatedLine < best.line || (generatedLine === best.line && column < best.column)) best = { line: generatedLine, column };
        }
      });
      if (best) return { ...(best as { line: number; column: number }), originalLine: wanted };
    }
    return null;
  }

  /** The original location of a generated position (0-based), or null when that code has no mapping. */
  originalFor(line: number, column: number) {
    const segments = this.lines[line];
    if (!segments?.length) return null;
    let found: Segment | undefined;
    for (const segment of segments) { if (segment[0] <= column) found = segment; else break; }
    found ??= segments[0];
    const file = this.sources[found[1]];
    return file ? { path: file, line: found[2], column: found[3] } : null;
  }
}

function realpath(file: string) { try { return fs.realpathSync(file); } catch { return file; } }

/** Loads the map a script names (`sourceMappingURL`). Files outside `confine` are never read. */
export function loadSourceMap(script: string, url: string, confine: string): SourceMap | null {
  try {
    if (url.startsWith('data:')) {
      const comma = url.indexOf(',');
      if (comma < 0 || url.length > MAX_MAP_BYTES * 1.4) return null;
      const meta = url.slice(5, comma);
      const body = url.slice(comma + 1);
      const text = /;base64$/i.test(meta) ? Buffer.from(body, 'base64').toString('utf8') : decodeURIComponent(body);
      return new SourceMap(JSON.parse(text), path.dirname(script));
    }
    const file = url.startsWith('file://') ? fileURLToPath(url) : path.resolve(path.dirname(script), url);
    const root = realpath(confine);
    const real = realpath(file);
    if (real !== root && !real.startsWith(`${root}${path.sep}`)) return null;
    if (fs.statSync(real).size > MAX_MAP_BYTES) return null;
    return new SourceMap(JSON.parse(fs.readFileSync(real, 'utf8')), path.dirname(real));
  } catch {
    return null;
  }
}

/**
 * A DAP logpoint message ("x is {x}") as a breakpoint condition that logs and never pauses; with a condition it logs
 * only when the condition holds.
 */
export function logpointCondition(message: string, condition?: string) {
  let template = '';
  let index = 0;
  while (index < message.length) {
    const open = message.indexOf('{', index);
    if (open < 0) { template += escapeTemplate(message.slice(index)); break; }
    template += escapeTemplate(message.slice(index, open));
    let depth = 0, close = -1;
    for (let cursor = open; cursor < message.length; cursor++) {
      if (message[cursor] === '{') depth++;
      else if (message[cursor] === '}' && --depth === 0) { close = cursor; break; }
    }
    if (close < 0) { template += escapeTemplate(message.slice(open)); break; }
    const expression = message.slice(open + 1, close).trim();
    template += expression ? `\${(() => { try { const v = (${expression}); return typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v); } catch (e) { return '<' + (e && e.message) + '>'; } })()}` : '{}';
    index = close + 1;
  }
  const log = `(console.log(\`${template}\`), false)`;
  return condition?.trim() ? `(${condition}) && ${log}` : log;
}

// Every `$` is escaped, so a literal "$" before an expression or a lone "{" never forms a `${`.
function escapeTemplate(text: string) { return text.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$/g, '\\$'); }

/**
 * A DAP hit condition ("5", "=5", ">= 3", "> 2", "< 4", "<= 4", "%2") as a check of the hit count `n`, or an error for
 * text that is not one of those forms.
 */
export function hitConditionCheck(hit: string, n = 'n') {
  const match = /^\s*(>=|<=|==|=|>|<|%)?\s*(\d{1,9})\s*$/.exec(hit);
  if (!match) throw new Error(`"${hit}" is not a hit count. Use a number, or >=, >, <=, < or % followed by a number.`);
  const [, operator = '==', count] = match;
  if (operator === '%') {
    if (Number(count) === 0) throw new Error('A hit count modulo needs a number above 0.');
    return `${n} % ${count} === 0`;
  }
  return `${n} ${operator === '=' || operator === '==' ? '===' : operator} ${count}`;
}

/**
 * The CDP condition for a DAP breakpoint. A hit condition counts the hits (only those where the condition holds) in a
 * per-breakpoint counter kept in the debuggee; a log message logs instead of pausing.
 */
export function breakpointExpression({ condition, hitCondition, logMessage }: { condition?: string; hitCondition?: string; logMessage?: string }, key: string) {
  const cond = condition?.trim() ? condition : undefined;
  const hit = hitCondition?.trim() ? hitCondition : undefined;
  const log = logMessage ? logMessage : undefined;
  if (!hit) return log ? logpointCondition(log, cond) : cond;
  const check = hitConditionCheck(hit);
  const action = log ? logpointCondition(log) : 'true';
  return `(() => { ${cond ? `if (!(${cond})) return false; ` : ''}const hits = globalThis.__vibeforgeHits ??= Object.create(null); const n = hits[${JSON.stringify(key)}] = (hits[${JSON.stringify(key)}] || 0) + 1; return ${check} ? ${action} : false; })()`;
}
