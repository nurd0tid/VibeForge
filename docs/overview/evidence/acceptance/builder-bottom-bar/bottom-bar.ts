// FF-WGT bottom bar: a custom navigation bar must stay at the bottom of the screen however short the page is.
// Builds three pages with the Builder model and writes the generated Dart into a Flutter project:
//   - Home (tab, short content) and Activity (tab, 60 rows) each draw their bar in the new Bottom bar page slot;
//   - Legacy (not a tab, short content) draws the same bar as the last child of its body Column, the way a page had to
//     before the slot existed, to reproduce the reported defect.
// Usage: node --experimental-strip-types bottom-bar.ts <flutter project>
import fs from 'node:fs';
import path from 'node:path';
import { applyOperations, createDocument, type BuilderOperation } from '/Users/cloudnow/WORK/VibeForge/src/lib/flutter-builder/model.ts';
import { generate } from '/Users/cloudnow/WORK/VibeForge/src/lib/flutter-builder/dart.ts';
const root = process.argv[2];
let n = 0; const id = () => `w${++n}`;
let d = createDocument('Bottom bar demo', id); n = 100;
const home = d.pages[0];
const homeColumn = d.widgets[home.rootId].children[0];
const bar = (owner: string, barId: string): BuilderOperation[] => [
  { type: 'addWidget', id: `${barId}Row`, widgetType: 'Row', parentId: owner, props: { mainAxisAlignment: 'spaceAround' } },
  // Each item shares the width, so the bar fits a 320 px phone and large text.
  { type: 'addWidget', id: `${barId}HomeSlot`, widgetType: 'Expanded', parentId: `${barId}Row` },
  { type: 'addWidget', id: `${barId}Home`, widgetType: 'Button', parentId: `${barId}HomeSlot`, props: { label: 'Home tab' } },
  { type: 'setActions', id: `${barId}Home`, trigger: 'onTap', actions: [{ type: 'navigate', page: home.id }] },
  { type: 'addWidget', id: `${barId}ActivitySlot`, widgetType: 'Expanded', parentId: `${barId}Row` },
  { type: 'addWidget', id: `${barId}Activity`, widgetType: 'Button', parentId: `${barId}ActivitySlot`, props: { label: 'Activity tab' } },
  { type: 'setActions', id: `${barId}Activity`, trigger: 'onTap', actions: [{ type: 'navigate', page: 'activity' }] },
];
const ops: BuilderOperation[] = [
  { type: 'updateProps', id: home.rootId, props: { showAppBar: false } },
  { type: 'addWidget', id: 'homeText', widgetType: 'Text', parentId: homeColumn, props: { text: 'Short home page' } },
  { type: 'addWidget', id: 'homeBar', widgetType: 'BottomBar', parentId: home.rootId, props: { backgroundColor: '#1E2F62' } },
  ...bar('homeBar', 'hb'),
  { type: 'addPage', id: 'activity', rootId: 'activityRoot', name: 'Activity', route: '/activity' },
  { type: 'updateProps', id: 'activityRoot', props: { showAppBar: false } },
  { type: 'addWidget', id: 'activityScroll', widgetType: 'SingleChildScrollView', parentId: 'activityRoot' },
  { type: 'addWidget', id: 'activityColumn', widgetType: 'Column', parentId: 'activityScroll', props: { crossAxisAlignment: 'stretch' } },
  ...Array.from({ length: 60 }, (_, i): BuilderOperation => ({ type: 'addWidget', id: `row${i}`, widgetType: 'Text', parentId: 'activityColumn', props: { text: `Activity row ${i + 1}` } })),
  { type: 'addWidget', id: 'activityBar', widgetType: 'BottomBar', parentId: 'activityRoot', props: { backgroundColor: '#1E2F62' } },
  ...bar('activityBar', 'ab'),
  { type: 'setNavBarStyle', style: 'custom' },
  { type: 'setNavBarItem', pageId: home.id, item: { label: 'Home', icon: 'home' } },
  { type: 'setNavBarItem', pageId: 'activity', item: { label: 'Activity', icon: 'list' } },
  { type: 'addPage', id: 'legacy', rootId: 'legacyRoot', name: 'Legacy', route: '/legacy' },
  { type: 'updateProps', id: 'legacyRoot', props: { showAppBar: false } },
  { type: 'addWidget', id: 'legacyColumn', widgetType: 'Column', parentId: 'legacyRoot' },
  { type: 'addWidget', id: 'legacyText', widgetType: 'Text', parentId: 'legacyColumn', props: { text: 'Short legacy page' } },
  { type: 'addWidget', id: 'legacyBar', widgetType: 'Container', parentId: 'legacyColumn', props: { color: '#1E2F62' } },
  ...bar('legacyBar', 'lb'),
];
d = applyOperations(d, ops);
for (const file of generate(d)) { fs.mkdirSync(path.dirname(path.join(root, file.path)), { recursive: true }); fs.writeFileSync(path.join(root, file.path), file.content); }
fs.mkdirSync(path.join(root, '.vibeforge', 'builder'), { recursive: true });
fs.writeFileSync(path.join(root, '.vibeforge', 'builder', 'app.vfapp.json'), JSON.stringify(d, null, 2));
fs.writeFileSync(path.join(root, 'lib', 'main.dart'), "import 'package:flutter/material.dart';\nimport 'vibeforge/app.dart';\n\nvoid main() => runApp(const VibeForgeApp());\n");
console.log('pages', d.pages.map((page) => `${page.name} ${page.route}`).join(', '));
