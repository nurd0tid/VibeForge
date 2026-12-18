import fs from 'node:fs';
import path from 'node:path';
import { applyOperations, createDocument } from '../../../../src/lib/flutter-builder/model.ts';
import { generate } from '../../../../src/lib/flutter-builder/dart.ts';
import { convertFrame } from '../../../../src/lib/flutter-builder/from-design.ts';
const out = process.argv[2];
const base = { pageId: 'p', visible: true, locked: false, opacity: 1, rotation: 0, flipX: false, flipY: false, cornerRadius: 0, clipsContent: false, strokeWidth: 1, endArrow: false, closed: false, horizontalSizing: 'fixed', verticalSizing: 'fixed', layoutAbsolute: false, alpha: 1, interactive: true };
const screen = { ...base, id: 'screen', parentId: null, name: 'Badges', kind: 'frame', x: 0, y: 0, width: 375, height: 812, fill: '#ffffff', matrix: [1, 0, 0, 1, 0, 0] };
const star = { ...base, id: 'star', parentId: 'screen', name: 'Rating star', kind: 'star', x: 20, y: 40, width: 40, height: 40, fill: '#f5b301', pointCount: 5, innerRadius: 0.4, matrix: [1, 0, 0, 1, 20, 40] };
const hex = { ...base, id: 'hex', parentId: 'screen', name: 'Hexagon', kind: 'polygon', x: 100, y: 40, width: 30, height: 30, stroke: '#0038ff', strokeWidth: 2, pointCount: 6, matrix: [1, 0, 0, 1, 100, 40] };
const line = { ...base, id: 'line', parentId: 'screen', name: 'Connector', kind: 'line', x: 20, y: 120, width: 200, height: 0, stroke: '#232526', strokeWidth: 2, dash: [8, 4], matrix: [1, 0, 0, 1, 20, 120] };
const dashedStar = { ...base, id: 'dstar', parentId: 'screen', name: 'Dashed star', kind: 'star', x: 20, y: 160, width: 60, height: 60, stroke: '#0038ff', strokeWidth: 2, dash: [6, 3], matrix: [1, 0, 0, 1, 20, 160] };
const card = { ...base, id: 'card', parentId: 'screen', name: 'Card', kind: 'rectangle', x: 20, y: 260, width: 200, height: 80, fill: '#ffffff', cornerRadius: 12, shadows: [{ x: 0, y: 12, blur: 24, color: '#4160d766' }, { x: 0, y: 1, blur: 2, color: '#00000059' }], matrix: [1, 0, 0, 1, 20, 260] };
const result = convertFrame({ nodes: [screen, star, hex, line, dashedStar, card] as never, frameId: 'screen' }, { route: '/badges', assets: new Map(), newId: (() => { let n = 0; return () => `c${++n}`; })() });
const document = applyOperations(createDocument('Shapes', (() => { let n = 0; return () => `d${++n}`; })()), result.operations);
for (const file of generate(document)) { const target = path.join(out, file.path); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, file.content); }
console.log(JSON.stringify(result.notes));
