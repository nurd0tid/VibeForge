// Diagnostic script kept as evidence: prints prop differences between converted instances.
import { createRequire } from 'node:module';
import { applyOperations, createDocument } from '../../../../../src/lib/flutter-builder/model.ts';
import type { DesignNode } from '../../../../../src/features/design/client.ts';
import { convertFrame, routeFor, type ConvertedInstance } from '../../../../../src/lib/flutter-builder/from-design.ts';
const require = createRequire(import.meta.url);
const { makeDesignWorkbench } = require('../../../../../desktop/design-workbench.cjs');
const [file, out] = process.argv.slice(2);
const binary = process.platform === 'win32' ? 'vibeforge-visual-core.exe' : 'vibeforge-visual-core';
const design = makeDesignWorkbench(() => require.resolve(`../../../../../crates/visual-core/target/release/${binary}`), undefined, { getUserData: () => out, chooseOpenFile: async () => file });
const nodes: DesignNode[] = (await design.handle({ action: 'open-file' })).data.scene.nodes;
const frames = nodes.filter((n) => !n.parentId && ['Home', 'Live Chart', 'Deposit'].includes(n.name));
let n = 0; const newId = () => `c${++n}`;
let doc = createDocument('F', newId); const routes = new Set(['/']); const ops: Parameters<typeof applyOperations>[1][number][] = []; const inst: ConvertedInstance[] = [];
for (const f of frames) { const r = convertFrame({ nodes, frameId: f.id }, { route: routeFor(f.name, routes), assets: new Map(nodes.filter((x) => x.assetId).map((x) => [x.assetId!, `assets/${x.assetId!.slice(0, 6)}.png`])), newId }); routes.add(routeFor(f.name, new Set())); ops.push(...r.operations); inst.push(...r.instances); }
doc = applyOperations(doc, ops);
const flat = (id: string, path = 'r'): [string, string, Record<string, unknown>][] => { const w = doc.widgets[id]; return [[path, w.type, w.props], ...w.children.flatMap((c, i) => flat(c, `${path}/${i}:${doc.widgets[c].type}`))]; };
for (const name of process.argv.slice(4)) {
  const group = inst.filter((i) => i.componentName === name);
  const base = flat(group[0].widgetId);
  group.slice(1).forEach((g, k) => {
    const other = flat(g.widgetId);
    if (other.length !== base.length) { console.log(name, k + 1, 'tree size', base.length, other.length); return; }
    other.forEach(([p, t, props], i) => { for (const key of new Set([...Object.keys(props), ...Object.keys(base[i][2])])) if (JSON.stringify(props[key]) !== JSON.stringify(base[i][2][key]) && key !== 'text') console.log(name, k + 1, p, t, key, JSON.stringify(base[i][2][key]), '->', JSON.stringify(props[key])); });
  });
}
