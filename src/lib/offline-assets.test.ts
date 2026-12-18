import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const src = path.resolve(import.meta.dirname, '..');

test('the code editor is always loaded through the module that serves it locally, never from a CDN', () => {
  const direct = (readdirSync(src, { recursive: true }) as string[])
    .filter((file) => /\.tsx?$/.test(file) && !file.endsWith('.test.ts') && file !== path.join('components', 'common', 'monaco.ts'))
    .filter((file) => /import\('@monaco-editor\/react'\)|^import (?!type )[^;]*'@monaco-editor\/react'/m.test(readFileSync(path.join(src, file), 'utf8')));
  assert.deepEqual(direct, []);
  assert.match(readFileSync(path.join(src, 'components/common/monaco.ts'), 'utf8'), /paths: \{ vs: '\/monaco\/vs' \}/);
});
