#!/usr/bin/env node
// Track H — verifies that every relative Markdown link and image in the repository resolves.
// Usage: node scripts/docs-link-check.mjs [--json] [paths...]
// Checks [text](target), ![alt](target), reference definitions `[id]: target` and HTML src/href
// in *.md files outside node_modules, build output and archived/generated trees. External URLs
// (http, https, mailto) are not fetched. `#anchor` fragments are checked against the headings of
// the target Markdown file (GitHub slug rules). Exit status 1 when any link is broken.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const asJson = args.includes('--json');
const only = args.filter((a) => !a.startsWith('--'));
const SKIP = new Set(['node_modules', '.git', '.next', 'release', 'build', 'target', '.dart_tool']);
const SKIP_PATHS = ['desktop/server'];

function listMarkdown(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full).split(path.sep).join('/');
    if (SKIP_PATHS.some((p) => rel === p || rel.startsWith(`${p}/`))) continue;
    if (entry.isDirectory()) listMarkdown(full, out);
    else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) out.push(full);
  }
  return out;
}

export function githubSlug(heading) {
  return heading.trim().toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[`*_~]/g, (c) => (c === '_' ? '_' : ''))
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

const anchorCache = new Map();
function anchorsOf(file) {
  if (anchorCache.has(file)) return anchorCache.get(file);
  const set = new Set();
  const counts = new Map();
  let fenced = false;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const m = line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/);
    if (m) {
      const base = githubSlug(m[1]);
      const n = counts.get(base) || 0;
      counts.set(base, n + 1);
      set.add(n ? `${base}-${n}` : base);
    }
    for (const a of line.matchAll(/<a\s+(?:name|id)="([^"]+)"/g)) set.add(a[1]);
  }
  anchorCache.set(file, set);
  return set;
}

function extractLinks(text) {
  const links = [];
  const lines = text.split('\n');
  let fenced = false;
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; return; }
    if (fenced) return;
    const clean = line.replace(/`[^`]*`/g, (m) => ' '.repeat(m.length));
    for (const m of clean.matchAll(/!?\[(?:[^\]\\]|\\.)*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) links.push({ line: i + 1, target: m[1] });
    const def = clean.match(/^\s{0,3}\[[^\]]+\]:\s*<?(\S+?)>?(\s|$)/);
    if (def) links.push({ line: i + 1, target: def[1] });
    for (const m of clean.matchAll(/<(?:img|a|source|video)\b[^>]*?\s(?:src|href)="([^"]+)"/g)) links.push({ line: i + 1, target: m[1] });
  });
  return links;
}

function check(file) {
  const problems = [];
  for (const { line, target } of extractLinks(fs.readFileSync(file, 'utf8'))) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//')) continue;
    let decoded;
    try { decoded = decodeURIComponent(target); } catch { decoded = target; }
    const [rawPath, anchor] = decoded.split('#');
    const pathPart = rawPath.split('?')[0];
    const resolved = pathPart === '' ? file : pathPart.startsWith('/') ? path.join(root, pathPart) : path.resolve(path.dirname(file), pathPart);
    if (!fs.existsSync(resolved)) { problems.push({ line, target, reason: 'missing file' }); continue; }
    if (anchor && resolved.toLowerCase().endsWith('.md') && fs.statSync(resolved).isFile()) {
      if (!anchorsOf(resolved).has(anchor.toLowerCase()) && !anchorsOf(resolved).has(anchor)) problems.push({ line, target, reason: 'missing anchor' });
    }
  }
  return problems;
}

const files = only.length ? only.map((p) => path.resolve(root, p)).flatMap((p) => (fs.statSync(p).isDirectory() ? listMarkdown(p) : [p])) : listMarkdown(root);
const report = [];
let linkCount = 0;
for (const file of files.sort()) {
  linkCount += extractLinks(fs.readFileSync(file, 'utf8')).length;
  const problems = check(file);
  if (problems.length) report.push({ file: path.relative(root, file).split(path.sep).join('/'), problems });
}
const broken = report.reduce((n, r) => n + r.problems.length, 0);
if (asJson) console.log(JSON.stringify({ files: files.length, links: linkCount, broken, report }, null, 2));
else {
  for (const r of report) for (const p of r.problems) console.log(`${r.file}:${p.line}: ${p.reason}: ${p.target}`);
  console.log(`${files.length} Markdown files, ${linkCount} links, ${broken} broken.`);
}
process.exit(broken ? 1 : 0);
