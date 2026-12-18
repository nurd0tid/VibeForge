import assert from 'node:assert/strict';
import test from 'node:test';
import { breakParts, lineDirection, wrapParagraphs, type Piece } from './design-text-wrap.ts';

// Every character is as wide as its style's number.
const measure = (text: string, size: number) => Array.from(text).length * size;
const plain = (text: string): Piece<number>[][] => text.split('\n').map((line) => (line ? [{ text: line, style: 10 }] : []));
const wrap = (text: string, width?: number, maxLines?: number) => wrapParagraphs(plain(text), measure, { width, maxLines, ellipsisWidth: width })
  .map((line) => line.pieces.map((piece) => piece.text).join(''));

test('text wrap: words move whole, spaces at a break hang, explicit breaks stay', () => {
  assert.deepEqual(wrap('the quick brown fox', 100), ['the quick', 'brown fox']);
  assert.deepEqual(wrap('one   two', 40), ['one', 'two']);
  assert.deepEqual(wrap('a b\n\nc', 100), ['a b', '', 'c']);
  assert.deepEqual(wrap('the quick brown fox'), ['the quick brown fox'], 'without a width nothing wraps');
  assert.deepEqual(wrap('fits here', 89.6), ['fits here'], 'half a pixel of rounding does not wrap');
  const lines = wrapParagraphs(plain('aa bb\ncc'), measure, { width: 20 });
  assert.deepEqual(lines.map((line) => line.last), [false, true, true], 'paragraph spacing applies after paragraphs only');
});

test('text wrap: long words break between characters, emoji stay whole, no-break spaces join', () => {
  assert.deepEqual(wrap('a abcdefgh b', 40), ['a', 'abcd', 'efgh', 'b']);
  assert.deepEqual(wrap('abc', 5), ['a', 'b', 'c'], 'always at least one character');
  assert.deepEqual(wrap('👩‍👩‍👧👩‍👩‍👧', 50), ['👩‍👩‍👧', '👩‍👩‍👧']);
  assert.deepEqual(wrap('10\u00a0km far', 50), ['10\u00a0km', 'far']);
  assert.deepEqual(wrap('well-known -5', 60), ['well-', 'known', '-5']);
});

test('text wrap: Chinese breaks between characters and keeps closing punctuation; Thai breaks between words', () => {
  assert.deepEqual(wrap('你好世界。再见', 40), ['你好世', '界。再见']);
  assert.ok(breakParts('สวัสดีชาวโลก').length > 1);
  assert.equal(breakParts('สวัสดีชาวโลก').join(''), 'สวัสดีชาวโลก');
});

test('text wrap: mixed sizes measure each run, and runs keep their styles across lines', () => {
  const lines = wrapParagraphs<number>([[{ text: 'ab ', style: 10 }, { text: 'cd ef', style: 20 }]], measure, { width: 70 });
  assert.deepEqual(lines.map((line) => line.pieces), [[{ text: 'ab ', style: 10 }, { text: 'cd', style: 20 }], [{ text: 'ef', style: 20 }]]);
  // A word styled halfway is still one word.
  const joined = wrapParagraphs<number>([[{ text: 'ab cd', style: 10 }, { text: 'ef', style: 10 }]], measure, { width: 50 });
  assert.deepEqual(joined.map((line) => line.pieces.map((piece) => piece.text)), [['ab'], ['cd', 'ef']]);
});

test('text wrap: right-to-left paragraphs keep their direction on every line', () => {
  const lines = wrapParagraphs(plain('שלום abc'), measure, { width: 40 });
  assert.deepEqual(lines.map((line) => line.rtl), [true, true]);
  assert.equal(lineDirection('123 abc'), 'ltr');
});

test('text wrap: a line limit counts wrapped lines and cuts with an ellipsis', () => {
  assert.deepEqual(wrap('the quick brown fox', 100, 1), ['the quick…']);
  assert.deepEqual(wrap('the quick brown fox jumps', 100, 2), ['the quick', 'brown fox…']);
  assert.deepEqual(wrap('ab\ncd', 100, 1), ['ab…'], 'left over paragraphs also show it');
  assert.deepEqual(wrap('ab cd', 100, 1), ['ab cd']);
  assert.deepEqual(wrap('abcdef', 30, 1), ['ab…']);
});
