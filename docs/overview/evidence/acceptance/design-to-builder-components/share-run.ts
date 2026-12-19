// Convert the accepted finance design's three frames with shared components, through the real design engine.
import { createRequire } from 'node:module';
import { applyOperations, createDocument } from '../../../../../src/lib/flutter-builder/model.ts';
import { convertFrame, routeFor, shareComponents, type ConvertedInstance } from '../../../../../src/lib/flutter-builder/from-design.ts';
import { generate } from '../../../../../src/lib/flutter-builder/dart.ts';
const require = createRequire(import.meta.url);
const { makeDesignWorkbench } = require('../../../../../desktop/design-workbench.cjs');
const fs = require('node:fs');
const [file, out] = process.argv.slice(2);
const binary = process.platform === 'win32' ? 'vibeforge-visual-core.exe' : 'vibeforge-visual-core';
const design = makeDesignWorkbench(() => require.resolve(`../../../../../crates/visual-core/target/release/${binary}`), undefined, { getUserData: () => out, chooseOpenFile: async () => file });
const opened = await design.handle({ action: 'open-file' });
if (opened.error) throw new Error(opened.error);
const view = opened.data;
const nodes = view.scene.nodes;
const frames = nodes.filter((n: { parentId: string | null; kind: string; name: string }) => !n.parentId && n.kind === 'frame' && ['Home', 'Live Chart', 'Deposit'].includes(n.name));
let n = 0; const newId = () => `c${++n}`;
let doc = createDocument('Finance', newId);
const routes = new Set(doc.pages.map((p) => p.route));
const ops = []; const instances: ConvertedInstance[] = [];
for (const frame of frames) {
  const route = routeFor(frame.name, routes); routes.add(route);
  const r = convertFrame({ nodes, frameId: frame.id }, { route, assets: new Map(nodes.filter((x: { assetId?: string }) => x.assetId).map((x: { assetId: string }) => [x.assetId, 'assets/vibeforge/x.png'])), newId });
  ops.push(...r.operations); instances.push(...r.instances);
}
doc = applyOperations(doc, ops);
const before = Object.keys(doc.widgets).length;
const shared = shareComponents(doc, instances, newId);
doc = applyOperations(doc, shared.operations);
console.log('instances', instances.length, 'widgets', before, '->', Object.keys(doc.widgets).length);
console.log('components', JSON.stringify(doc.components!.map((c) => ({ name: c.name, params: (c.params ?? []).map((p) => p.name), uses: Object.values(doc.widgets).filter((w) => w.type === 'ComponentInstance' && w.props.component === c.id).length }))));
console.log(shared.notes.join('\n'));
fs.mkdirSync(out, { recursive: true });
for (const f of generate(doc)) { fs.mkdirSync(require('node:path').dirname(`${out}/${f.path}`), { recursive: true }); fs.writeFileSync(`${out}/${f.path}`, f.content); }
fs.writeFileSync(`${out}/builder.json`, JSON.stringify(doc));
