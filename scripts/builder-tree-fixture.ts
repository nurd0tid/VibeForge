// Creates the portable deep widget document used by the Windows tree journey.
import fs from 'node:fs';
import path from 'node:path';
import { applyOperations, createDocument, type BuilderOperation } from '../src/lib/flutter-builder/model.ts';

const project = process.argv[2];
if (!project) throw new Error('Usage: builder-tree-fixture.ts <project>');
let next = 0;
const id = () => `tree-${++next}`;
let document = createDocument('Widget tree fixture', id);
const home = document.pages[0];
let parent = document.widgets[home.rootId].children[0];
const operations: BuilderOperation[] = [];

// Keep a long spine for ancestor/path/reveal checks and add siblings at every level so the
// rendered tree is large enough to exercise scrolling and search rather than a toy tree.
for (let depth = 0; depth < 17; depth++) {
  const column = id();
  operations.push({ type: 'addWidget', id: column, widgetType: 'Column', parentId: parent });
  for (let sibling = 0; sibling < 6; sibling++) {
    operations.push({ type: 'addWidget', id: id(), widgetType: 'Text', parentId: column, props: { text: `Level ${depth + 1} label ${sibling + 1}` } });
  }
  parent = column;
}
document = applyOperations(document, operations);
fs.mkdirSync(path.join(project, '.vibeforge', 'builder'), { recursive: true });
fs.writeFileSync(path.join(project, '.vibeforge', 'builder', 'app.vfapp.json'), JSON.stringify(document, null, 2));
