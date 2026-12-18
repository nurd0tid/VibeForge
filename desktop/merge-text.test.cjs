const assert = require('node:assert/strict');
const test = require('node:test');
const { mergeText, mergedText } = require('./merge-text.cjs');

const base = "import 'a.dart';\nimport 'b.dart';\n\nclass A {\n  one();\n  two();\n  three();\n  four();\n}\n";

test('changes in different places merge without a question', () => {
  const merge = mergeText(base, base.replace('two();', 'two(); // mine'), base.replace('four();', 'four(1);'));
  assert.equal(merge.conflicts, 0);
  assert.equal(merge.edits, 1);
  assert.equal(mergedText(merge), base.replace('two();', 'two(); // mine').replace('four();', 'four(1);'));
});

test('an insertion and the same change on both sides merge', () => {
  const mine = base.replace('  two();\n', '  two();\n  mine();\n').replace('one', 'uno');
  assert.equal(mergedText(mergeText(base, mine, base.replace('one', 'uno').replace('}\n', '  end();\n}\n'))), mine.replace('}\n', '  end();\n}\n'));
});

test('a change of the same line waits for a choice', () => {
  const merge = mergeText(base, base.replace('two();', 'mine();'), base.replace('two();', 'built();'));
  assert.equal(merge.conflicts, 1);
  assert.equal(mergedText(merge), undefined);
  assert.equal(mergedText(merge, ['mine', 'mine']), undefined, 'one choice per conflict');
  assert.match(mergedText(merge, ['mine']), /one\(\);\n {2}mine\(\);\n {2}three/);
  assert.match(mergedText(merge, ['next']), /one\(\);\n {2}built\(\);\n {2}three/);
  assert.match(mergedText(merge, ['both']), /mine\(\);\n {2}built\(\);/);
});

test('a line edited by hand that generation removes is a conflict, never silent', () => {
  const merge = mergeText(base, base.replace('two();', 'two(2);'), base.replace('  two();\n', ''));
  assert.equal(merge.conflicts, 1);
  assert.deepEqual(merge.pieces.find((piece) => !piece.lines), { base: ['  two();'], mine: ['  two(2);'], next: [] });
});

test('imports added on both sides are kept, and one removed by generation goes', () => {
  const merge = mergeText(base, base.replace("import 'b.dart';", "import 'b.dart';\nimport '../../mine.dart';"), base.replace("import 'b.dart';", "import 'c.dart';"));
  assert.equal(merge.conflicts, 0);
  const text = mergedText(merge);
  for (const wanted of ["import 'a.dart';", "import '../../mine.dart';", "import 'c.dart';"]) assert.ok(text.includes(wanted), wanted);
  assert.doesNotMatch(text, /b\.dart/);
});
