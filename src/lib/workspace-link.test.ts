import assert from 'node:assert/strict';
import test from 'node:test';
import { builderWidgetAt, fileFromLink, isBuilderFile } from './workspace-link.ts';

const link = (query: string) => fileFromLink(new URLSearchParams(query));

test('a link names a file inside the project, with an optional position', () => {
  assert.equal(link('project=3'), undefined);
  assert.deepEqual(link('file=lib/main.dart'), { file: 'lib/main.dart' });
  assert.deepEqual(link('file=lib%2Fa%20b.dart&line=12&column=3'), { file: 'lib/a b.dart', line: 12, column: 3 });
  assert.deepEqual(link('file=notes..txt&line=1'), { file: 'notes..txt', line: 1 });
});

test('links that leave the project or have no real position are refused', () => {
  for (const file of ['', '/etc/hosts', '~/x', 'C:\\x', 'c:/x', '\\\\server\\x', '../x', 'lib/../../x', 'lib\\..\\x', 'a%00b']) {
    assert.ok('problem' in link(`file=${file}`)!, file);
  }
  for (const position of ['line=0', 'line=-1', 'line=1.5', 'line=1e3', 'line=', 'line=x', 'line=1&column=0', 'line=99999999999']) {
    assert.ok('problem' in link(`file=a.txt&${position}`)!, position);
  }
});

test('only Dart under lib/vibeforge belongs to the Builder', () => {
  assert.ok(isBuilderFile('/p/app', '/p/app/lib/vibeforge/pages/home.dart'));
  assert.ok(isBuilderFile('C:\\app', 'C:\\app\\lib\\vibeforge\\app.dart'));
  assert.ok(isBuilderFile('C:\\app', '\\app\\lib\\vibeforge\\app.dart'), 'Monaco may omit the Windows drive from a backslash path');
  for (const path of ['/p/app/lib/main.dart', '/p/app2/lib/vibeforge/a.dart', '/p/app/lib/vibeforge/a.json', '/p/app/x/lib/vibeforge/a.dart']) assert.ok(!isBuilderFile('/p/app', path), path);
  assert.ok(!isBuilderFile('', '/lib/vibeforge/a.dart'));
});

const source = `class Home extends StatelessWidget {
  Widget build(BuildContext context) => Scaffold(
    key: const ValueKey('vf:root'),
    // an unbalanced ( in a comment
    body: Column(key: const ValueKey('vf:col'), children: [
      Text('a ) in text', key: const ValueKey('vf:title')),
      for (final (index, item) in items.indexed)
        Card(
          key: ValueKey('vf:card:$index'),
          child: Text(item, key: const ValueKey<String>('vf:name')),
        ),
      const SizedBox(height: 8),
    ]),
  );
}
`;
const at = (text: string) => builderWidgetAt(source, source.indexOf(text) + 1);

test('Show in Builder finds the innermost widget around the cursor, else the nearest', () => {
  assert.equal(at('a ) in text'), 'title');
  assert.equal(at('Text(\'a'), 'title');
  assert.equal(at('Card('), 'card');
  assert.equal(at('child: Text'), 'card');
  assert.equal(at('item, key'), 'name');
  assert.equal(at('SizedBox'), 'col');
  assert.equal(at('body:'), 'root');
  assert.equal(at('class Home'), 'root');
  assert.equal(builderWidgetAt('void main() {}', 3), undefined);
  assert.equal(builderWidgetAt("final a = 'vf:text';", 3), undefined, 'a text that only looks like a key');
});
