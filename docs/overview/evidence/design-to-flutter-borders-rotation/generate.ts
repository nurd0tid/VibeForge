import fs from 'node:fs';
import path from 'node:path';
import { applyOperations, createDocument } from '../../../../src/lib/flutter-builder/model.ts';
import { generate } from '../../../../src/lib/flutter-builder/dart.ts';
import { convertFrame } from '../../../../src/lib/flutter-builder/from-design.ts';
// Fixture: a dashed ticket, a card rotated 30° with its label, a mirrored tag and a 180° turned arrow box.
const out = process.argv[2];
const base = { pageId: 'p', visible: true, locked: false, opacity: 1, rotation: 0, flipX: false, flipY: false, cornerRadius: 0, clipsContent: false, strokeWidth: 1, endArrow: false, closed: false, horizontalSizing: 'fixed', verticalSizing: 'fixed', layoutAbsolute: false, alpha: 1, interactive: true };
const turned = (degrees: number, cx: number, cy: number, w: number, h: number) => {
  const r = (degrees * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r);
  return [cos, sin, -sin, cos, cx - (cos * w / 2 - sin * h / 2), cy - (sin * w / 2 + cos * h / 2)];
};
const screen = { ...base, id: 'screen', parentId: null, name: 'Tickets', kind: 'frame', x: 0, y: 0, width: 375, height: 812, fill: '#ffffff', matrix: [1, 0, 0, 1, 0, 0] };
const ticket = { ...base, id: 'ticket', parentId: 'screen', name: 'Dashed ticket', kind: 'rectangle', x: 20, y: 40, width: 220, height: 80, fill: '#f0fdf4', cornerRadius: 12, stroke: '#16a34a', strokeWidth: 2, dash: [8, 4], matrix: [1, 0, 0, 1, 20, 40] };
const card = { ...base, id: 'card', parentId: 'screen', name: 'Tilted card', kind: 'frame', x: 0, y: 0, width: 160, height: 60, fill: '#859aff', cornerRadius: 8, rotation: 30, matrix: turned(30, 130, 240, 160, 60) };
const [a, b, c, d, e, f] = card.matrix;
const label = { ...base, id: 'label', parentId: 'card', name: 'Card label', kind: 'text', x: 16, y: 18, width: 128, height: 24, text: 'Tilt', fontSize: 18, fontWeight: 700, fill: '#ffffff', matrix: [a, b, c, d, a * 16 + c * 18 + e, b * 16 + d * 18 + f] };
const tag = { ...base, id: 'tag', parentId: 'screen', name: 'Mirrored tag', kind: 'rectangle', x: 0, y: 0, width: 120, height: 40, fill: '#0038ff', cornerRadius: 0, flipX: true, matrix: [-1, 0, 0, 1, 140, 360] };
const arrow = { ...base, id: 'arrow', parentId: 'screen', name: 'Upside-down box', kind: 'rectangle', x: 0, y: 0, width: 80, height: 30, fill: '#f5b301', stroke: '#232526', strokeWidth: 3, dash: [2, 2], rotation: 180, matrix: turned(180, 80, 460, 80, 30) };
const result = convertFrame({ nodes: [screen, ticket, card, label, tag, arrow] as never, frameId: 'screen' }, { route: '/tickets', assets: new Map(), newId: (() => { let n = 0; return () => `c${++n}`; })() });
const document = applyOperations(createDocument('Tickets', (() => { let n = 0; return () => `d${++n}`; })()), result.operations);
for (const file of generate(document)) { const target = path.join(out, file.path); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, file.content); }
console.log(JSON.stringify(result.notes));
