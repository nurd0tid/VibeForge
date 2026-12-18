import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { embedding, noSubsetting, parseFont, pickFace, standalone, styleWeight, subsetTag, subsetTrueType, toUnicode, widths } from './design-pdf-fonts.ts';

const arial = '/System/Library/Fonts/Supplemental/Arial.ttf';
const avenir = '/System/Library/Fonts/Avenir Next.ttc';

test('pdf fonts: a TrueType face maps characters, measures glyphs and subsets to the glyphs used', { skip: !existsSync(arial) }, () => {
  const face = parseFont(new Uint8Array(readFileSync(arial)));
  assert.equal(face.cff, false);
  assert.ok(face.unitsPerEm > 0 && face.numGlyphs > 100);
  const glyphs = [...'Hello'].map((char) => face.glyphFor(char.codePointAt(0)!));
  assert.ok(glyphs.every((glyph) => glyph > 0), 'every Latin letter has a glyph');
  assert.equal(face.glyphFor(0x10ffff), 0, 'an unmapped character is .notdef');
  assert.ok(face.advance(glyphs[0]) > 0);
  assert.equal(embedding(face), 'allowed');
  const subset = subsetTrueType(face, glyphs);
  assert.ok(subset.length < readFileSync(arial).length / 4, `subset is ${subset.length} bytes`);
  const reread = parseFont(subset);
  assert.equal(reread.numGlyphs, face.numGlyphs, 'glyph IDs are kept');
  assert.equal(reread.advance(glyphs[1]), face.advance(glyphs[1]));
  // The subset keeps the outlines of the used glyphs and empties the others.
  const loca = reread.tables.get('loca')!;
  const view = new DataView(loca.buffer, loca.byteOffset, loca.byteLength);
  const size = (glyph: number) => view.getUint32((glyph + 1) * 4) - view.getUint32(glyph * 4);
  assert.ok(size(glyphs[0]) > 0);
  assert.equal(size(face.glyphFor('Z'.codePointAt(0)!)), 0);
  assert.match(widths(face, glyphs), /^\[\d+ \[\d+\]/);
  const cmap = toUnicode(new Map([[glyphs[0], 'H'], [5, '😀']]));
  assert.match(cmap, /<0005> <D83DDE00>/);
  assert.match(cmap, /> <0048>/);
});

test('pdf fonts: a face is picked from a collection by name, family, weight and slant', { skip: !existsSync(avenir) }, () => {
  const bytes = new Uint8Array(readFileSync(avenir));
  const bold = parseFont(bytes, 'AvenirNext-Bold');
  assert.equal(bold.postscriptName, 'AvenirNext-Bold');
  const whole = standalone(bold);
  assert.equal(parseFont(whole).postscriptName, 'AvenirNext-Bold', 'a collection face becomes a standalone font');
  assert.equal(typeof noSubsetting(bold), 'boolean');
  const installed = [
    { family: 'Avenir Next', style: 'Regular' }, { family: 'Avenir Next', style: 'Demi Bold' }, { family: 'Avenir Next', style: 'Bold Italic' },
    { family: 'Avenir Next', style: 'Bold' }, { family: 'Avenir Next Condensed', style: 'Bold' }, { family: 'Avenir Next', style: 'Ultra Light' },
  ];
  assert.equal(pickFace(installed, 'avenir next', 600, false)?.style, 'Demi Bold');
  assert.equal(pickFace(installed, 'Avenir Next', 700, true)?.style, 'Bold Italic');
  assert.equal(pickFace(installed, 'Avenir Next', 200, false)?.style, 'Ultra Light');
  assert.equal(pickFace(installed, 'Missing', 400, false), undefined);
  assert.equal(styleWeight('Heavy Italic'), 900);
  assert.match(subsetTag('abc'), /^[A-Z]{6}$/);
  assert.equal(embedding({ fsType: 2 }), 'restricted');
  assert.equal(embedding({ fsType: 0x0208 }), 'bitmapOnly');
});
