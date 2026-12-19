const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { analyze, findSource, mapSource, widgetAt } = require('./flutter-source.cjs');

const dart = `import 'package:flutter/material.dart';
// Text(key: const ValueKey('vf:comment'))
class HomePage extends StatelessWidget {
  @override
  Widget build(BuildContext context) {
    return Scaffold(
      key: const ValueKey('vf:root'),
      body: Column(
        key: const ValueKey('vf:column'),
        children: [
          const Text('It\\'s (odd) \${"}"} {', key: ValueKey('vf:one')),
          for (final index in [1, 2])
            Text('Row \${index + [1, 2].length} (', key: ValueKey('vf:row:\${index}')),
          Semantics(label: r'raw \\', child: DropdownButton<String>(key: const ValueKey<String>('vf:menu'), items: const [])),
        ],
      ),
    );
  }
}
`;

test('every key leads to the code of its widget', () => {
  const spans = new Map(mapSource(dart).map((span) => [span.id, span]));
  assert.deepEqual([...spans.keys()].toSorted(), ['column', 'menu', 'one', 'root', 'row']);
  const text = (id) => dart.slice(spans.get(id).start, spans.get(id).end);
  assert.match(text('one'), /^const Text\('It[\s\S]*'vf:one'\)\)$/);
  assert.match(text('row'), /^Text\('Row[\s\S]*\}'\)\)$/);
  assert.match(text('menu'), /^DropdownButton<String>\([\s\S]*\[\]\)$/);
  assert.match(text('root'), /^Scaffold\([\s\S]*\n {4}\)$/);
  assert.deepEqual([spans.get('column').line, spans.get('column').column, spans.get('column').endLine], [8, 13, 16]);
  assert.equal(widgetAt([...spans.values()], 11, 20, dart), 'one');
  assert.equal(widgetAt([...spans.values()], 10, 12, dart), 'column');
  assert.equal(widgetAt([...spans.values()], 3, 1, dart), undefined);
  assert.deepEqual(mapSource(')]}(\'vf:x'), []);
});

test('a widget is found where its code is now, and problems lead back to it', async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-source-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'lib/vibeforge/pages/home.dart');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await assert.rejects(analyze(root, '/nowhere'), /Generate Dart first/);
  await fs.writeFile(file, dart);
  assert.deepEqual(await findSource(root, 'one'), [{ file, path: 'lib/vibeforge/pages/home.dart', line: 11, column: 11, endLine: 11 }]);
  await fs.writeFile(file, dart.replace('class HomePage', '// Mine\n\nclass HomePage'));
  assert.equal((await findSource(root, 'one'))[0].line, 13);
  assert.deepEqual(await findSource(root, 'gone'), []);
  await assert.rejects(findSource(root, '../x'), /Choose a widget/);

  const tool = path.join(root, process.platform === 'win32' ? 'dart.cmd' : 'dart');
  if (process.platform === 'win32') {
    await fs.writeFile(path.join(root, 'dart-fixture.mjs'), `const file = ${JSON.stringify(file)}; console.log('ERROR|COMPILE_TIME_ERROR|UNDEFINED_NAME|' + file + '|13|20|3|Undefined name a \\\\| b.\\nINFO|LINT|X|' + file + '|1|1|3|Odd.\\n'); process.exitCode = 3;`);
    await fs.writeFile(tool, '@echo off\r\nnode "%~dp0dart-fixture.mjs" %*\r\nexit /b %errorlevel%\r\n');
  } else {
    await fs.writeFile(tool, `#!/bin/sh\nprintf 'ERROR|COMPILE_TIME_ERROR|UNDEFINED_NAME|${file}|13|20|3|Undefined name a \\\\| b.\\nINFO|LINT|X|${file}|1|1|3|Odd.\\n'\nexit 3\n`, { mode: 0o755 });
  }
  const { problems } = await analyze(root, tool);
  assert.deepEqual(problems.map(({ severity, line, message, widget }) => [severity, line, message, widget]), [['error', 13, 'Undefined name a | b.', 'one'], ['info', 1, 'Odd.', undefined]]);
  await fs.writeFile(tool, process.platform === 'win32' ? '@echo off\r\necho broken\r\nexit /b 1\r\n' : '#!/bin/sh\necho broken\nexit 1\n');
  await assert.rejects(analyze(root, tool), /could not run\. broken/);
});
