import assert from 'node:assert/strict';
import test from 'node:test';
import { applyApprovedGenUiCommands } from './flutter-builder/genui.ts';
import { createDocument } from './flutter-builder/model.ts';
import { generate } from './flutter-builder/dart.ts';

let serial = 0;
const ids = () => `gen${++serial}`;

test('approved GenUI commands render typed built-in widgets without executable workflow', () => {
  const document = createDocument('GenUI', ids);
  const column = document.widgets[document.pages[0].rootId].children[0];
  const next = applyApprovedGenUiCommands(document, [
    { type: 'addWidget', id: 'generated-card', widgetType: 'Container', parentId: column, props: { color: '#E8F5E9', borderRadius: 12 } },
    { type: 'addWidget', id: 'generated-title', widgetType: 'Text', parentId: 'generated-card', props: { text: 'Approved result' } },
    { type: 'updateProps', id: 'generated-title', props: { text: 'Updated result' } },
  ]);
  assert.equal(next.widgets['generated-title'].props.text, 'Updated result');
  const home = generate(next).find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(home, /Updated result/);
  assert.doesNotMatch(home, /Navigator|MethodChannel|api_calls|customAction/);
});

test('GenUI rejects unknown widgets, executable props and unapproved operations', () => {
  const document = createDocument('GenUI', ids);
  const column = document.widgets[document.pages[0].rootId].children[0];
  const reject = (commands: unknown[], pattern: RegExp) => assert.throws(() => applyApprovedGenUiCommands(document, commands), pattern);
  reject([{ type: 'addWidget', id: 'evil', widgetType: 'NotAWidget', parentId: column }], /not an approved built-in/);
  reject([{ type: 'addWidget', id: 'evil', widgetType: 'Button', parentId: column, props: { action: 'navigate' } }], /cannot be supplied/);
  reject([{ type: 'addWidget', id: 'evil', widgetType: 'Text', parentId: column, workflow: 'run' }], /unknown field/);
  reject([{ type: 'setActions', id: 'evil', trigger: 'onTap', actions: [] }], /only addWidget and updateProps/);
  reject([{ type: 'addWidget', id: 'evil', widgetType: 'CustomWidget', parentId: column }], /not an approved built-in/);
});
