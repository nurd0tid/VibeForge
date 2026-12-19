import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildMatcher, compileGlobs, findMatches, replaceInFiles, replaceMatches, replacementFor, searchWorkspace, sha1, undoReplace, DEFAULT_LIMITS, type FileResult,
} from './workspace-search.ts';

const flags = { matchCase: false, wholeWord: false, regex: false };

test('globs: names anywhere, anchored paths, folders, braces and **', () => {
  const ts = compileGlobs('*.ts')!;
  assert.ok(ts('a.ts') && ts('src/deep/b.ts') && !ts('a.tsx'));
  const src = compileGlobs('src/**/*.{ts,tsx}')!;
  assert.ok(src('src/a.ts') && src('src/x/y/b.tsx') && !src('lib/a.ts') && !src('src/a.js'));
  const folder = compileGlobs('node_modules, ./build/')!;
  assert.ok(folder('node_modules/x/y.js') && folder('pkg/node_modules/z.js') && folder('build/out.js') && !folder('src/build.ts'));
  assert.equal(compileGlobs(' , '), null);
});

test('matching: case, whole word (unicode aware), regex and invalid regex', () => {
  const text = 'Foo foo food\nbar FOO\n';
  assert.equal(findMatches(text, buildMatcher('foo', flags), 100).length, 4);
  assert.equal(findMatches(text, buildMatcher('foo', { ...flags, matchCase: true }), 100).length, 2);
  const words = findMatches(text, buildMatcher('foo', { ...flags, wholeWord: true }), 100);
  assert.deepEqual(words.map((m) => [m.line, m.column]), [[1, 1], [1, 5], [2, 5]]);
  assert.equal(findMatches('éfoo foo', buildMatcher('foo', { ...flags, wholeWord: true }), 10).length, 1);
  const regex = findMatches(text, buildMatcher('^b\\w+', { ...flags, regex: true }), 10);
  assert.deepEqual(regex.map((m) => [m.line, m.text.slice(m.start, m.end)]), [[2, 'bar']]);
  assert.throws(() => buildMatcher('(', { ...flags, regex: true }), /not valid/);
  const multi = findMatches('a\nb\n', buildMatcher('a\\nb', { ...flags, regex: true }), 10);
  assert.equal(multi.length, 1);
});

test('replacement: groups, named groups, escapes, case modifiers and preserve case', () => {
  const re = buildMatcher('(?<first>\\w+)-(\\w+)', { ...flags, regex: true });
  const match = re.exec('alpha-beta')!;
  const regexFlags = { ...flags, regex: true };
  assert.equal(replacementFor(match, '$2_$<first>', regexFlags), 'beta_alpha');
  assert.equal(replacementFor(match, '$&!$$', regexFlags), 'alpha-beta!$');
  assert.equal(replacementFor(match, '\\U$1\\E-\\u$2', regexFlags), 'ALPHA-Beta');
  assert.equal(replacementFor(match, 'a\\nb', regexFlags), 'a\nb');
  assert.equal(replacementFor(match, '$1', flags), '$1', 'plain text replace is literal');
  const preserve = { ...flags, preserveCase: true };
  const out = replaceMatches('Hello hello HELLO', buildMatcher('hello', preserve), 'world', preserve);
  assert.equal(out.text, 'World world WORLD');
  assert.equal(out.count, 3);
  const skipped = replaceMatches('x x x', buildMatcher('x', flags), 'y', flags, new Set([2]));
  assert.equal(skipped.text, 'y x y');
});

async function project() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vf-search-')));
  const write = async (name: string, content: string | Buffer) => { await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true }); await fs.writeFile(path.join(root, name), content); };
  await write('src/a.ts', 'const needle = 1;\nexport { needle };\n');
  await write('src/b.tsx', 'needle\n');
  await write('lib/c.dart', 'var needle;\n');
  await write('node_modules/pkg/index.js', 'needle\n');
  await write('ignored/x.ts', 'needle\n');
  await write('.gitignore', 'ignored/\n');
  await write('.env', 'needle=secret\n');
  await write('image.png', Buffer.from([0, 1, 2]));
  await write('bin.dat', Buffer.from('needle\0'));
  return root;
}

