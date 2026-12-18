import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultGrid, gridBands, gridLines } from './design-grids.ts';
import { applyCase } from './design-text-case.ts';
import { codePointOffset, followEdit, selectionStyle, styleRange } from './design-text-ranges.ts';

test('layout grids: stretched, aligned and square grids', () => {
  const stretch = gridBands({ pattern: 'columns', count: 4, size: 0, gutter: 20, offset: 10, align: 'stretch', color: '#ff00001a' }, 400, 300);
  assert.equal(stretch.length, 4);
  assert.deepEqual(stretch[0], { x: 10, y: 0, width: 80, height: 300 });
  assert.equal(stretch[3].x + stretch[3].width, 390);
  const centered = gridBands({ pattern: 'columns', count: 2, size: 50, gutter: 10, offset: 0, align: 'center', color: '#000000' }, 200, 100);
  assert.deepEqual(centered.map((band) => band.x), [45, 105]);
  const right = gridBands({ pattern: 'rows', count: 2, size: 10, gutter: 5, offset: 5, align: 'max', color: '#000000' }, 100, 100);
  assert.deepEqual(right.map((band) => band.y), [70, 85]);
  const auto = gridBands({ pattern: 'columns', size: 30, gutter: 10, offset: 0, align: 'min', color: '#000000' }, 100, 10);
  assert.equal(auto.length, 2, 'an automatic count fits as many columns as the box holds');
  assert.deepEqual(gridLines(defaultGrid('grid'), 35, 20), { xs: [10, 20, 30], ys: [10] });
  assert.deepEqual(gridBands({ pattern: 'columns', count: 10, size: 0, gutter: 50, offset: 0, align: 'stretch', color: '#000000' }, 100, 10), [], 'columns that do not fit are not drawn');
});

test('text case: upper, lower and title case keep one shown character per typed character', () => {
  assert.equal(applyCase('hello wORLD', 'upper'), 'HELLO WORLD');
  assert.equal(applyCase('Hello World', 'lower'), 'hello world');
  assert.equal(applyCase('hello  big\nworld', 'title'), 'Hello  Big\nWorld');
  assert.equal(applyCase('unchanged', undefined), 'unchanged');
});

test('styling a selection splits and merges text ranges', () => {
  // "Hello world": bold "lo wo", then italic "world", then remove bold from "wo".
  let ranges = styleRange([], 11, 3, 8, { fontWeight: 700 });
  assert.deepEqual(ranges, [{ start: 3, end: 8, fontWeight: 700 }]);
  ranges = styleRange(ranges, 11, 6, 11, { italic: true });
  assert.deepEqual(ranges, [{ start: 3, end: 6, fontWeight: 700 }, { start: 6, end: 8, fontWeight: 700, italic: true }, { start: 8, end: 11, italic: true }]);
  ranges = styleRange(ranges, 11, 6, 8, { fontWeight: undefined });
  assert.deepEqual(ranges, [{ start: 3, end: 6, fontWeight: 700 }, { start: 6, end: 11, italic: true }]);
  assert.equal(selectionStyle(ranges, 11, 6, 11, 'italic'), true);
  assert.equal(selectionStyle(ranges, 11, 2, 5, 'fontWeight'), undefined, 'mixed');
  assert.deepEqual(styleRange(ranges, 11, 0, 11, { italic: false, fontWeight: undefined }), []);
  assert.equal(codePointOffset('a😀b', 3), 2, 'a surrogate pair is one character');
  // Typing before a range moves it; typing inside it grows it.
  assert.deepEqual(followEdit([{ start: 6, end: 11, italic: true }], 'Hello world', 'Hey, hello world'), [{ start: 11, end: 16, italic: true }]);
  assert.deepEqual(followEdit([{ start: 6, end: 11, italic: true }], 'Hello world', 'Hello wonderful world'.slice(0, 13) + 'rld'), [{ start: 6, end: 16, italic: true }]);
});
