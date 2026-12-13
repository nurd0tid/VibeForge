import { NextRequest, NextResponse } from 'next/server';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

const skipDirectories = new Set(['node_modules', '.git', '.next', 'dist', 'release', 'coverage', '.turbo', 'out', 'build']);
const binaryExtensions = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'pdf', 'zip', 'gz', 'woff', 'woff2', 'ttf', 'mp4', 'mp3', 'wasm', 'exe', 'dmg', 'node']);

type Match = { file: string; line: number; text: string; start: number; end: number };

function inside(root: string, target: string) {
  const resolved = path.resolve(target);
  return resolved === root || resolved.startsWith(root + path.sep);
}

function patternList(value: string) {
  return value.split(',').map((item) => item.trim()).filter(Boolean).map((item) => {
    const source = `^${item.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`;
    return new RegExp(source, 'i');
  });
}

function listed(relativePath: string, patterns: RegExp[], fallback: boolean) {
  if (!patterns.length) return fallback;
  const base = path.basename(relativePath);
  return patterns.some((pattern) => pattern.test(relativePath) || pattern.test(base));
}

function matcher(query: string, options: { matchCase: boolean; wholeWord: boolean; regex: boolean }) {
  const source = options.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(options.wholeWord ? `\\b(?:${source})\\b` : source, options.matchCase ? 'g' : 'gi');
}

async function filesUnder(root: string, include: RegExp[], exclude: RegExp[], skip: Set<string>, only: string[] | null) {
  if (only) return only.filter((file) => inside(root, file));
  const found: string[] = [];
  const queue = [root];
  while (queue.length && found.length < 4000) {
    const directory = queue.shift();
    if (!directory) break;
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (found.length >= 4000) break;
      const full = path.join(directory, entry.name);
      if (!inside(root, full)) continue;
      const relative = path.relative(root, full);
      if (entry.isDirectory()) {
        if (!skip.has(entry.name) && !listed(relative, exclude, false)) queue.push(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const extension = entry.name.split('.').pop()?.toLowerCase() || '';
      if (entry.name === '.env' || entry.name.startsWith('.env.') || binaryExtensions.has(extension) || !listed(relative, include, true) || listed(relative, exclude, false)) continue;
      found.push(full);
    }
  }
  return found;
}

function withCase(sample: string, replacement: string) {
  if (!sample) return replacement;
  if (sample === sample.toUpperCase()) return replacement.toUpperCase();
  if (sample === sample.toLowerCase()) return replacement.toLowerCase();
  if (sample[0] === sample[0].toUpperCase() && sample.slice(1) === sample.slice(1).toLowerCase()) return replacement.charAt(0).toUpperCase() + replacement.slice(1).toLowerCase();
  return replacement;
}

function clip(text: string, start: number, end: number) {
  if (text.length <= 180) return { text, start, end };
  const from = Math.max(0, start - 60);
  const to = Math.min(text.length, end + 90);
  return { text: text.slice(from, to), start: start - from, end: end - from };
}

async function readText(file: string) {
  const info = await stat(file);
  if (info.size > 1_000_000) return '';
  const content = await readFile(file, 'utf8');
  return content.includes('\u0000') ? '' : content;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const project = typeof body.path === 'string' ? path.resolve(body.path) : '';
    const query = typeof body.query === 'string' ? body.query : '';
    const replacement = typeof body.replace === 'string' ? body.replace : '';
    const include = patternList(typeof body.include === 'string' ? body.include : '');
    const exclude = patternList(typeof body.exclude === 'string' ? body.exclude : '');
    const options = { matchCase: Boolean(body.matchCase), wholeWord: Boolean(body.wholeWord), regex: Boolean(body.regex), preserveCase: Boolean(body.preserveCase) };
    const skip = body.useExcludeSettings === false ? new Set(['.git']) : skipDirectories;
    const only = body.onlyOpenEditors && Array.isArray(body.files) ? body.files.filter((file: unknown): file is string => typeof file === 'string') : null;
    if (!project || !query) return NextResponse.json({ error: 'Choose a folder and enter a search query.' }, { status: 400 });
    const info = await stat(project).catch(() => null);
    if (!info?.isDirectory()) return NextResponse.json({ error: 'Open a project folder before searching.' }, { status: 400 });
    let expression: RegExp;
    try { expression = matcher(query, options); }
    catch { return NextResponse.json({ error: 'The regular expression is not valid.' }, { status: 400 }); }

    const matches: Match[] = [];
    let replaced = 0;
    for (const file of await filesUnder(project, include, exclude, skip, only)) {
      const content = await readText(file);
      if (!content) continue;
      expression.lastIndex = 0;
      if (body.replaceAll) {
        if (!expression.test(content)) continue;
        expression.lastIndex = 0;
        const next = content.replace(expression, (sample) => options.preserveCase ? withCase(sample, replacement) : replacement);
        if (next !== content) {
          await writeFile(file, next);
          replaced += 1;
        }
        continue;
      }
      const lines = content.split(/\r?\n/);
      for (let index = 0; index < lines.length && matches.length < 200; index += 1) {
        expression.lastIndex = 0;
        const found = expression.exec(lines[index]);
        if (!found) continue;
        matches.push({ file, line: index + 1, ...clip(lines[index], found.index, found.index + found[0].length) });
      }
    }
    return NextResponse.json(body.replaceAll ? { replaced } : { matches, truncated: matches.length >= 200 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Search failed.' }, { status: 500 });
  }
}