async function collect(generator: AsyncGenerator<FileResult, unknown>) {
  const files: FileResult[] = [];
  let next = await generator.next();
  while (!next.done) { files.push(next.value); next = await generator.next(); }
  return { files, summary: next.value as { matches: number; truncated: boolean } };
}

test('search: walks the project, honours excludes, .gitignore, include globs, buffers and limits', async () => {
  const root = await project();
  try {
    const rel = (files: FileResult[]) => files.map((f) => path.relative(root, f.file).split(path.sep).join('/')).sort();
    const all = await collect(searchWorkspace(root, { ...flags, query: 'needle' }));
    assert.deepEqual(rel(all.files), ['lib/c.dart', 'src/a.ts', 'src/b.tsx']);
    assert.equal(all.summary.matches, 4);
    const raw = await collect(searchWorkspace(root, { ...flags, query: 'needle', useExcludeSettings: false }));
    assert.ok(rel(raw.files).includes('node_modules/pkg/index.js') && rel(raw.files).includes('ignored/x.ts'));
    assert.ok(!rel(raw.files).includes('.env'), 'secrets are never searched');
    const included = await collect(searchWorkspace(root, { ...flags, query: 'needle', include: 'src/**', exclude: '*.tsx' }));
    assert.deepEqual(rel(included.files), ['src/a.ts']);
    const buffered = await collect(searchWorkspace(root, { ...flags, query: 'needle', files: [path.join(root, 'src/b.tsx')], buffers: { [path.join(root, 'src/b.tsx')]: 'no match here' } }));
    assert.equal(buffered.files.length, 0, 'unsaved editor text is searched instead of the disk');
    const limited = await collect(searchWorkspace(root, { ...flags, query: 'needle' }, { ...DEFAULT_LIMITS, maxResults: 2 }));
    assert.equal(limited.summary.matches, 2);
    assert.ok(limited.summary.truncated);
    const controller = new AbortController();
    controller.abort();
    assert.equal((await collect(searchWorkspace(root, { ...flags, query: 'needle' }, DEFAULT_LIMITS, controller.signal))).files.length, 0);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('replace: preview with replacements, skip dismissed matches, refuse changed files, undo', async () => {
  const root = await project();
  try {
    const file = path.join(root, 'src/a.ts');
    const request = { ...flags, query: 'needle', replace: 'pin' };
    const preview = await collect(searchWorkspace(root, { ...request, include: 'src/a.ts' }));
    const [result] = preview.files;
    assert.deepEqual(result.matches.map((m) => m.replacement), ['pin', 'pin']);
    const other = path.join(root, 'lib/c.dart');
    const otherHash = sha1(await fs.readFile(other, 'utf8'));
    await fs.appendFile(other, '// edited after the preview\n');
    const done = await replaceInFiles(root, request, [{ file, hash: result.hash, skip: [result.matches[1].offset] }, { file: other, hash: otherHash }]);
    assert.equal(await fs.readFile(file, 'utf8'), 'const pin = 1;\nexport { needle };\n');
    assert.deepEqual(done.outcomes.map((o) => o.status), ['replaced', 'changed']);
    assert.match(await fs.readFile(other, 'utf8'), /var needle/, 'a file changed since the preview is not written');
    await assert.rejects(replaceInFiles(root, request, [{ file: '/etc/hosts', hash: 'x' }]), /outside the project/);
    const undone = await undoReplace(root, done.undoId!);
    assert.equal(undone.restored.length, 1);
    assert.equal(await fs.readFile(file, 'utf8'), 'const needle = 1;\nexport { needle };\n');
    await assert.rejects(undoReplace(root, done.undoId!), /no longer/);
    const again = await replaceInFiles(root, request, [{ file, hash: sha1(await fs.readFile(file, 'utf8')) }]);
    await fs.writeFile(file, 'changed by the user\n');
    const refused = await undoReplace(root, again.undoId!);
    assert.deepEqual(refused, { restored: [], changed: [file] });
    assert.equal(await fs.readFile(file, 'utf8'), 'changed by the user\n');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
