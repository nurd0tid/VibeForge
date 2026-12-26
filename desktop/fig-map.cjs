// Track A — maps a decoded Figma document (fig-kiwi node changes) to an editable VibeForge design document.
// Independent implementation. Every Figma property is either mapped, reported as approximated, or kept raw on the
// layer (`extensions.figma.raw`) and listed in the import report: nothing is dropped silently, and nothing is
// rasterised. Instances are expanded into real instance subtrees that follow the engine's component rules, so
// they stay linked to their main components after import.
const { createHash } = require('node:crypto');

const IMPORTER = { name: 'vibeforge-fig-import', version: '1.0.0' };
const MAX_NODES = 10_000;
const MAX_TEXT_BYTES = 65_536;
const MAX_RAW_NODE_BYTES = 4096;
const MAX_RAW_TOTAL_BYTES = 1_200_000;
const MAX_REPORT_ISSUES = 2000;
const MAX_DOC_ISSUES = 400;
// Real Figma photo fills can be larger than 8 MiB even when the .fig archive is within its 256 MiB limit.
// Keep a per-image bound for hostile inputs while allowing common full-resolution photos through import.
const MAX_IMAGE_BYTES = 24 * 1024 * 1024;

// Properties an instance layer can override (must match crates/visual-core/src/components.rs PROPERTIES).
const PROPERTIES = ['name', 'x', 'y', 'width', 'height', 'fill', 'text', 'assetId', 'visible', 'opacity', 'rotation', 'flipX', 'flipY',
  'cornerRadius', 'cornerRadii', 'cornerSmoothing', 'lockAspectRatio', 'clipsContent', 'stroke', 'strokeWidth', 'strokeWeights', 'fontSize', 'fontWeight', 'textAlign', 'fontFamily', 'lineHeight',
  'pointCount', 'innerRadius', 'endArrow', 'path', 'closed', 'gradient', 'shadows', 'dash', 'layout', 'horizontalSizing',
  'verticalSizing', 'layoutAbsolute', 'constraints', 'textCase', 'textResize', 'maskType', 'backgroundBlur', 'layoutGrids', 'extraFills',
  'imageCrop', 'fillStyle', 'strokeStyle', 'effectStyle', 'textStyle', 'textPath', 'strokeAlign', 'strokeJoin', 'strokeCap', 'blendMode', 'blur', 'letterSpacing', 'paragraphSpacing',
  'maxLines', 'booleanOperation', 'contours', 'branches', 'fillRule', 'isMask', 'textRanges'];
const DEFAULTS = {
  strokeAlign: 'center', blendMode: 'normal', blur: 0, letterSpacing: 0, paragraphSpacing: 0, contours: [], branches: [], isMask: false, textRanges: [],
  constraints: null, textCase: null, textResize: null, maskType: null, backgroundBlur: 0, layoutGrids: null, extraFills: [],
  fill: null, text: null, assetId: null, visible: true, opacity: 1, rotation: 0, flipX: false, flipY: false, cornerRadius: 0, cornerRadii: null, cornerSmoothing: 0, lockAspectRatio: false,
  clipsContent: false, stroke: null, strokeWidth: 0, strokeWeights: null, fontSize: null, fontWeight: null, textAlign: null, fontFamily: null,
  lineHeight: null, pointCount: null, innerRadius: null, endArrow: false, path: [], closed: false, gradient: null, shadows: [], strokeStyle: null, effectStyle: null,
  dash: [], layout: null, horizontalSizing: 'fixed', verticalSizing: 'fixed', layoutAbsolute: false,
};

// Figma fields that are derived caches, bookkeeping or identity: reading them adds nothing editable.
const IGNORED = new Set(['guid', 'phase', 'parentIndex', 'type', 'derivedTextData', 'derivedSymbolData', 'derivedSymbolDataLayoutVersion',
  'fillGeometry', 'strokeGeometry', 'editInfo', 'fontVersion', 'textUserLayoutVersion', 'textExplicitLayoutVersion', 'textBidiVersion',
  'emojiImageSet', 'overrideKey', 'componentKey', 'publishID', 'sharedSymbolVersion', 'sourceLibraryKey', 'isSymbolPublishable',
  'isPublishable', 'vectorOperationVersion', 'documentColorProfile', 'autoRename', 'fontVariantCommonLigatures',
  'fontVariantContextualLigatures', 'textDecorationSkipInk', 'userFacingVersion', 'version', 'sortPosition', 'backgroundEnabled',
  'frameMaskDisabledTag', 'cornerRadiusTag', 'strokeWeightTag', 'maskTag', 'countTag', 'starInnerScaleTag', 'resizeToFitTag', 'layoutGridsTag',
  'textCaseTag', 'textDecorationTag', 'paragraphSpacingTag', 'paragraphIndentTag', 'maskIsOutlineTag', 'containerSupportsFillStrokeAndCorners',
  'containersSupportFillStrokeAndCorners', 'pluginData', 'pluginRelaunchData', 'sharedPluginData', 'internalOnly', 'pageType',
  'isPageDivider', 'backgroundOpacity', 'backgroundPaints', 'bordersTakeSpace', 'variableConsumptionMap', 'parameterConsumptionMap',
  'componentPropDefs', 'componentPropRefs', 'componentPropAssignments', 'stateGroupPropertyValueOrders', 'variantPropSpecs',
  'isSlotContent', 'variableModeBySetMap', 'symbolDescription', 'exportSettings', 'strokeJoin', 'textAlignVertical']);
// Fields this importer maps to the VibeForge model (approximations are reported where they happen).
const MAPPED = new Set(['proportionsConstrained', 'name', 'visible', 'locked', 'opacity', 'size', 'transform', 'fillPaints', 'strokePaints', 'strokeWeight', 'strokeAlign',
  'strokeCap', 'dashPattern', 'cornerRadius', 'rectangleTopLeftCornerRadius', 'rectangleTopRightCornerRadius', 'rectangleBottomLeftCornerRadius',
  'rectangleBottomRightCornerRadius', 'rectangleCornerRadiiIndependent', 'rectangleCornerToolIndependent', 'cornerSmoothing', 'borderTopWeight', 'borderRightWeight', 'borderBottomWeight', 'borderLeftWeight', 'borderStrokeWeights', 'borderStrokeWeightsIndependent', 'effects', 'blendMode',
  'frameMaskDisabled', 'resizeToFit', 'stackMode', 'stackSpacing', 'stackHorizontalPadding', 'stackVerticalPadding', 'stackPaddingRight',
  'stackPaddingBottom', 'stackPrimarySizing', 'stackCounterSizing', 'stackPrimaryAlignItems', 'stackCounterAlignItems', 'stackChildPrimaryGrow',
  'stackChildAlignSelf', 'stackPositioning', 'stackWrap', 'stackCounterSpacing', 'fontSize', 'fontName', 'lineHeight', 'textAlignHorizontal', 'textData', 'textAutoResize', 'textTracking',
  'letterSpacing', 'vectorData', 'textPathStart', 'count', 'starInnerScale', 'arcData', 'symbolData', 'booleanOperation', 'mask', 'horizontalConstraint',
  'verticalConstraint', 'backgroundColor', 'isStateGroup', 'overriddenSymbolID', 'textCase', 'maskType', 'layoutGrids',
  'styleIdForFill', 'styleIdForStrokeFill', 'styleIdForEffect', 'styleIdForText', 'paragraphSpacing', 'gridRows', 'gridColumns', 'gridRowGap', 'gridColumnGap', 'gridRowsSizing', 'gridColumnsSizing',
  'prototypeInteractions', 'transitionNodeID', 'transitionType', 'transitionDuration', 'easingType', 'interactionType', 'prototypeStartingPoint']);
// Document-level records that are not layers: summarised in the import report instead of drawn.
const NOT_LAYERS = new Set(['VARIABLE', 'VARIABLE_SET', 'VARIABLE_OVERRIDE', 'CODE_LIBRARY', 'CODE_FILE', 'MANAGED_STRING']);

// Where a layer sits in its parent's grid; kept raw unless the grid became a VibeForge grid.
const GRID_CHILD = new Set(['gridRowAnchor', 'gridColumnAnchor', 'gridRowSpan', 'gridColumnSpan', 'gridChildHorizontalAlign', 'gridChildVerticalAlign']);

/** The Figma fields behind each report code, kept raw on the layer when the code is reported for it. */
function keptFields(code) {
  const [family] = code.split('.');
  if (family === 'fill') return ['fillPaints'];
  if (family === 'stroke') return ['strokePaints', 'strokeWeight', 'strokeAlign', 'strokeCap', 'dashPattern', 'borderTopWeight', 'borderRightWeight', 'borderBottomWeight', 'borderLeftWeight', 'borderStrokeWeightsIndependent'];
  if (family === 'effect') return ['effects'];
  if (code === 'text.path') return ['textData', 'vectorData', 'textPathStart'];
  if (family === 'text') return ['textData', 'letterSpacing', 'textTracking', 'textCase', 'textDecoration', 'textAlignHorizontal', 'textAlignVertical', 'fontName'];
  if (code === 'layout.constraints') return ['horizontalConstraint', 'verticalConstraint'];
  if (family === 'style') return ['styleIdForFill', 'styleIdForStrokeFill', 'styleIdForEffect', 'styleIdForText'];
  if (code === 'layout.grid') return ['stackMode', 'gridRows', 'gridColumns', 'gridRowGap', 'gridColumnGap', 'gridRowsSizing', 'gridColumnsSizing'];
  if (family === 'layout') return ['stackMode', 'stackPrimaryAlignItems', 'stackCounterAlignItems', 'stackChildAlignSelf', 'stackWrap', 'stackCounterSpacing'];
  if (code === 'shape.cornerRadius') return ['cornerRadius'];
  if (code === 'shape.arc') return ['arcData'];
  if (code === 'layer.mask') return ['mask'];
  if (code === 'layer.blendMode') return ['blendMode'];
  if (code === 'transform.scaled') return ['transform'];
  if (family === 'boolean') return ['booleanOperation'];
  if (family === 'vector') return ['vectorData'];
  if (code === 'size.zero') return ['size'];
  if (family === 'instance') return ['symbolData'];
  return [];
}

const gid = (guid) => (guid ? `${guid.sessionID}:${guid.localID}` : '');
const vfId = (guid) => `f${guid.sessionID}-${guid.localID}`;
const round = (value) => (Math.abs(value) < 1e-9 ? 0 : Math.round(value * 1e6) / 1e6);
const finite = (value, fallback = 0) => (Number.isFinite(value) ? value : fallback);
const hex2 = (value) => Math.round(Math.min(1, Math.max(0, finite(value))) * 255).toString(16).padStart(2, '0');

function colorHex(color, opacity = 1) {
  if (!color) return null;
  const alpha = Math.min(1, Math.max(0, finite(color.a, 1) * finite(opacity, 1)));
  const base = `#${hex2(color.r)}${hex2(color.g)}${hex2(color.b)}`;
  return alpha >= 0.999 ? base : `${base}${hex2(alpha)}`;
}

/** A JSON-safe copy of a Figma value: byte arrays become their length and digest prefix, big integers strings. */
function jsonSafe(value, depth = 0) {
  if (depth > 12) return '[nested]';
  if (typeof value === 'bigint') return String(value);
  if (value instanceof Uint8Array) return { bytes: value.length, sha1: createHash('sha1').update(value).digest('hex') };
  if (Array.isArray(value)) return value.slice(0, 200).map((item) => jsonSafe(item, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = jsonSafe(item, depth + 1);
    return out;
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return String(value);
  return value;
}

function cleanName(value, fallback) {
  const text = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim() : '';
  let name = text || fallback;
  while (Buffer.byteLength(name) > 512) name = name.slice(0, -1);
  return name;
}

function documentName(value) {
  const cleaned = String(value || '').normalize('NFC').replace(/\.fig$/i, '').replace(/[^\p{L}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const start = cleaned.replace(/^[^\p{L}\p{N}]+/u, '');
  return (start || 'Imported design').slice(0, 64).trim() || 'Imported design';
}

// ---------------------------------------------------------------- geometry

/** Decompose a parent-space affine matrix for a box of w × h into the engine's x, y, rotation and flip. */
function placement(matrix, width, height) {
  let a = finite(matrix?.m00, 1);
  let b = finite(matrix?.m10, 0);
  let c = finite(matrix?.m01, 0);
  let d = finite(matrix?.m11, 1);
  const e = finite(matrix?.m02, 0);
  const f = finite(matrix?.m12, 0);
  const sx = Math.hypot(a, b);
  const sy = Math.hypot(c, d);
  const scaled = Math.abs(sx - 1) > 1e-3 || Math.abs(sy - 1) > 1e-3 || Math.abs(a * c + b * d) > 1e-3;
  if (sx > 0) { a /= sx; b /= sx; }
  if (sy > 0) { c /= sy; d /= sy; }
  const flip = a * d - b * c < 0;
  let rotation = flip ? Math.atan2(-b, -a) : Math.atan2(b, a);
  rotation = round((rotation * 180) / Math.PI);
  if (rotation <= -180) rotation += 360;
  // Center of the box in parent space, from the original (possibly scaled) matrix.
  const cx = finite(matrix?.m00, 1) * width / 2 + finite(matrix?.m01, 0) * height / 2 + e;
  const cy = finite(matrix?.m10, 0) * width / 2 + finite(matrix?.m11, 1) * height / 2 + f;
  return { x: round(cx - width / 2), y: round(cy - height / 2), rotation, flipX: flip, scaled };
}

const translateOnly = (matrix) => !matrix || (Math.abs(finite(matrix.m00, 1) - 1) < 1e-6 && Math.abs(finite(matrix.m11, 1) - 1) < 1e-6
  && Math.abs(finite(matrix.m01, 0)) < 1e-6 && Math.abs(finite(matrix.m10, 0)) < 1e-6);

function invert(m) {
  const a = finite(m.m00, 1), b = finite(m.m10, 0), c = finite(m.m01, 0), d = finite(m.m11, 1), e = finite(m.m02, 0), f = finite(m.m12, 0);
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) return null;
  return { m00: d / det, m10: -b / det, m01: -c / det, m11: a / det, m02: (c * f - d * e) / det, m12: (b * e - a * f) / det };
}

/** Gradient angle in clockwise degrees (90 = top to bottom) for a Figma gradient paint on a w × h box. */
function gradientAngle(paint, width, height) {
  const inverse = paint.transform ? invert(paint.transform) : { m00: 1, m10: 0, m01: 0, m11: 1, m02: 0, m12: 0 };
  if (!inverse) return 90;
  const point = (x, y) => [inverse.m00 * x + inverse.m01 * y + inverse.m02, inverse.m10 * x + inverse.m11 * y + inverse.m12];
  const [sx, sy] = point(0, 0.5);
  const [ex, ey] = point(1, 0.5);
  const angle = (Math.atan2((ey - sy) * height, (ex - sx) * width) * 180) / Math.PI;
  return round(angle);
}

// ---------------------------------------------------------------- vectors

/** Parse a Figma vector network blob into vertices, segments and regions. */
function parseVectorNetwork(bytes) {
  if (!bytes || bytes.length < 12) return null;
  const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const vertexCount = view.readUInt32LE(0);
  const segmentCount = view.readUInt32LE(4);
  const regionCount = view.readUInt32LE(8);
  if (vertexCount > 100_000 || segmentCount > 100_000 || regionCount > 10_000) return null;
  let offset = 12;
  const need = (bytesNeeded) => { if (offset + bytesNeeded > view.length) throw new Error('vector network truncated'); };
  const vertices = [];
  const segments = [];
  const regions = [];
  try {
    for (let index = 0; index < vertexCount; index++) {
      need(12);
      vertices.push({ x: view.readFloatLE(offset + 4), y: view.readFloatLE(offset + 8) });
      offset += 12;
    }
    for (let index = 0; index < segmentCount; index++) {
      need(28);
      segments.push({
        start: view.readUInt32LE(offset + 4), ts: [view.readFloatLE(offset + 8), view.readFloatLE(offset + 12)],
        end: view.readUInt32LE(offset + 16), te: [view.readFloatLE(offset + 20), view.readFloatLE(offset + 24)],
      });
      offset += 28;
    }
    for (let index = 0; index < regionCount; index++) {
      need(8);
      const windingRule = view.readUInt32LE(offset) & 1 ? 'NONZERO' : 'ODD';
      const loopCount = view.readUInt32LE(offset + 4);
      offset += 8;
      const loops = [];
      for (let loop = 0; loop < loopCount; loop++) {
        need(4);
        const count = view.readUInt32LE(offset);
        offset += 4;
        need(4 * count);
        const indices = [];
        for (let item = 0; item < count; item++) indices.push(view.readUInt32LE(offset + item * 4));
        offset += 4 * count;
        loops.push(indices);
      }
      regions.push({ windingRule, loops });
    }
  } catch {
    return null;
  }
  if (segments.some((segment) => segment.start >= vertices.length || segment.end >= vertices.length)) return null;
  return { vertices, segments, regions };
}

/** Turn a list of segment indices walked in order into anchors with absolute handles. */
function walkSegments(network, indices, closed) {
  const { vertices, segments } = network;
  const ordered = [];
  let at = null;
  for (let step = 0; step < indices.length; step++) {
    const segment = segments[indices[step]];
    if (!segment) return null;
    let forward = true;
    if (at === null) {
      // Orient the first segment so it continues into the second.
      const next = segments[indices[(step + 1) % indices.length]];
      if (next && indices.length > 1 && (segment.start === next.start || segment.start === next.end) && segment.end !== next.start && segment.end !== next.end) forward = false;
    } else if (segment.start !== at) {
      if (segment.end === at) forward = false;
      else return null;
    }
    const from = forward ? segment.start : segment.end;
    const to = forward ? segment.end : segment.start;
    const out = forward ? segment.ts : segment.te;
    const into = forward ? segment.te : segment.ts;
    ordered.push({ from, to, out, into });
    at = to;
  }
  const points = [];
  const vertex = (index) => vertices[index];
  for (let index = 0; index < ordered.length; index++) {
    const { from, out } = ordered[index];
    const anchor = vertex(from);
    if (!points.length) points.push({ x: anchor.x, y: anchor.y, index: from });
    const last = points[points.length - 1];
    last.via = indices[index];
    if (out[0] || out[1]) last.handleOut = [anchor.x + out[0], anchor.y + out[1]];
    const { to, into } = ordered[index];
    const target = vertex(to);
    const isClosingPoint = closed && index === ordered.length - 1 && to === points[0].index;
    const point = isClosingPoint ? points[0] : { x: target.x, y: target.y, index: to };
    if (into[0] || into[1]) point.handleIn = [target.x + into[0], target.y + into[1]];
    if (!isClosingPoint) points.push(point);
  }
  return points;
}

/** Subpaths of a vector network: region loops are closed paths; other segments form open chains. */
function networkSubpaths(network) {
  const subpaths = [];
  const used = new Set();
  for (const region of network.regions) {
    for (const loop of region.loops) {
      const points = walkSegments(network, loop, true);
      loop.forEach((index) => used.add(index));
      if (points && points.length >= 2) subpaths.push({ points, closed: true, filled: true, rule: region.windingRule });
    }
  }
  // Remaining segments: chain them greedily into open (or naturally closed) paths.
  const remaining = network.segments.map((_, index) => index).filter((index) => !used.has(index));
  const byVertex = new Map();
  for (const index of remaining) {
    const segment = network.segments[index];
    for (const vertex of [segment.start, segment.end]) {
      if (!byVertex.has(vertex)) byVertex.set(vertex, []);
      byVertex.get(vertex).push(index);
    }
  }
  const taken = new Set();
  const degree = (vertex) => (byVertex.get(vertex) ?? []).filter((index) => !taken.has(index)).length;
  while (taken.size < remaining.length) {
    // Prefer starting at an end of a chain.
    let startSegment = remaining.find((index) => !taken.has(index) && (degree(network.segments[index].start) === 1 || degree(network.segments[index].end) === 1))
      ?? remaining.find((index) => !taken.has(index));
    const first = network.segments[startSegment];
    let at = degree(first.start) === 1 ? first.start : degree(first.end) === 1 ? first.end : first.start;
    const chain = [];
    let current = startSegment;
    while (current !== undefined) {
      taken.add(current);
      chain.push(current);
      const segment = network.segments[current];
      at = segment.start === at ? segment.end : segment.start;
      current = (byVertex.get(at) ?? []).find((index) => !taken.has(index));
    }
    const firstSegment = network.segments[chain[0]];
    const lastSegment = network.segments[chain[chain.length - 1]];
    const startVertex = chain.length === 1 ? firstSegment.start : [firstSegment.start, firstSegment.end].find((vertex) => vertex !== network.segments[chain[1]].start && vertex !== network.segments[chain[1]].end) ?? firstSegment.start;
    const closed = chain.length > 2 && (lastSegment.start === startVertex || lastSegment.end === startVertex);
    // walkSegments orients from the first segment's start; reorder so the walk starts at startVertex.
    const points = walkChain(network, chain, startVertex, closed);
    if (points && points.length >= 2) subpaths.push({ points, closed, filled: false });
  }
  return subpaths;
}

/**
 * Subpaths of a network whose lines branch: each connected part becomes one path with the rest as branches off its
 * anchors, numbered as Design Studio numbers them. Returns null when branches add nothing to plain subpaths.
 */
function networkParts(network) {
  const { vertices, segments, regions } = network;
  const used = new Set(regions.flatMap((region) => region.loops.flat()));
  const free = segments.map((_, index) => index).filter((index) => !used.has(index) && segments[index]);
  if (!free.length) return null;
  const at = vertices.map(() => []);
  segments.forEach((segment, index) => { at[segment.start].push(index); if (segment.end !== segment.start) at[segment.end].push(index); });
  const open = new Set(free);
  if (!used.size && !free.some((index) => [segments[index].start, segments[index].end].some((vertex) => at[vertex].length > 2))) return null;
  const nextAt = (vertex) => at[vertex].find((index) => open.has(index));
  const step = (index, from) => {
    const segment = segments[index];
    const forward = segment.start === from;
    return { to: forward ? segment.end : segment.start, out: forward ? segment.ts : segment.te, into: forward ? segment.te : segment.ts };
  };
  const bent = (handle) => Boolean(handle[0] || handle[1]);
  const anchor = (vertex) => ({ x: vertices[vertex].x, y: vertices[vertex].y, index: vertex });
  const absolute = (vertex, handle) => [vertices[vertex].x + handle[0], vertices[vertex].y + handle[1]];

  /** Add every line that hangs on the part's anchors, and on the branches added that way. */
  const grow = (part) => {
    const numbers = new Map();
    part.points.forEach((point, index) => { if (!numbers.has(point.index)) numbers.set(point.index, index); });
    let count = part.points.length;
    const queue = [...numbers.keys()];
    while (queue.length) {
      const from = queue.shift();
      for (let index = nextAt(from); index !== undefined; index = nextAt(from)) {
        const branch = { from: numbers.get(from), points: [] };
        let here = from;
        for (let next = index; next !== undefined; next = nextAt(here)) {
          open.delete(next);
          const { to, out, into } = step(next, here);
          if (bent(out)) { if (branch.points.length) branch.points.at(-1).handleOut = absolute(here, out); else branch.fromHandle = [...out]; }
          if (numbers.has(to)) {
            branch.to = numbers.get(to);
            if (bent(into)) branch.toHandle = [...into];
            break;
          }
          branch.points.push({ ...anchor(to), ...(bent(into) ? { handleIn: absolute(to, into) } : {}) });
          numbers.set(to, count++);
          queue.push(to);
          here = to;
        }
        // A curve from an anchor straight back to itself needs an anchor of its own on the way.
        if (!branch.points.length && branch.to === branch.from) {
          const [x, y] = [vertices[from].x, vertices[from].y];
          const [a, b] = [branch.fromHandle ?? [0, 0], branch.toHandle ?? [0, 0]];
          // Halving the curve: its middle, and the handles each half gets there.
          const middle = [x + 0.375 * (a[0] + b[0]), y + 0.375 * (a[1] + b[1])];
          branch.points.push({ x: middle[0], y: middle[1], handleIn: [x + a[0] / 2 + b[0] / 4, y + a[1] / 2 + b[1] / 4], handleOut: [x + a[0] / 4 + b[0] / 2, y + a[1] / 4 + b[1] / 2] });
          if (branch.fromHandle) branch.fromHandle = [a[0] / 2, a[1] / 2];
          if (branch.toHandle) branch.toHandle = [b[0] / 2, b[1] / 2];
          count++;
        }
        part.branches.push(branch);
      }
    }
    return part;
  };

  const parts = [];
  // Filled areas first. Areas that belong to one region, or share an anchor, stay together in one layer.
  const loops = regions.flatMap((region, owner) => region.loops.map((loop) => ({ owner, rule: region.windingRule, points: walkSegments(network, loop, true) }))).filter((loop) => loop.points?.length >= 2);
  while (loops.length) {
    const group = [loops.shift()];
    const touched = () => new Set(group.flatMap((loop) => loop.points.map((point) => point.index)));
    for (let found = true; found;) {
      const anchors = touched();
      const joined = loops.filter((loop) => group.some((member) => member.owner === loop.owner) || loop.points.some((point) => anchors.has(point.index)));
      found = joined.length > 0;
      for (const loop of joined) group.push(...loops.splice(loops.indexOf(loop), 1));
    }
    // The area with the most lines hanging on it becomes the path; only its anchors can carry branches.
    const hanging = (loop) => loop.points.filter((point) => nextAt(point.index) !== undefined).length;
    group.sort((left, right) => hanging(right) - hanging(left));
    parts.push(grow({ points: group[0].points, contours: group.slice(1).map((loop) => loop.points), closed: true, filled: true, rule: group.some((loop) => loop.rule === 'ODD') ? 'ODD' : 'NONZERO', branches: [] }));
  }
  // Then lines that enclose no filled area, starting at a loose end where there is one.
  while (open.size) {
    const loose = [...open].find((index) => [segments[index].start, segments[index].end].some((vertex) => at[vertex].filter((other) => open.has(other)).length === 1));
    const first = loose ?? [...open][0];
    const degree = (vertex) => at[vertex].filter((index) => open.has(index)).length;
    const start = loose !== undefined && degree(segments[first].start) !== 1 ? segments[first].end : segments[first].start;
    const part = { points: [anchor(start)], contours: [], closed: false, filled: false, branches: [] };
    const seen = new Set([start]);
    let here = start;
    for (;;) {
      const next = at[here].find((index) => open.has(index) && (!seen.has(step(index, here).to) || (step(index, here).to === start && part.points.length > 2)));
      if (next === undefined) break;
      open.delete(next);
      const { to, out, into } = step(next, here);
      const last = part.points.at(-1);
      last.via = next;
      if (bent(out)) last.handleOut = absolute(here, out);
      if (to === start) {
        if (bent(into)) part.points[0].handleIn = absolute(to, into);
        part.closed = true;
        break;
      }
      part.points.push({ ...anchor(to), ...(bent(into) ? { handleIn: absolute(to, into) } : {}) });
      seen.add(to);
      here = to;
    }
    if (part.points.length < 2) { open.delete(first); continue; }
    parts.push(grow(part));
  }
  if (parts.some((part) => part.points.length > 4096 || part.branches.length > 1024)) return null;
  return parts;
}

function walkChain(network, chain, startVertex, closed) {
  const points = [];
  let at = startVertex;
  for (let step = 0; step < chain.length; step++) {
    const segment = network.segments[chain[step]];
    const forward = segment.start === at;
    const from = at;
    const to = forward ? segment.end : segment.start;
    const out = forward ? segment.ts : segment.te;
    const into = forward ? segment.te : segment.ts;
    const anchor = network.vertices[from];
    const target = network.vertices[to];
    if (!points.length) points.push({ x: anchor.x, y: anchor.y, index: from });
    const last = points[points.length - 1];
    last.via = chain[step];
    if (out[0] || out[1]) last.handleOut = [anchor.x + out[0], anchor.y + out[1]];
    const closing = closed && step === chain.length - 1;
    const point = closing ? points[0] : { x: target.x, y: target.y, index: to };
    if (into[0] || into[1]) point.handleIn = [target.x + into[0], target.y + into[1]];
    if (!closing) points.push(point);
    at = to;
  }
  return points;
}

/** Subpaths from a geometry commands blob (1 move, 2 line, 3 quadratic, 4 cubic, 0 close). */
function commandSubpaths(bytes) {
  if (!bytes) return [];
  const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const subpaths = [];
  let current = null;
  let offset = 0;
  const float = () => { const value = view.readFloatLE(offset); offset += 4; return value; };
  try {
    while (offset < view.length) {
      const command = view[offset++];
      if (command === 0) { if (current) { current.closed = true; current = null; } continue; }
      if (command === 1) { current = { points: [{ x: float(), y: float() }], closed: false, filled: true }; subpaths.push(current); continue; }
      if (!current) return subpaths;
      const last = current.points[current.points.length - 1];
      if (command === 2) current.points.push({ x: float(), y: float() });
      else if (command === 3) {
        const [qx, qy, x, y] = [float(), float(), float(), float()];
        last.handleOut = [last.x + (2 / 3) * (qx - last.x), last.y + (2 / 3) * (qy - last.y)];
        current.points.push({ x, y, handleIn: [x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y)] });
      } else if (command === 4) {
        const [c1x, c1y, c2x, c2y, x, y] = [float(), float(), float(), float(), float(), float()];
        last.handleOut = [c1x, c1y];
        current.points.push({ x, y, handleIn: [c2x, c2y] });
      } else return subpaths;
    }
  } catch {
    return subpaths;
  }
  // A closed path that returns to its start repeats the first anchor; merge it.
  for (const subpath of subpaths) {
    const points = subpath.points;
    if (subpath.closed && points.length > 2) {
      const first = points[0];
      const last = points[points.length - 1];
      if (Math.abs(first.x - last.x) < 1e-4 && Math.abs(first.y - last.y) < 1e-4) {
        if (last.handleIn) first.handleIn = last.handleIn;
        points.pop();
      }
    }
  }
  return subpaths.filter((subpath) => subpath.points.length >= 2);
}

// ---------------------------------------------------------------- the importer

function mapFigma(opened, source = {}) {
  const changes = (opened.message?.nodeChanges ?? []).filter((node) => node && node.guid && node.phase !== 'REMOVED');
  const blobs = opened.message?.blobs ?? [];
  const blob = (index) => (Number.isInteger(index) && blobs[index] ? blobs[index].bytes : null);
  const figById = new Map(changes.map((node) => [gid(node.guid), node]));
  const childrenOf = new Map();
  for (const node of changes) {
    const parent = gid(node.parentIndex?.guid);
    if (!parent) continue;
    if (!childrenOf.has(parent)) childrenOf.set(parent, []);
    childrenOf.get(parent).push(node);
  }
  for (const list of childrenOf.values()) {
    list.sort((left, right) => {
      const a = left.parentIndex?.position ?? '';
      const b = right.parentIndex?.position ?? '';
      return a < b ? -1 : a > b ? 1 : 0;
    });
  }

  const issues = [];
  const issueTotals = {};
  const fonts = new Map();
  const assets = new Map();
  const images = new Map();
  const missingImages = new Set();
  let rawBytes = 0;
  let rawDropped = 0;
  let muted = false;
  const report = (severity, code, message, node) => {
    if (muted) return;
    issueTotals[code] = (issueTotals[code] ?? 0) + 1;
    if (node) (node.keep ??= new Set()).add(code);
    if (issues.length < MAX_REPORT_ISSUES) {
      issues.push({ severity, code, message, ...(node ? { nodeId: node.id, sourceId: node.sourceId, name: node.name } : {}) });
    }
  };

  const nodes = new Map(); // vf id -> node record { node (serialisable), meta }
  const take = (id) => nodes.get(id);

  const visiblePaints = (paints) => (Array.isArray(paints) ? paints.filter((paint) => paint && paint.visible !== false && finite(paint.opacity, 1) > 0) : []);

  function applyPaint(out, fig, kind, record) {
    const paints = visiblePaints(fig.fillPaints);
    if (kind === 'group' || kind === 'line') {
      if (paints.length) report('approximated', 'fill.onGroup', `${kind === 'line' ? 'A line' : 'A group'} cannot carry a fill in VibeForge; the fill was kept raw.`, record);
      return;
    }
    if (['TEXT', 'TEXT_PATH'].includes(fig.type) && !Array.isArray(fig.fillPaints)) { out.fill = '#000000'; return; }
    if (!paints.length) return;
    if (paints.length === 1 || kind === 'text') {
      if (paints.length > 1) report('approximated', 'fill.multiple', `${paints.length} fill layers on text; VibeForge renders the top-most one. All fills were kept raw.`, record);
      applyOnePaint(out, paints[paints.length - 1], kind, record);
      return;
    }
    // A layer has one base color or gradient, then one image, then up to 16 colors and gradients above.
    const imageAt = paints.map((paint) => paint.type).lastIndexOf('IMAGE');
    const below = imageAt < 0 ? paints.slice(0, 1) : paints.slice(Math.max(0, imageAt - 1), imageAt + 1);
    const above = paints.slice(imageAt < 0 ? 1 : imageAt + 1);
    if (imageAt > 1 || above.length > 16) report('approximated', 'fill.multiple', `${paints.length} fill layers; only one color or gradient can lie under an image and 16 above it. All fills were kept raw.`, record);
    for (const paint of below) applyOnePaint(out, paint, kind, record);
    const extras = above.slice(0, 16).flatMap((paint) => {
      const one = { width: out.width, height: out.height };
      applyOnePaint(one, paint, kind, record);
      return one.gradient ? [{ gradient: one.gradient }] : one.fill ? [{ fill: one.fill }] : [];
    });
    if (extras.length) out.extraFills = extras;
  }

  function applyOnePaint(out, paint, kind, record) {
    if (paint.blendMode && !['NORMAL', 'PASS_THROUGH'].includes(paint.blendMode)) report('unsupported', 'fill.blendMode', `Fill blend mode ${paint.blendMode} is not supported yet.`, record);
    if (paint.type === 'SOLID') { out.fill = colorHex(paint.color, paint.opacity); return; }
    if (typeof paint.type === 'string' && paint.type.startsWith('GRADIENT_')) {
      let stops = (paint.stops ?? []).map((stop) => ({ color: colorHex(stop.color, paint.opacity), position: Math.min(1, Math.max(0, finite(stop.position))) }))
        .sort((left, right) => left.position - right.position);
      if (stops.length > 16) { report('approximated', 'fill.gradientStops', 'Gradient has more than 16 stops; extra stops were dropped from the editable gradient.', record); stops = stops.slice(0, 16); }
      if (stops.length === 1) stops = [stops[0], { ...stops[0], position: 1 }];
      if (stops.length < 2) return;
      const gradientHandles = () => {
        const raw = Array.isArray(paint.gradientHandlePositions) ? paint.gradientHandlePositions : null;
        if (raw?.length >= 3 && raw.slice(0, 3).every((point) => Number.isFinite(Number(point?.x)) && Number.isFinite(Number(point?.y)))) {
          return raw.slice(0, 3).map((point) => [round(Number(point.x)), round(Number(point.y))]);
        }
        const m = paint.transform;
        if (![m?.m00, m?.m01, m?.m02, m?.m10, m?.m11, m?.m12].every(Number.isFinite)) return null;
        const point = (x, y) => [round(m.m00 * x + m.m01 * y + m.m02), round(m.m10 * x + m.m11 * y + m.m12)];
        return [point(0, 0), point(1, 0), point(0, 1)];
      };
      if (paint.type === 'GRADIENT_LINEAR') {
        const handles = gradientHandles();
        out.gradient = { angle: gradientAngle(paint, out.width || 1, out.height || 1), stops, ...(handles ? { handles } : {}) };
        if (!handles) report('approximated', 'fill.gradientHandles', 'Linear gradient handle positions could not be read; its angle is used across the layer box.', record);
      } else {
        const kind = { GRADIENT_RADIAL: 'radial', GRADIENT_ANGULAR: 'angular', GRADIENT_DIAMOND: 'diamond' }[paint.type];
        if (kind) {
          out.gradient = { kind, angle: 0, stops };
          report('approximated', 'fill.gradientHandles', `${kind} gradient imported centered on the layer; its handle positions are kept raw.`, record);
        } else {
          out.gradient = { angle: 90, stops };
          report('unsupported', 'fill.gradientType', `${paint.type.replace('GRADIENT_', '').toLowerCase()} gradients are not supported yet; shown as a linear gradient with the same stops.`, record);
        }
      }
      return;
    }
    if (paint.type === 'IMAGE') {
      const imageKinds = ['frame', 'component', 'instance', 'section', 'rectangle', 'ellipse', 'polygon', 'star', 'vector'];
      const hash = paint.image?.hash ? Buffer.from(paint.image.hash).toString('hex') : '';
      if (!imageKinds.includes(kind)) { report('unsupported', 'fill.imageOnKind', `Image fills on ${kind} layers are not supported yet.`, record); return; }
      const asset = hash && imageAsset(hash);
      if (!asset) {
        if (hash) missingImages.add(hash);
        report('unsupported', 'fill.imageMissing', hash ? 'The image of this fill is not inside the file (or is not PNG, JPEG, GIF or WebP up to 24 MB).' : 'An image fill without image data.', record);
        return;
      }
      out.assetId = asset;
      if (paint.imageScaleMode === 'STRETCH') applyCrop(out, paint, record);
      else if (paint.imageScaleMode && paint.imageScaleMode !== 'FILL') report('approximated', 'fill.imageScaleMode', `Image scale mode ${paint.imageScaleMode} is shown as Fill.`, record);
      return;
    }
    report('unsupported', 'fill.type', `${paint.type} fills are not supported yet.`, record);
  }

  /** A cropped image: its transform maps the box to the part of the image that shows (both as unit squares). */
  function applyCrop(out, paint, record) {
    const m = paint.transform ?? {};
    const [shownX, shownY] = [finite(m.m00, 1), finite(m.m11, 1)];
    const [fromX, fromY] = [finite(m.m02), finite(m.m12)];
    const fail = (reason) => report('approximated', 'fill.imageCrop', `This image crop ${reason}; the closest crop is shown and the original is kept raw.`, record);
    if (!(shownX > 0 && shownY > 0)) { fail('is mirrored'); return; }
    const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
    const along = (from, shown) => (Math.abs(1 - shown) < 1e-4 ? 0.5 : clamp(from / (1 - shown), 0, 1));
    const crop = { zoom: round(clamp(1 / Math.max(shownX, shownY), 1, 100)), x: round(along(fromX, shownX)), y: round(along(fromY, shownY)) };
    if (crop.zoom !== 1 || crop.x !== 0.5 || crop.y !== 0.5) out.imageCrop = crop;
    const inside = (from, shown) => from >= -0.002 && from + shown <= 1.002;
    const [naturalWidth, naturalHeight] = [finite(paint.originalImageWidth), finite(paint.originalImageHeight)];
    if (Math.abs(finite(m.m01)) > 1e-4 || Math.abs(finite(m.m10)) > 1e-4) fail('is rotated');
    else if (!inside(fromX, shownX) || !inside(fromY, shownY)) fail('leaves part of the layer empty');
    // Both axes must scale the image equally; otherwise it is stretched, not cropped.
    else if (naturalWidth > 0 && naturalHeight > 0 && Math.abs((out.width / (shownX * naturalWidth)) / (out.height / (shownY * naturalHeight)) - 1) > 0.02) fail('stretches the image');
  }

  function imageAsset(hash) {
    if (assets.has(hash)) return assets.get(hash);
    let bytes = null;
    try { bytes = opened.readImage(hash); } catch { bytes = null; }
    const type = bytes && sniff(bytes);
    if (!bytes || !type || bytes.length > MAX_IMAGE_BYTES) { assets.set(hash, null); return null; }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    images.set(sha256, { sha256, mediaType: type, bytes });
    assets.set(hash, sha256);
    return sha256;
  }

  function applyStroke(out, fig, kind, record) {
    const paints = visiblePaints(fig.strokePaints);
    const weight = finite(fig.strokeWeight, 0);
    if (!paints.length || weight <= 0) return;
    if (kind === 'group') { report('approximated', 'stroke.onGroup', 'A group cannot carry a stroke in VibeForge; the stroke was kept raw.', record); return; }
    const paint = paints[paints.length - 1];
    if (paint.type === 'SOLID') out.stroke = colorHex(paint.color, paint.opacity);
    else if (paint.stops?.length) {
      out.stroke = colorHex(paint.stops[0].color, paint.opacity);
      report('approximated', 'stroke.paintType', `${paint.type} stroke shown as a solid color (its first color).`, record);
    } else { report('unsupported', 'stroke.paintType', `${paint.type} strokes are not supported yet.`, record); return; }
    out.strokeWidth = Math.min(1000, weight);
    const rawWeights = fig.borderStrokeWeights ?? fig.strokeWeights ?? (fig.borderTopWeight !== undefined || fig.borderRightWeight !== undefined || fig.borderBottomWeight !== undefined || fig.borderLeftWeight !== undefined
      ? { top: fig.borderTopWeight, right: fig.borderRightWeight, bottom: fig.borderBottomWeight, left: fig.borderLeftWeight }
      : null);
    const sideWeights = Array.isArray(rawWeights)
      ? rawWeights
      : rawWeights && typeof rawWeights === 'object'
        ? [rawWeights.top, rawWeights.right, rawWeights.bottom, rawWeights.left]
        : null;
    if (fig.borderStrokeWeightsIndependent && sideWeights?.length === 4 && sideWeights.every((value) => Number.isFinite(Number(value)))) {
      out.strokeWeights = sideWeights.map((value) => Math.min(1000, Math.max(0, finite(value, weight))));
      out.strokeWidth = Math.max(...out.strokeWeights);
    }
    if (fig.strokeAlign === 'INSIDE' || fig.strokeAlign === 'OUTSIDE') {
      if (kind === 'line') report('approximated', 'stroke.align', `A line's stroke is centered; ${fig.strokeAlign.toLowerCase()} alignment was dropped.`, record);
      else out.strokeAlign = fig.strokeAlign.toLowerCase();
    }
    const join = { MITER: 'miter', ROUND: 'round', BEVEL: 'bevel' }[fig.strokeJoin];
    if (join) out.strokeJoin = join;
    const cap = { NONE: 'none', ROUND: 'round', SQUARE: 'square' }[fig.strokeCap];
    if (cap && kind !== 'text') out.strokeCap = cap;
    else if (fig.borderStrokeWeightsIndependent) report('approximated', 'stroke.independentWeights', 'Figma supplied independent border weights without readable side values; the uniform stroke weight is used.', record);
    if (Array.isArray(fig.dashPattern) && fig.dashPattern.length && kind !== 'group') {
      const dash = fig.dashPattern.slice(0, 8).map((length) => Math.min(1000, Math.max(0.01, finite(length, 1))));
      if (fig.dashPattern.some((length) => !(length > 0))) report('approximated', 'stroke.dashZero', 'Zero-length dashes are drawn as 0.01 px dashes.', record);
      out.dash = dash;
    }
    if (kind === 'line' && ['ARROW_LINES', 'ARROW_EQUILATERAL', 'TRIANGLE_FILLED'].includes(fig.strokeCap)) out.endArrow = true;
    else if (fig.strokeCap && !['NONE', 'ROUND', 'SQUARE'].includes(fig.strokeCap)) report('unsupported', 'stroke.cap', `Stroke cap ${fig.strokeCap} is not supported yet.`, record);
  }

  function applyEffects(out, fig, kind, record) {
    const effects = Array.isArray(fig.effects) ? fig.effects.filter((effect) => effect && effect.visible !== false) : [];
    const shadows = [];
    for (const effect of effects) {
      const inner = effect.type === 'INNER_SHADOW';
      if ((effect.type === 'DROP_SHADOW' || (inner && !['line', 'text'].includes(kind))) && kind !== 'group' && shadows.length < 8) {
        const spread = Math.max(-1000, Math.min(1000, round(finite(effect.spread))));
        shadows.push({
          x: round(finite(effect.offset?.x)), y: round(finite(effect.offset?.y)), blur: Math.min(1000, Math.max(0, round(finite(effect.radius)))),
          color: colorHex(effect.color) ?? '#00000040', ...(spread ? { spread } : {}), ...(inner ? { inner: true } : {}),
        });
      } else if (effect.type === 'FOREGROUND_BLUR' && kind !== 'group') {
        out.blur = Math.min(1000, Math.max(0, round(finite(effect.radius))));
      } else if (effect.type === 'BACKGROUND_BLUR' && !['group', 'line'].includes(kind)) {
        out.backgroundBlur = Math.min(1000, Math.max(0, round(finite(effect.radius))));
      } else {
        report('unsupported', `effect.${String(effect.type).toLowerCase()}`, `${String(effect.type).replace('_', ' ').toLowerCase()} effect is not supported yet${kind === 'group' ? ' on groups' : ''}; kept raw.`, record);
      }
    }
    if (shadows.length) out.shadows = shadows;
  }

  function fontWeight(style) {
    const text = String(style || '').toLowerCase().replace(/[\s_-]/g, '');
    const table = [['thin', 100], ['hairline', 100], ['extralight', 200], ['ultralight', 200], ['semibold', 600], ['demibold', 600], ['extrabold', 800], ['ultrabold', 800],
      ['light', 300], ['medium', 500], ['bold', 700], ['black', 900], ['heavy', 900]];
    for (const [word, weight] of table) if (text.includes(word)) return weight;
    return 400;
  }

  function applyText(out, fig, record) {
    const characters = String(fig.textData?.characters ?? '');
    let text = characters;
    if (Buffer.byteLength(text) > MAX_TEXT_BYTES) {
      while (Buffer.byteLength(text) > MAX_TEXT_BYTES) text = text.slice(0, -1024);
      report('unsupported', 'text.tooLong', 'Text longer than 64 KB was truncated; the full text was kept raw.', record);
    }
    out.text = text;
    const size = finite(fig.fontSize, 12);
    out.fontSize = Math.min(1000, Math.max(1, size));
    const family = String(fig.fontName?.family ?? '').replace(/[;{}"\\\u0000-\u001f]/g, '').trim().slice(0, 64);
    if (family) out.fontFamily = family;
    const style = fig.fontName?.style ?? 'Regular';
    out.fontWeight = fontWeight(style);
    const italic = /italic|oblique/i.test(style);
    const key = family || '(default)';
    if (!fonts.has(key)) fonts.set(key, { family: key, styles: new Set(), layers: 0 });
    fonts.get(key).styles.add(style);
    fonts.get(key).layers++;
    const lineHeight = fig.lineHeight;
    if (lineHeight && Number.isFinite(lineHeight.value)) {
      const px = lineHeight.units === 'PIXELS' ? lineHeight.value : lineHeight.units === 'PERCENT' ? (lineHeight.value / 100) * size : lineHeight.value * size;
      if (px > 0 && px <= 1000) out.lineHeight = round(px);
    }
    const align = { LEFT: 'left', CENTER: 'center', RIGHT: 'right', JUSTIFIED: 'left' }[fig.textAlignHorizontal ?? 'LEFT'];
    if (align && align !== 'left') out.textAlign = align;
    if (fig.textAlignHorizontal === 'JUSTIFIED') report('approximated', 'text.justified', 'Justified text is drawn left aligned.', record);
    if (fig.textAlignVertical && fig.textAlignVertical !== 'TOP') report('approximated', 'text.verticalAlign', `Vertical text alignment ${fig.textAlignVertical.toLowerCase()} is drawn top aligned.`, record);
    const spacing = (value, fontSize) => (value && Number.isFinite(value.value) ? (value.units === 'PERCENT' ? (value.value / 100) * fontSize : value.value) : 0);
    const tracking = typeof fig.textTracking === 'number' && Number.isFinite(fig.textTracking)
      ? fig.textTracking
      : spacing(fig.textTracking, size);
    const letterSpacing = tracking || spacing(fig.letterSpacing, size);
    const paragraphSpacing = finite(fig.paragraphSpacing);
    if (paragraphSpacing > 0) out.paragraphSpacing = round(Math.min(1000, paragraphSpacing));
    if (letterSpacing) out.letterSpacing = round(Math.max(-1000, Math.min(1000, letterSpacing)));
    const textCase = { UPPER: 'upper', LOWER: 'lower', TITLE: 'title' }[fig.textCase];
    const textResize = { WIDTH_AND_HEIGHT: 'autoWidth', HEIGHT: 'autoHeight' }[fig.textAutoResize];
    if (textResize) out.textResize = textResize;
    if (textCase) out.textCase = textCase;
    else if (fig.textCase && fig.textCase !== 'ORIGINAL') report('unsupported', 'text.case', `Text case ${String(fig.textCase).toLowerCase().replace(/_/g, ' ')} is not supported yet; the text is shown as typed.`, record);
    const decoration = { UNDERLINE: 'underline', STRIKETHROUGH: 'strikethrough' }[fig.textDecoration];
    // Styled runs: Figma stores a style ID per UTF-16 code unit and a table of overrides; ranges count code points.
    const ids = Array.isArray(fig.textData?.characterStyleIDs) ? fig.textData.characterStyleIDs : [];
    const table = new Map((fig.textData?.styleOverrideTable ?? []).map((entry) => [entry.styleID, entry]));
    const points = Array.from(text);
    const ranges = [];
    let unit = 0;
    let dropped = false;
    const styleAt = (id) => {
      const entry = id ? table.get(id) : undefined;
      const range = {};
      const entryStyle = entry?.fontName?.style;
      if (entry?.fontName?.family && entry.fontName.family !== fig.fontName?.family) {
        const runFamily = String(entry.fontName.family).replace(/[;{}"\\\u0000-\u001f]/g, '').trim().slice(0, 64);
        if (runFamily) {
          range.fontFamily = runFamily;
          if (!fonts.has(runFamily)) fonts.set(runFamily, { family: runFamily, styles: new Set(), layers: 0 });
          fonts.get(runFamily).styles.add(entryStyle ?? 'Regular');
        }
      }
      if (entryStyle !== undefined && fontWeight(entryStyle) !== out.fontWeight) range.fontWeight = fontWeight(entryStyle);
      const runItalic = entryStyle !== undefined ? /italic|oblique/i.test(entryStyle) : italic;
      if (runItalic) range.italic = true;
      const runSize = Number.isFinite(entry?.fontSize) ? Math.min(1000, Math.max(1, entry.fontSize)) : out.fontSize;
      if (runSize !== out.fontSize) range.fontSize = round(runSize);
      const paints = visiblePaints(entry?.fillPaints);
      if (paints.length && paints.at(-1).type === 'SOLID') range.fill = colorHex(paints.at(-1).color, paints.at(-1).opacity);
      const runDecoration = entry?.textDecoration !== undefined ? { UNDERLINE: 'underline', STRIKETHROUGH: 'strikethrough' }[entry.textDecoration] ?? 'none' : decoration;
      if (runDecoration && runDecoration !== 'none') range.decoration = runDecoration;
      if (entry?.letterSpacing) {
        const value = round(spacing(entry.letterSpacing, runSize));
        if (value !== (out.letterSpacing ?? 0)) range.letterSpacing = value;
      }
      return range;
    };
    for (let index = 0; index < points.length; index++) {
      const id = ids[unit] ?? 0;
      unit += points[index].length;
      const range = styleAt(id);
      if (!Object.keys(range).length) continue;
      const key = JSON.stringify(range);
      const last = ranges.at(-1);
      if (last && last.end === index && last.key === key) last.end = index + 1;
      else if (ranges.length < 1024) ranges.push({ start: index, end: index + 1, ...range, key });
      else dropped = true;
    }
    for (const range of ranges) delete range.key;
    if (ranges.length) out.textRanges = ranges;
    if (dropped) report('approximated', 'text.styleRuns', 'A text layer has more than 1024 styled runs; the rest use the base style.', record);
  }

  // ---- shared styles: named records off the canvas that layers refer to

  const isStyle = (node) => Boolean(node.styleType) && node.styleType !== 'NONE';
  const styles = {};
  const styleIds = new Map(); // Figma guid or library key -> style id, or null when it has no equivalent
  const sameValue = (left, right) => JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
  const textStyleOf = (out) => ({
    ...(out.fontFamily ? { fontFamily: out.fontFamily } : {}), fontWeight: out.fontWeight, fontSize: out.fontSize, ...(out.lineHeight ? { lineHeight: out.lineHeight } : {}),
    letterSpacing: out.letterSpacing ?? 0, paragraphSpacing: out.paragraphSpacing ?? 0,
  });
  function readStyles() {
    for (const fig of changes) {
      if (!isStyle(fig)) continue;
      const name = cleanName(fig.name, 'Style');
      let value = null;
      let reason = `${String(fig.styleType).toLowerCase()} styles have no equivalent yet`;
      muted = true;
      if (fig.styleType === 'FILL') {
        const paints = visiblePaints(fig.fillPaints);
        const out = { width: 100, height: 100 };
        if (paints.length === 1 && paints[0].type !== 'IMAGE') applyOnePaint(out, paints[0], 'rectangle', {});
        if (out.gradient) value = { type: 'paint', gradient: out.gradient };
        else if (out.fill) value = { type: 'paint', fill: out.fill };
        else reason = paints.length > 1 ? 'a style holds one color or gradient, not several fills' : 'a style cannot hold this kind of fill';
      } else if (fig.styleType === 'TEXT') {
        const out = {};
        applyText(out, { ...fig, textData: undefined }, {});
        const font = fonts.get(out.fontFamily ?? '(default)');
        if (font && --font.layers === 0) fonts.delete(font.family);
        value = { type: 'text', ...textStyleOf(out) };
      } else if (fig.styleType === 'STROKE') {
        const out = { width: 100, height: 100 };
        const paints = fig.strokePaints ?? fig.fillPaints;
        applyStroke(out, { ...fig, strokePaints: paints }, 'rectangle', {});
        if (out.stroke || out.strokeWeights || out.strokeWidth) {
          value = { type: 'stroke', ...(out.stroke ? { stroke: out.stroke } : {}), strokeWidth: out.strokeWidth ?? 0, ...(out.strokeWeights ? { strokeWeights: out.strokeWeights } : {}), ...(out.strokeAlign ? { strokeAlign: out.strokeAlign } : {}), ...(out.strokeJoin ? { strokeJoin: out.strokeJoin } : {}), ...(out.strokeCap ? { strokeCap: out.strokeCap } : {}), dash: out.dash ?? [] };
        } else reason = 'a style cannot hold this kind of stroke';
      } else if (fig.styleType === 'EFFECT') {
        const out = { width: 100, height: 100 };
        applyEffects(out, fig, 'rectangle', {});
        if (out.shadows?.length || out.blur || out.backgroundBlur) {
          value = { type: 'effect', shadows: out.shadows ?? [], blur: out.blur ?? 0, backgroundBlur: out.backgroundBlur ?? 0 };
        } else reason = 'a style has no supported visible effects';
      }
      muted = false;
      if (value && Object.keys(styles).length >= 500) { value = null; reason = 'a design holds up to 500 shared styles'; }
      if (value) styles[vfId(fig.guid)] = { name, value };
      else report('unsupported', 'style.unsupported', `Shared style "${name}" was not imported: ${reason}. Layers keep the look it gave them.`);
      for (const key of [gid(fig.guid), fig.key]) if (key) styleIds.set(key, value ? vfId(fig.guid) : null);
    }
  }

  /** Link a layer to its shared styles when they match what the layer shows; its look never changes. */
  function applyStyleLinks(out, fig, kind, record) {
    const find = (reference) => {
      const keys = [gid(reference.guid), reference.assetRef?.key].filter(Boolean);
      const key = keys.find((entry) => styleIds.has(entry));
      if (key) return styleIds.get(key);
      if (keys.length) report('approximated', 'style.missing', 'This layer uses a shared style of another library that is not in the file; its look was kept without the link.', record);
      return null;
    };
    const differs = (name) => report('approximated', 'style.differs', `This layer differs from its shared style "${name}"; its own look was kept without the link.`, record);
    const paint = fig.styleIdForFill && !['group', 'line'].includes(kind) ? find(fig.styleIdForFill) : null;
    if (paint) {
      const { name, value } = styles[paint];
      if (visiblePaints(fig.fillPaints).some((entry) => entry.colorVar)) report('approximated', 'style.variable', `The fill follows a variable, so it is not also linked to the shared style "${name}".`, record);
      else if (sameValue(value.gradient, out.gradient) && (value.gradient || value.fill === out.fill) && !out.extraFills && !out.assetId && !(value.gradient && kind === 'text')) out.fillStyle = paint;
      else differs(name);
    }
    const text = fig.styleIdForText && kind === 'text' ? find(fig.styleIdForText) : null;
    if (text) {
      const { name, value } = styles[text];
      const { type, ...wanted } = value;
      if (type === 'text' && sameValue(wanted, textStyleOf(out))) out.textStyle = text;
      else differs(name);
    }
    const stroke = fig.styleIdForStrokeFill && !['group', 'line'].includes(kind) ? find(fig.styleIdForStrokeFill) : null;
    if (stroke) {
      const { name, value } = styles[stroke];
      const wanted = { type: 'stroke', stroke: out.stroke ?? undefined, strokeWidth: out.strokeWidth ?? 0, strokeWeights: out.strokeWeights, strokeAlign: out.strokeAlign, strokeJoin: out.strokeJoin, strokeCap: out.strokeCap, dash: out.dash ?? [] };
      if (sameValue(value, wanted)) out.strokeStyle = stroke;
      else differs(name);
    }
    const effect = fig.styleIdForEffect && !['group', 'line'].includes(kind) ? find(fig.styleIdForEffect) : null;
    if (effect) {
      const { name, value } = styles[effect];
      const wanted = { type: 'effect', shadows: out.shadows ?? [], blur: out.blur ?? 0, backgroundBlur: out.backgroundBlur ?? 0 };
      if (sameValue(value, wanted)) out.effectStyle = effect;
      else differs(name);
    }
  }

  // ---- grid auto layout

  const trackCount = (tracks) => tracks?.entries?.length ?? 0;
  const gridPlans = new Map(); // Figma guid -> { columns, primary, counter, fill } or { reason }
  /** Whether a Figma grid behaves as equal columns filled row by row, judged by where Figma put its children. */
  function planGrid(fig) {
    const columns = trackCount(fig.gridColumns);
    if (!columns || columns > 100) return { reason: 'its columns could not be read' };
    const order = (tracks) => new Map([...(tracks?.entries ?? [])].sort((a, b) => (a.position < b.position ? -1 : 1)).map((entry, index) => [gid(entry.id), index]));
    const [rowAt, columnAt] = [order(fig.gridRows), order(fig.gridColumns)];
    const all = childrenOf.get(gid(fig.guid)) ?? [];
    const placed = all.filter((node) => !NOT_LAYERS.has(node.type) && node.visible !== false && node.stackPositioning !== 'ABSOLUTE');
    if (!placed.length) return { reason: 'it has no visible layers' };
    if (placed.some((node) => finite(node.gridRowSpan, 1) > 1 || finite(node.gridColumnSpan, 1) > 1)) return { reason: 'a layer spans several cells' };
    const cellOf = (node, index) => (columnAt.has(gid(node.gridColumnAnchor)) ? (rowAt.get(gid(node.gridRowAnchor)) ?? 0) * columns + columnAt.get(gid(node.gridColumnAnchor)) : index);
    const cells = new Map(placed.map((node, index) => [node, cellOf(node, index)]));
    const sorted = [...placed].sort((a, b) => cells.get(a) - cells.get(b));
    if (sorted.some((node, index) => cells.get(node) !== index)) return { reason: 'it has empty cells between its layers' };
    const boxes = sorted.map((node) => ({ x: finite(node.transform?.m02), y: finite(node.transform?.m12), width: finite(node.size?.x), height: finite(node.size?.y) }));
    const left = Math.max(0, finite(fig.stackHorizontalPadding));
    const top = Math.max(0, finite(fig.stackVerticalPadding));
    const right = Math.max(0, finite(fig.stackPaddingRight, left));
    const cell = (finite(fig.size?.x) - left - right - finite(fig.gridColumnGap) * (columns - 1)) / columns;
    const tall = [];
    boxes.forEach((box, index) => { const row = Math.floor(index / columns); tall[row] = Math.max(tall[row] ?? 0, box.height); });
    const share = { start: 0, center: 0.5, end: 1 };
    const fits = (primary, counter) => boxes.every((box, index) => {
      const row = Math.floor(index / columns);
      const y = top + tall.slice(0, row).reduce((sum, height) => sum + height + finite(fig.gridRowGap), 0);
      return Math.abs(box.x - (left + (index % columns) * (cell + finite(fig.gridColumnGap)) + (cell - box.width) * share[primary])) <= 0.75
        && Math.abs(box.y - (y + (tall[row] - box.height) * share[counter])) <= 0.75;
    });
    for (const primary of Object.keys(share)) {
      for (const counter of Object.keys(share)) {
        if (!fits(primary, counter)) continue;
        // The engine fills cells in layer order.
        const rest = all.filter((node) => !cells.has(node));
        childrenOf.set(gid(fig.guid), [...sorted, ...rest]);
        return { columns, primary, counter, fill: new Set(sorted.filter((node, index) => Math.abs(boxes[index].width - cell) <= 0.05).map((node) => gid(node.guid))) };
      }
    }
    return { reason: 'its columns or rows have their own sizes or alignments' };
  }

  function applyLayout(out, fig, kind, record) {
    const mode = fig.stackMode;
    if (!mode || mode === 'NONE') return;
    if (!['frame', 'component', 'instance', 'componentSet'].includes(kind)) { report('unsupported', 'layout.onKind', `Auto layout on ${kind} layers is not supported.`, record); return; }
    const own = mode === 'GRID' ? gridPlans.get(gid(kind === 'instance' && fig.symbolData?.symbolID ? fig.symbolData.symbolID : fig.guid)) : undefined;
    if (mode === 'GRID' && !own?.columns) { report('unsupported', 'layout.grid', `This grid is kept as free placement: ${own?.reason ?? 'its main component is not a grid'}. Its tracks are kept raw.`, record); return; }
    if (mode !== 'HORIZONTAL' && mode !== 'VERTICAL' && mode !== 'GRID') { report('unsupported', 'layout.grid', `${mode} auto layout is not supported yet; kept as free placement.`, record); return; }
    const primary = { MIN: 'start', CENTER: 'center', MAX: 'end', SPACE_BETWEEN: 'spaceBetween', SPACE_EVENLY: 'spaceBetween' }[fig.stackPrimaryAlignItems ?? 'MIN'] ?? 'start';
    const counter = { MIN: 'start', CENTER: 'center', MAX: 'end', BASELINE: mode === 'HORIZONTAL' ? 'baseline' : 'start' }[fig.stackCounterAlignItems ?? 'MIN'] ?? 'start';
    if (fig.stackPrimaryAlignItems === 'SPACE_EVENLY') report('approximated', 'layout.spaceEvenly', 'Space evenly is laid out as space between.', record);
    const left = Math.max(0, finite(fig.stackHorizontalPadding));
    const top = Math.max(0, finite(fig.stackVerticalPadding));
    const right = Math.max(0, finite(fig.stackPaddingRight, left));
    const bottom = Math.max(0, finite(fig.stackPaddingBottom, top));
    out.layout = { direction: mode === 'HORIZONTAL' ? 'horizontal' : 'vertical', gap: round(finite(fig.stackSpacing)), padding: [top, right, bottom, left].map(round), primaryAlign: primary, counterAlign: counter };
    if (own) {
      const rowGap = round(finite(fig.gridRowGap));
      out.layout = { direction: 'horizontal', gap: round(finite(fig.gridColumnGap)), padding: out.layout.padding, primaryAlign: own.primary, counterAlign: own.counter, columns: own.columns, ...(rowGap ? { counterGap: rowGap } : {}) };
    }
    // Wrapping rows (horizontal only), with their own row gap.
    if (fig.stackWrap === 'WRAP' && mode === 'HORIZONTAL') {
      out.layout.wrap = true;
      const rowGap = round(finite(fig.stackCounterSpacing));
      if (rowGap) out.layout.counterGap = rowGap;
    }
    const hugs = (value) => value === 'RESIZE_TO_FIT' || value === 'RESIZE_TO_FIT_WITH_IMPLICIT_SIZE';
    const primaryHug = hugs(fig.stackPrimarySizing);
    const counterHug = hugs(fig.stackCounterSizing);
    if (mode === 'HORIZONTAL' || own) { if (primaryHug) out.horizontalSizing = 'hug'; if (counterHug) out.verticalSizing = 'hug'; }
    else { if (primaryHug) out.verticalSizing = 'hug'; if (counterHug) out.horizontalSizing = 'hug'; }
  }

  function applyChildLayout(out, fig, kind, parentLayout, record) {
    if (!parentLayout) return;
    if (fig.stackPositioning === 'ABSOLUTE') { out.layoutAbsolute = true; return; }
    if (['line', 'vector', 'section'].includes(kind)) return;
    if (parentLayout.columns) {
      if (gridPlans.get(gid(fig.parentIndex?.guid))?.fill?.has(gid(fig.guid))) out.horizontalSizing = 'fill';
      return;
    }
    const horizontal = parentLayout.direction === 'horizontal';
    if (finite(fig.stackChildPrimaryGrow) > 0) out[horizontal ? 'horizontalSizing' : 'verticalSizing'] = 'fill';
    if (fig.stackChildAlignSelf === 'STRETCH') out[horizontal ? 'verticalSizing' : 'horizontalSizing'] = 'fill';
    if (fig.stackChildAlignSelf && !['STRETCH', 'AUTO', 'MIN'].includes(fig.stackChildAlignSelf) && parentLayout.counterAlign === 'start') {
      report('approximated', 'layout.alignSelf', `Per-child alignment ${fig.stackChildAlignSelf.toLowerCase()} follows the container's alignment.`, record);
    }
  }

  /** Keep every Figma field the importer did not map on the layer, within the size budget. */
  function keepRaw(out, fig, record, extra = {}) {
    const raw = {};
    for (const [key, value] of Object.entries(fig)) {
      if (IGNORED.has(key) || MAPPED.has(key)) continue;
      if (GRID_CHILD.has(key) && gridPlans.get(gid(fig.parentIndex?.guid))?.columns) continue;
      raw[key] = jsonSafe(value);
      report('unsupported', `property.${key}`, `Figma property ${key} is not supported yet; kept raw.`, record);
    }
    // Mapped properties that were approximated or not fully supported are kept as read, too.
    for (const code of record.keep ?? []) {
      for (const field of keptFields(code)) {
        if (fig[field] === undefined || raw[field] !== undefined) continue;
        raw[field] = jsonSafe(fig[field]);
        if (field === 'vectorData' && fig.vectorData?.vectorNetworkBlob !== undefined) {
          const bytes = blob(fig.vectorData.vectorNetworkBlob);
          if (bytes && bytes.length <= 2048) raw.vectorNetworkBase64 = Buffer.from(bytes).toString('base64');
        }
      }
    }
    for (const [key, value] of Object.entries(extra)) if (value !== undefined) raw[key] = jsonSafe(value);
    const figma = { id: gid(fig.guid), type: fig.type };
    if (Object.keys(raw).length) {
      const text = JSON.stringify(raw);
      if (text.length <= MAX_RAW_NODE_BYTES && rawBytes + text.length <= MAX_RAW_TOTAL_BYTES) { figma.raw = raw; rawBytes += text.length; }
      else { figma.rawOmitted = Object.keys(raw); rawDropped++; }
    }
    out.extensions = { figma };
  }

  /** Decide the VibeForge kind for a Figma node in its context. */
  /** Variant values from a variant's name ("Size=Large, State=Hover"), or null when the name has none. */
  function variantOf(name) {
    const variant = {};
    for (const part of String(name ?? '').split(',')) {
      const [key, value, extra] = part.split('=').map((item) => item.trim());
      const label = (text) => text && text.length <= 64 && !/[,=\u0000-\u001f]/.test(text);
      if (extra !== undefined || !label(key) || !label(value) || key in variant) return null;
      variant[key] = value;
    }
    return Object.keys(variant).length && Object.keys(variant).length <= 32 ? variant : null;
  }

  /** A variant set: a state group whose layers are all main components with distinct values for the same properties. */
  const variantSets = new Map();
  function variantSet(fig) {
    const key = gid(fig.guid);
    if (variantSets.has(key)) return variantSets.get(key);
    let result = null;
    const children = (childrenOf.get(key) ?? []).filter((child) => !NOT_LAYERS.has(child.type));
    if (fig.isStateGroup && children.length && children.every((child) => child.type === 'SYMBOL')) {
      const variants = children.map((child) => variantOf(child.name));
      const names = variants[0] && Object.keys(variants[0]).sort().join('\u0000');
      const combos = new Set(variants.map((variant) => variant && Object.keys(variant).sort().map((name) => variant[name]).join('\u0000')));
      if (variants.every((variant) => variant && Object.keys(variant).sort().join('\u0000') === names) && combos.size === variants.length) {
        result = new Map(children.map((child, index) => [gid(child.guid), variants[index]]));
      }
    }
    variantSets.set(key, result);
    return result;
  }

  function kindOf(fig, parentKind) {
    switch (fig.type) {
      case 'FRAME': case 'GROUP': {
        if (variantSet(fig)) return 'componentSet';
        const visibleFill = visiblePaints(fig.fillPaints).length || visiblePaints(fig.strokePaints).length && finite(fig.strokeWeight) > 0
          || (fig.effects ?? []).some((effect) => effect?.visible !== false);
        const children = childrenOf.get(gid(fig.guid)) ?? [];
        const groupLike = fig.type === 'GROUP' || fig.resizeToFit === true;
        if (groupLike && children.length && !visibleFill && translateOnly(fig.transform) && !(fig.stackMode && fig.stackMode !== 'NONE')) return 'group';
        return 'frame';
      }
      case 'SLICE': return 'slice';
      case 'SECTION': return parentKind === null || parentKind === 'section' ? 'section' : 'frame';
      case 'RECTANGLE': case 'ROUNDED_RECTANGLE': return 'rectangle';
      case 'ELLIPSE': return 'ellipse';
      case 'LINE': return 'line';
      case 'STAR': return 'star';
      case 'REGULAR_POLYGON': return 'polygon';
      case 'TEXT': case 'TEXT_PATH': return 'text';
      case 'VECTOR': return 'vector';
      case 'SYMBOL': return 'component';
      case 'INSTANCE': return 'instance';
      case 'BOOLEAN_OPERATION': {
        // A live boolean needs operands and no rotation or flip of its own; otherwise its computed result is imported.
        const operands = (childrenOf.get(gid(fig.guid)) ?? []).filter((child) => !NOT_LAYERS.has(child.type));
        return operands.length && translateOnly(fig.transform) ? 'boolean' : 'frame';
      }
      default: return 'frame';
    }
  }

  /**
   * Map one Figma node (already merged with any instance overrides) to engine properties.
   * Returns { node, synth } where synth lists generated child layers (vector subpaths, boolean results).
   */
  function mapProps(fig, kind, context, record) {
    const out = {};
    let width = Math.max(0, finite(fig.size?.x));
    let height = Math.max(0, finite(fig.size?.y));
    const synth = [];
    out.kind = kind;
    out.name = cleanName(fig.name, fig.type ? fig.type.charAt(0) + fig.type.slice(1).toLowerCase().replace(/_/g, ' ') : 'Layer');
    let matrix = fig.transform;
    let path = null;
    if (kind === 'vector') {
      const subpaths = vectorSubpaths(fig, width, height, record);
      if (subpaths.length === 1) {
        // One path, with any lines that branch off it kept as a vector network.
        path = boxFor(subpaths[0], width, height, false);
        ({ width, height, matrix } = vectorBox(fig, path));
      } else if (subpaths.length > 1 && subpaths.every((subpath) => subpath.closed)) {
        // Closed subpaths: one compound vector, so holes cut out with the file's winding rule.
        path = compoundBox(subpaths, width, height);
        ({ width, height, matrix } = vectorBox(fig, path));
      } else if (subpaths.length > 1) {
        // Open and closed subpaths mixed: one editable vector each, inside a group (or a plain frame when the vector is rotated).
        out.kind = translateOnly(fig.transform) ? 'group' : 'frame';
        report('approximated', 'vector.subpaths', `Vector with ${subpaths.length} separate parts, some open and some closed, was split into one editable vector per part.`, record);
        subpaths.forEach((subpath, index) => synth.push({ key: `p${index}`, box: boxFor(subpath, width, height, true), name: `${out.name} ${index + 1}` }));
      } else {
        out.kind = 'rectangle';
        report('unsupported', 'vector.path', 'The vector path could not be read; the layer is shown as its bounding box with the original data kept raw.', record);
      }
    }
    if (fig.type === 'TEXT_PATH') {
      path = textPathOf(fig, width, height, record);
      if (path) ({ width, height, matrix } = vectorBox(fig, path));
    }
    if (kind === 'line') height = 0;
    if (kind !== 'line' && !(out.kind === 'vector' && (width > 0 || height > 0))) {
      if (width <= 0 || height <= 0) {
        if (!(out.kind === 'group')) report('approximated', 'size.zero', 'Zero width or height was raised to 0.01 px, the smallest editable size.', record);
        width = Math.max(width, 0.01);
        height = Math.max(height, 0.01);
      }
    }
    if (kind === 'line' && width <= 0) width = 0.01;
    out.width = round(width);
    out.height = round(height);
    const place = placement(matrix, out.width, out.height);
    out.x = place.x;
    out.y = place.y;
    if (place.scaled) report('approximated', 'transform.scaled', 'A scaled or skewed transform was normalized to rotation and flip.', record);
    if (out.kind !== 'group') {
      if (place.rotation) out.rotation = place.rotation;
      if (place.flipX) out.flipX = true;
    }
    if (fig.visible === false) out.visible = false;
    if (fig.locked === true) out.locked = true;
    if (fig.proportionsConstrained === true && !['slice', 'line', 'group'].includes(out.kind)) out.lockAspectRatio = true;
    const opacity = finite(fig.opacity, 1);
    if (opacity < 1) out.opacity = Math.max(0, round(opacity));
    if (fig.blendMode && !['PASS_THROUGH', 'NORMAL'].includes(fig.blendMode)) {
      const mode = String(fig.blendMode).toLowerCase().replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
      const known = ['darken', 'multiply', 'colorBurn', 'lighten', 'screen', 'colorDodge', 'overlay', 'softLight', 'hardLight', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];
      if (known.includes(mode)) out.blendMode = mode;
      else report('unsupported', 'layer.blendMode', `Layer blend mode ${fig.blendMode} is not supported yet.`, record);
    }
    if (fig.mask) {
      if (['group', 'section'].includes(out.kind)) {
        out.visible = false;
        report('unsupported', 'layer.mask', `A ${out.kind} cannot be a mask; the mask is hidden and the masked layers are shown unclipped.`, record);
      } else {
        out.isMask = true;
        const maskType = { ALPHA: 'alpha', LUMINANCE: 'luminance' }[fig.maskType];
        if (maskType) out.maskType = maskType;
      }
    }
    if (context.insideBoolean) out.visible = false;
    if (out.kind === 'boolean') {
      out.booleanOperation = { UNION: 'union', SUBTRACT: 'subtract', INTERSECT: 'intersect', XOR: 'exclude', EXCLUDE: 'exclude' }[fig.booleanOperation ?? 'UNION'] ?? 'union';
      // The stored result outline, kept inside the layer box; the engine recomputes it from the operands.
      const contours = [];
      let evenOdd = false;
      for (const geometry of fig.fillGeometry ?? []) {
        for (const subpath of commandSubpaths(blob(geometry.commandsBlob))) {
          if (subpath.points.length < 2 || contours.length >= 4096) continue;
          if (geometry.windingRule === 'ODD') evenOdd = true;
          const clamp = (value, limit) => round(Math.min(limit, Math.max(0, value)));
          contours.push(subpath.points.slice(0, 4096).map((point) => ({
            x: clamp(point.x, width), y: clamp(point.y, height),
            ...(point.handleIn ? { handleIn: [round(point.handleIn[0]), round(point.handleIn[1])] } : {}),
            ...(point.handleOut ? { handleOut: [round(point.handleOut[0]), round(point.handleOut[1])] } : {}),
          })));
        }
      }
      if (contours.length) out.contours = contours;
      if (evenOdd) out.fillRule = 'evenodd';
    }
    if ((synth.length && fig.type === 'VECTOR') || (fig.type === 'BOOLEAN_OPERATION' && out.kind !== 'boolean')) {
      // The split subpaths (or the boolean's result vectors) carry the paint.
    } else if (out.kind !== 'group') {
      applyPaint(out, fig, out.kind, record);
      applyStroke(out, fig, out.kind, record);
      applyEffects(out, fig, out.kind, record);
    } else {
      if (visiblePaints(fig.fillPaints).length && kind !== 'vector') report('approximated', 'fill.onGroup', 'A group cannot carry a fill in VibeForge; the fill was kept raw.', record);
      if ((fig.effects ?? []).some((effect) => effect?.visible !== false)) report('unsupported', 'effect.onGroup', 'Effects on groups are not supported yet; kept raw.', record);
    }
    if (path) {
      out.path = path.points;
      if (path.closed) out.closed = true;
      if (path.contours?.length) out.contours = path.contours;
      if (path.branches?.length) out.branches = path.branches;
      if (path.evenOdd) out.fillRule = 'evenodd';
      // Only areas the file marks as filled take the fill.
      if (out.kind === 'vector' && (!path.closed || (path.branches?.length && !path.filled))) {
        delete out.fill;
        delete out.gradient;
        delete out.assetId;
      }
    }
    if (['frame', 'component', 'instance', 'componentSet'].includes(out.kind) && ['FRAME', 'SYMBOL', 'INSTANCE', 'GROUP'].includes(fig.type)) {
      if (fig.frameMaskDisabled !== true && fig.resizeToFit !== true) out.clipsContent = true;
    }
    if (['frame', 'component', 'instance', 'componentSet', 'rectangle'].includes(out.kind)) {
      let radius = finite(fig.cornerRadius);
      if (Number.isFinite(Number(fig.cornerSmoothing))) out.cornerSmoothing = Math.min(1, Math.max(0, Number(fig.cornerSmoothing)));
      if (fig.rectangleCornerRadiiIndependent) {
        const corners = [fig.rectangleTopLeftCornerRadius, fig.rectangleTopRightCornerRadius, fig.rectangleBottomRightCornerRadius, fig.rectangleBottomLeftCornerRadius].map((value) => finite(value, radius));
        if (new Set(corners).size > 1) out.cornerRadii = corners.map((corner) => round(Math.min(Math.max(corner, 0), 10_000_000)));
        radius = corners[0];
      }
      if (radius > 0 && !out.cornerRadii) out.cornerRadius = round(Math.min(radius, 10_000_000));
    } else if (finite(fig.cornerRadius) > 0 && !['text', 'line', 'group'].includes(out.kind)) {
      report('approximated', 'shape.cornerRadius', `Corner radius on ${out.kind} layers is not supported yet; kept raw.`, record);
    }
    if (out.kind === 'polygon' || out.kind === 'star') {
      out.pointCount = Math.min(60, Math.max(3, Math.round(finite(fig.count, out.kind === 'star' ? 5 : 3))));
      if (out.kind === 'star') out.innerRadius = Math.min(1, Math.max(0.01, round(finite(fig.starInnerScale, 0.38))));
    }
    if (out.kind === 'ellipse' && fig.arcData && (finite(fig.arcData.startingAngle) !== 0 || Math.abs(finite(fig.arcData.endingAngle, 2 * Math.PI) - 2 * Math.PI) > 1e-3 || finite(fig.arcData.innerRadius) > 0)) {
      report('unsupported', 'shape.arc', 'Arcs and donuts are not supported yet; drawn as a full ellipse with the arc kept raw.', record);
    }
    if (out.kind === 'text') applyText(out, fig, record);
    if (path?.textPath) {
      out.textPath = path.textPath;
      delete out.textResize;
    }
    applyStyleLinks(out, fig, out.kind, record);
    applyLayout(out, fig, out.kind, record);
    applyChildLayout(out, fig, out.kind, context.parentLayout, record);
    const constraint = { MIN: 'min', FIXED_MIN: 'min', MAX: 'max', FIXED_MAX: 'max', CENTER: 'center', STRETCH: 'stretch', SCALE: 'scale' };
    const horizontal = constraint[fig.horizontalConstraint ?? 'MIN'];
    const vertical = constraint[fig.verticalConstraint ?? 'MIN'];
    if (!horizontal || !vertical) report('unsupported', 'layout.constraints', `Resize constraints (${fig.horizontalConstraint ?? 'MIN'}, ${fig.verticalConstraint ?? 'MIN'}) are not supported; kept raw.`, record);
    else if (horizontal !== 'min' || vertical !== 'min') out.constraints = { ...(horizontal !== 'min' ? { horizontal } : {}), ...(vertical !== 'min' ? { vertical } : {}) };
    if (['frame', 'component', 'instance', 'componentSet'].includes(out.kind) && Array.isArray(fig.layoutGrids)) {
      const grids = [];
      for (const grid of fig.layoutGrids.slice(0, 32)) {
        const pattern = grid.pattern === 'GRID' ? 'grid' : grid.axis === 'Y' ? 'rows' : 'columns';
        const align = { MIN: 'min', CENTER: 'center', STRETCH: 'stretch', MAX: 'max' }[grid.type] ?? 'stretch';
        const clamp = (value) => Math.min(10_000, Math.max(0, round(finite(value))));
        if (finite(grid.offset) < 0) report('approximated', 'layout.gridOffset', `A layout grid offset of ${round(grid.offset)} px is shown as 0; negative offsets are not supported yet.`, record);
        const count = Number.isInteger(grid.numSections) && grid.numSections >= 1 && grid.numSections <= 1000 ? grid.numSections : undefined;
        grids.push({
          pattern, ...(pattern !== 'grid' && count ? { count } : {}), size: pattern === 'grid' ? Math.max(1, clamp(grid.sectionSize)) : clamp(grid.sectionSize),
          gutter: clamp(grid.gutterSize), offset: clamp(grid.offset), align, color: colorHex(grid.color) ?? '#ff000019', ...(grid.visible === false ? { visible: false } : {}),
        });
      }
      if (grids.length) out.layoutGrids = grids;
    }
    if (fig.type === 'BOOLEAN_OPERATION' && out.kind !== 'boolean') {
      const all = (fig.fillGeometry ?? []).flatMap((geometry) => commandSubpaths(blob(geometry.commandsBlob)));
      report('unsupported', 'boolean.live', `Boolean ${String(fig.booleanOperation ?? 'UNION').toLowerCase()} is rotated, flipped or has no operands, so it cannot stay live: the computed result was imported as ${all.length === 1 ? 'an editable vector' : `${all.length} editable vectors`} and the operands are kept as hidden layers.`, record);
      all.forEach((subpath, index) => synth.push({ key: `r${index}`, box: boxFor(subpath, width, height, true), name: all.length === 1 ? `${out.name} result` : `${out.name} result ${index + 1}`, paintFrom: fig }));
      if (!all.length) report('unsupported', 'boolean.result', 'The boolean result geometry is missing; only the hidden operands were imported.', record);
    }
    return { props: out, synth, extra: { ...(fig.type === 'BOOLEAN_OPERATION' ? { booleanOperation: fig.booleanOperation ?? 'UNION' } : {}) } };
  }

  /**
   * Fit a subpath into a layer box. `tight` boxes hug the anchors; otherwise the box keeps the Figma box and grows
   * only where anchors lie outside it. Returns anchors relative to the box and the box offset in the original space.
   */
  function boxFor(subpath, width, height, tight) {
    const points = subpath.points.slice(0, 4096);
    const branches = subpath.branches ?? [];
    const contours = subpath.contours ?? [];
    const all = [...points, ...contours.flat(), ...branches.flatMap((branch) => branch.points)];
    const xs = all.map((point) => point.x);
    const ys = all.map((point) => point.y);
    const minX = tight ? Math.min(...xs) : Math.min(0, ...xs);
    const minY = tight ? Math.min(...ys) : Math.min(0, ...ys);
    const maxX = tight ? Math.max(...xs) : Math.max(width, ...xs);
    const maxY = tight ? Math.max(...ys) : Math.max(height, ...ys);
    const shift = (point) => ({
      x: round(point.x - minX), y: round(point.y - minY),
      ...(point.handleIn ? { handleIn: [round(point.handleIn[0] - minX), round(point.handleIn[1] - minY)] } : {}),
      ...(point.handleOut ? { handleOut: [round(point.handleOut[0] - minX), round(point.handleOut[1] - minY)] } : {}),
    });
    const pair = ([x, y]) => [round(x), round(y)];
    return {
      points: points.map(shift), closed: subpath.closed, offsetX: minX, offsetY: minY, width: maxX - minX, height: maxY - minY, filled: subpath.filled, evenOdd: subpath.rule === 'ODD' && contours.length > 0,
      contours: contours.map((contour) => contour.slice(0, 4096).map(shift)),
      branches: branches.map((branch) => ({
        from: branch.from, ...(branch.to === undefined ? {} : { to: branch.to }), points: branch.points.map(shift),
        ...(branch.fromHandle ? { fromHandle: pair(branch.fromHandle) } : {}), ...(branch.toHandle ? { toHandle: pair(branch.toHandle) } : {}),
      })),
    };
  }

  /** Subpaths of a vector layer in its box space: from the vector network, or rebuilt from fill geometry. */
  function vectorSubpaths(fig, width, height, record) {
    const network = parseVectorNetwork(blob(fig.vectorData?.vectorNetworkBlob));
    const normalized = fig.vectorData?.normalizedSize;
    const scaleX = normalized?.x > 0 ? width / normalized.x : 1;
    const scaleY = normalized?.y > 0 ? height / normalized.y : 1;
    let subpaths = network ? networkParts(network) ?? networkSubpaths(network) : [];
    if (!subpaths.length) {
      subpaths = (fig.fillGeometry ?? []).flatMap((geometry) => commandSubpaths(blob(geometry.commandsBlob)).map((subpath) => ({ ...subpath, rule: geometry.windingRule })));
      if (subpaths.length) report('approximated', 'vector.fromGeometry', 'The vector network could not be read; the outline was rebuilt from the rendered fill geometry.', record);
      return subpaths;
    }
    if (subpaths.some((subpath) => subpath.points.length > 4096)) report('approximated', 'vector.points', 'A vector path with more than 4096 anchors was shortened.', record);
    const scale = (point) => ({
      x: point.x * scaleX, y: point.y * scaleY,
      ...(point.handleIn ? { handleIn: [point.handleIn[0] * scaleX, point.handleIn[1] * scaleY] } : {}),
      ...(point.handleOut ? { handleOut: [point.handleOut[0] * scaleX, point.handleOut[1] * scaleY] } : {}),
    });
    const pair = ([x, y]) => [x * scaleX, y * scaleY];
    return subpaths.map((subpath) => ({
      ...subpath, points: subpath.points.map((point) => ({ ...scale(point), via: point.via, index: point.index })),
      ...(subpath.contours ? { contours: subpath.contours.map((contour) => contour.map(scale)) } : {}),
      ...(subpath.branches ? {
        branches: subpath.branches.map((branch) => ({
          ...branch, points: branch.points.map(scale), ...(branch.fromHandle ? { fromHandle: pair(branch.fromHandle) } : {}), ...(branch.toHandle ? { toHandle: pair(branch.toHandle) } : {}),
        })),
      } : {}),
    }));
  }

  /**
   * The path a text runs along, with where the text starts on it. The file stores the start as a segment of the
   * vector network plus a fraction of that segment (Figma's plugin API: segment and position) and which way it runs;
   * Design Studio stores a share of the whole length, counted in the direction the text runs.
   */
  function textPathOf(fig, width, height, record) {
    const subpaths = vectorSubpaths(fig, width, height, record);
    if (!subpaths.length) {
      report('unsupported', 'text.path', 'The path this text runs along could not be read; the text is shown in lines with the original data kept raw.', record);
      return null;
    }
    const start = finite(fig.textPathStart?.tValue);
    const segment = Math.max(0, Math.floor(start));
    const main = subpaths.find((subpath) => subpath.points.some((point) => point.via === segment)) ?? subpaths[0];
    if (subpaths.length > 1 || main.branches?.length || main.contours?.length) report('approximated', 'text.path', 'This text runs along a path with several parts or branches; only the part it starts on was kept.', record);
    const network = parseVectorNetwork(blob(fig.vectorData?.vectorNetworkBlob));
    const { points, closed } = main;
    let total = 0;
    let before = 0;
    let against = false;
    for (let index = 0; index < points.length - (closed ? 0 : 1); index++) {
      const [from, to] = [points[index], points[(index + 1) % points.length]];
      const [a, b] = [from.handleOut ?? [from.x, from.y], to.handleIn ?? [to.x, to.y]];
      const here = from.via === segment && Boolean(network);
      if (here) against = network.segments[segment].start !== from.index;
      let last = [from.x, from.y];
      let length = 0;
      for (let step = 1; step <= 200; step++) {
        const [t, s] = [step / 200, 1 - step / 200];
        const next = [s ** 3 * from.x + 3 * s * s * t * a[0] + 3 * s * t * t * b[0] + t ** 3 * to.x, s ** 3 * from.y + 3 * s * s * t * a[1] + 3 * s * t * t * b[1] + t ** 3 * to.y];
        length += Math.hypot(next[0] - last[0], next[1] - last[1]);
        last = next;
      }
      if (here) before = total + length * (against ? 1 - (start - segment) : start - segment);
      total += length;
    }
    const flip = (fig.textPathStart?.forward === false) !== against;
    const along = total > 0 ? Math.min(1, Math.max(0, before / total)) : 0;
    const box = boxFor({ points, closed }, width, height, false);
    // On a closed path the end is the start.
    const at = round(flip ? 1 - along : along);
    return { ...box, textPath: { start: closed && at === 1 ? 0 : at, ...(flip ? { flip: true } : {}) } };
  }

  /** One box around several closed subpaths: the first is the path, the rest its contours. */
  function compoundBox(subpaths, width, height) {
    const kept = subpaths.slice(0, 4097).map((subpath) => subpath.points.slice(0, 4096));
    const all = kept.flat();
    const minX = Math.min(0, ...all.map((point) => point.x));
    const minY = Math.min(0, ...all.map((point) => point.y));
    const maxX = Math.max(width, ...all.map((point) => point.x));
    const maxY = Math.max(height, ...all.map((point) => point.y));
    const shift = (point) => ({
      x: round(point.x - minX), y: round(point.y - minY),
      ...(point.handleIn ? { handleIn: [round(point.handleIn[0] - minX), round(point.handleIn[1] - minY)] } : {}),
      ...(point.handleOut ? { handleOut: [round(point.handleOut[0] - minX), round(point.handleOut[1] - minY)] } : {}),
    });
    const [first, ...rest] = kept.map((points) => points.map(shift));
    return { points: first, contours: rest, closed: true, evenOdd: subpaths.some((subpath) => subpath.rule === 'ODD'), offsetX: minX, offsetY: minY, width: maxX - minX, height: maxY - minY };
  }

  /** The vector's box and transform after fitting its anchors (moves the origin when anchors lie outside the Figma box). */
  function vectorBox(fig, path) {
    const m = fig.transform ?? { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };
    const matrix = { ...m, m02: finite(m.m02) + finite(m.m00, 1) * path.offsetX + finite(m.m01) * path.offsetY, m12: finite(m.m12) + finite(m.m10) * path.offsetX + finite(m.m11, 1) * path.offsetY };
    return { width: Math.max(0, path.width), height: Math.max(0, path.height), matrix };
  }

  // ---- build the original (non-instance-copy) tree

  const documentNode = changes.find((node) => node.type === 'DOCUMENT');
  const canvases = (childrenOf.get(gid(documentNode?.guid)) ?? []).filter((node) => node.type === 'CANVAS');
  if (!canvases.length) throw Object.assign(new Error('This .fig file has no pages.'), { code: 'empty' });
  const pending = []; // instance roots to expand
  const counts = { figmaNodes: changes.length, pages: 0, layers: 0, components: 0, instances: 0, detachedInstances: 0, images: 0, textLayers: 0, vectors: 0 };

  function add(id, props, meta) {
    if (nodes.size >= MAX_NODES) {
      throw Object.assign(new Error(`This file has more than ${MAX_NODES.toLocaleString('en-US')} layers after expanding instances, the current Design Studio limit.`), { code: 'tooLarge' });
    }
    if (nodes.has(id)) throw new Error(`Duplicate layer id ${id}`);
    nodes.set(id, { node: { ...props, children: [] }, meta });
  }

  function build(fig, parentId, parentKind, context) {
    const id = vfId(fig.guid);
    const kind = kindOf(fig, parentKind);
    const record = { id, sourceId: gid(fig.guid), name: cleanName(fig.name, fig.type) };
    const { props, synth, extra } = mapProps(fig, kind, context, record);
    if (fig.isStateGroup && kind !== 'componentSet') report('approximated', 'component.variants', 'This variant set has variants without matching property values in their names; it was imported as a frame of components.', record);
    if (parentKind === 'componentSet' && kind === 'component') props.variant = variantSet(figById.get(gid(fig.parentIndex?.guid)))?.get(gid(fig.guid));
    keepRaw(props, fig, record, extra);
    add(id, props, { fig, context, parentId });
    const node = take(id).node;
    if (props.kind === 'instance') {
      const main = figById.get(gid(fig.symbolData?.symbolID));
      if (!main || main.type !== 'SYMBOL') {
        node.kind = 'frame';
        delete node.componentId;
        report('unsupported', 'instance.missingComponent', 'The main component of this instance is not in the file; imported as a frame without its contents.', record);
      } else {
        node.componentId = vfId(main.guid);
        pending.push(id);
      }
      if ((childrenOf.get(gid(fig.guid)) ?? []).length) report('info', 'instance.storedChildren', 'Stored instance children were ignored; the instance was rebuilt from its main component.', record);
      return id;
    }
    const childContext = { parentLayout: node.layout ?? null, insideBoolean: context.insideBoolean || (fig.type === 'BOOLEAN_OPERATION' && node.kind !== 'boolean') };
    for (const child of childrenOf.get(gid(fig.guid)) ?? []) {
      if (NOT_LAYERS.has(child.type) || isStyle(child)) continue;
      node.children.push(build(child, id, node.kind, childContext));
    }
    addSynth(id, node, synth, fig, context);
    return id;
  }

  function addSynth(id, node, synth, fig, context) {
    synth.forEach((item, index) => {
      const childId = `${id}_${item.key}`;
      const child = synthProps(item, fig, node, context, { id: childId, sourceId: gid(fig.guid), name: item.name });
      add(childId, child, { synthOf: id, synthIndex: index });
      node.children.push(childId);
    });
  }

  function synthProps(item, fig, parent, context, record) {
    const box = item.box;
    // Synthetic vectors sit in their parent's box; the parent (group or frame) already carries the transform.
    const out = { kind: 'vector', name: cleanName(item.name, 'Vector'), x: round(box.offsetX), y: round(box.offsetY), width: round(box.width), height: round(box.height), path: box.points };
    if (box.closed) out.closed = true;
    if (box.contours?.length) out.contours = box.contours;
    if (box.branches?.length) out.branches = box.branches;
    if (box.evenOdd) out.fillRule = 'evenodd';
    if (box.closed && !(box.branches?.length && !box.filled)) applyPaint(out, item.paintFrom ?? fig, 'vector', record);
    applyStroke(out, item.paintFrom ?? fig, 'vector', record);
    if (item.paintFrom) applyEffects(out, item.paintFrom, 'vector', record);
    if (fig.visible === false && !item.paintFrom) out.visible = false;
    if (out.width === 0 && out.height === 0) out.width = 0.01;
    out.extensions = { figma: { id: gid(fig.guid), type: fig.type, generated: item.key.startsWith('r') ? 'booleanResult' : 'vectorSubpath' } };
    return out;
  }

  readStyles();
  for (const fig of changes) if (fig.stackMode === 'GRID') gridPlans.set(gid(fig.guid), planGrid(fig));
  const pages = [];
  const internal = [];
  for (const canvas of canvases) {
    const children = (childrenOf.get(gid(canvas.guid)) ?? []).filter((node) => !NOT_LAYERS.has(node.type) && !isStyle(node));
    if (canvas.internalOnly) {
      if (!children.length) continue;
      internal.push(canvas);
    }
    // Keep the component library page in the document so instances remain linked, but mark it with
    // the hidden-page prefix used by published libraries. The editor filters this page from Pages.
    const page = { id: canvas.internalOnly ? `library-${vfId(canvas.guid)}` : vfId(canvas.guid), name: cleanName(canvas.name, 'Page'), children: [] };
    const background = canvas.backgroundColor ? colorHex({ ...canvas.backgroundColor, a: 1 }) : null;
    if (background) page.background = background.slice(0, 7);
    for (const child of children) page.children.push(build(child, null, null, { parentLayout: null, insideBoolean: false }));
    pages.push(page);
  }
  for (const canvas of internal) report('info', 'page.internal', `"${canvas.name}" holds library components used by instances; it was imported as a page so the instances stay linked.`);

  // ---- expand instances (main components first)

  const expanded = new Set();
  const active = new Set();
  const subtree = (id) => {
    const out = [];
    const stack = [id];
    while (stack.length) {
      const current = stack.pop();
      const record = take(current);
      if (!record) continue;
      out.push(current);
      stack.push(...record.node.children);
    }
    return out;
  };

  function freshId(owner, key) {
    const readable = `${owner}_${key}`;
    if (readable.length <= 128 && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(readable) && !nodes.has(readable)) return readable;
    let salt = 0;
    for (;;) {
      let hash = 0xcbf29ce484222325n;
      for (const byte of Buffer.concat([Buffer.from(owner), Buffer.from([0]), Buffer.from(key), Buffer.from(String(salt))])) {
        hash ^= BigInt(byte);
        hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
      }
      const id = `i${hash.toString(16).padStart(16, '0')}`;
      if (!nodes.has(id)) return id;
      salt++;
    }
  }

  const keyOf = (id) => take(id).node.mainId ?? id;
  /** Figma keys that address a layer from an instance: its override key and its guid. */
  const figKeys = (record) => {
    const fig = record.meta.fig;
    if (!fig) return [];
    return [gid(fig.overrideKey), gid(fig.guid)].filter(Boolean);
  };

  function expand(rootId) {
    if (expanded.has(rootId)) return;
    if (active.has(rootId)) throw Object.assign(new Error('A component in this file contains an instance of itself.'), { code: 'malformed' });
    active.add(rootId);
    const root = take(rootId);
    const componentId = root.node.componentId;
    for (const inner of subtree(componentId)) {
      const record = take(inner);
      if (record.node.kind === 'instance' && !record.node.mainId && record.node.componentId) {
        if (subtree(record.node.componentId).includes(rootId)) throw Object.assign(new Error('A component in this file contains an instance of itself.'), { code: 'malformed' });
        expand(inner);
      }
    }
    const fig = root.meta.fig;
    const overrides = new Map();
    for (const override of fig.symbolData?.symbolOverrides ?? []) {
      const path = (override.guidPath?.guids ?? []).map(gid).join('/');
      if (!overrides.has(path)) overrides.set(path, []);
      overrides.get(path).push(override);
    }
    const derived = new Map();
    for (const entry of fig.derivedSymbolData ?? []) derived.set((entry.guidPath?.guids ?? []).map(gid).join('/'), entry);
    const assignments = new Map((fig.componentPropAssignments ?? []).map((assignment) => [gid(assignment.defID), assignment]));
    const swaps = [];
    const used = new Set();
    const record = { id: rootId, sourceId: gid(fig.guid), name: root.node.name };

    // Overrides addressed to the instance root itself (its component's key).
    const componentRecord = take(componentId);
    for (const key of figKeys(componentRecord)) {
      if (overrides.has(key)) used.add(key);
      if (derived.has(key)) used.add(key);
    }

    // Override paths of the copies made here, by source layer: a copy taken from inside a nested instance is
    // addressed through the copy of that nested instance (Figma paths only grow at instance boundaries).
    const pathsBySource = new Map();

    /** Clone `sourceId` as a child of `parentCopyId`. */
    function clone(sourceId, parentCopyId, parentLayout) {
      const source = take(sourceId);
      const key = keyOf(sourceId);
      const id = freshId(parentCopyId, key);
      const paths = source.meta.paths
        ? (pathsBySource.get(source.meta.owner) ?? []).flatMap((prefix) => source.meta.paths.map((own) => [...prefix, ...own]))
        : figKeys(source).map((item) => [item]);
      pathsBySource.set(sourceId, paths);
      const effective = { ...source.meta.fig };
      for (const path of paths) {
        const joined = path.join('/');
        for (const override of overrides.get(joined) ?? []) {
          used.add(joined);
          for (const [field, value] of Object.entries(override)) if (field !== 'guidPath') effective[field] = value;
        }
        const entry = derived.get(joined);
        if (entry) {
          used.add(joined);
          for (const field of ['size', 'transform', 'fontSize', 'fillGeometry', 'strokeGeometry']) if (entry[field] !== undefined) effective[field] = entry[field];
        }
      }
      for (const reference of source.meta.fig.componentPropRefs ?? []) {
        const assignment = assignments.get(gid(reference.defID));
        if (!assignment?.value) continue;
        if (reference.componentPropNodeField === 'TEXT_DATA' && assignment.value.textValue) effective.textData = { ...(effective.textData ?? {}), characters: assignment.value.textValue.characters ?? '' };
        else if (reference.componentPropNodeField === 'VISIBLE' && typeof assignment.value.boolValue === 'boolean') effective.visible = assignment.value.boolValue;
        else if (reference.componentPropNodeField === 'OVERRIDDEN_SYMBOL_ID' && assignment.value.guidValue) effective.overriddenSymbolID = assignment.value.guidValue;
        else report('unsupported', 'component.property', `Component property field ${reference.componentPropNodeField} is not supported yet.`, record);
      }
      const copyRecord = { id, sourceId: gid(effective.guid), name: cleanName(effective.name, 'Layer') };
      const mapKind = source.meta.fig.type === 'VECTOR' ? 'vector' : source.node.kind;
      const mapped = mapProps(effective, mapKind, { parentLayout, insideBoolean: source.meta.context?.insideBoolean }, copyRecord);
      const props = mapped.props;
      props.kind = source.node.kind;
      keepRaw(props, effective, copyRecord, mapped.extra);
      props.mainId = key;
      if (source.node.kind === 'instance') props.componentId = source.node.componentId;
      else delete props.componentId;
      add(id, props, { fig: effective, context: source.meta.context, paths: paths.length ? paths : [[key]], owner: rootId, copyOf: sourceId });
      const node = take(id).node;
      if (effective.overriddenSymbolID && source.node.kind === 'instance') {
        const swapped = figById.get(gid(effective.overriddenSymbolID));
        if (swapped && swapped.type === 'SYMBOL' && vfId(swapped.guid) !== source.node.componentId) swaps.push({ id, component: swapped, paths });
        else if (!swapped) report('unsupported', 'instance.swapMissing', 'A swapped component is not in the file; the original component is shown.', record);
      }
      const synthQueue = [...mapped.synth];
      for (const child of source.node.children) {
        const childRecord = take(child);
        if (childRecord.meta.synthOf) {
          const item = synthQueue.shift();
          const childId = freshId(id, keyOf(child));
          const childProps = item
            ? synthProps(item, effective, node, { parentLayout: node.layout ?? null }, { id: childId, sourceId: gid(effective.guid), name: item.name })
            : { ...childRecord.node, children: undefined };
          delete childProps.children;
          childProps.mainId = keyOf(child);
          add(childId, childProps, { synthOf: id, copyOf: child });
          node.children.push(childId);
          continue;
        }
        node.children.push(clone(child, id, node.layout ?? null));
      }
      return id;
    }

    // The instance root's own children follow the main component's children.
    for (const child of componentRecord.node.children) {
      if (take(child).meta.synthOf) continue;
      root.node.children.push(clone(child, rootId, root.node.layout ?? null));
    }
    for (const [path] of overrides) {
      if (!used.has(path) && path) report('info', 'instance.unmatchedOverride', `An override for a layer that is not in the main component (${path}) was kept raw.`, record);
    }
    if (swaps.length) detach(rootId, swaps, overrides, derived);
    active.delete(rootId);
    expanded.add(rootId);
  }

  /**
   * Instance swaps are not supported by the engine's component model: detach the instance into ordinary layers,
   * then rebuild each swapped nested instance from its swapped component so the result matches Figma.
   */
  function detach(rootId, swaps, overrides, derived) {
    const root = take(rootId);
    report('approximated', 'instance.swap', `Instance "${root.node.name}" swaps ${swaps.length} nested component${swaps.length === 1 ? '' : 's'}; it was detached into editable layers and the swapped parts are linked to their new components.`, { id: rootId, sourceId: gid(root.meta.fig.guid), name: root.node.name });
    counts.detachedInstances++;
    root.node.kind = 'frame';
    delete root.node.componentId;
    const swappedIds = new Set(swaps.map((swap) => swap.id));
    // Copies become plain layers, except the subtrees of nested instance roots, which stay their own instances.
    const visit = (id, insideNested) => {
      const record = take(id);
      const node = record.node;
      if (id !== rootId && !insideNested) {
        delete node.mainId;
        delete node.overrides;
      }
      const nestedRoot = id !== rootId && !insideNested && node.kind === 'instance';
      if (nestedRoot && swappedIds.has(id)) return;
      for (const child of node.children) visit(child, insideNested || nestedRoot);
    };
    visit(rootId, false);
    for (const swap of swaps) {
      const target = take(swap.id);
      // Remove the copies taken from the original component, then expand the swapped component in place.
      const stale = [...target.node.children];
      while (stale.length) {
        const id = stale.pop();
        const record = take(id);
        if (!record) continue;
        stale.push(...record.node.children);
        nodes.delete(id);
      }
      target.node.children = [];
      target.node.componentId = vfId(swap.component.guid);
      delete target.node.mainId;
      // Overrides and derived data addressed below the swapped layer, re-rooted at it.
      const prefixes = swap.paths.map((path) => path.join('/') + '/');
      const symbolOverrides = [];
      for (const [path, list] of overrides) for (const prefix of prefixes) if (path.startsWith(prefix)) for (const item of list) symbolOverrides.push({ ...item, guidPath: { guids: path.slice(prefix.length).split('/').map(toGuid) } });
      const derivedSymbolData = [];
      for (const [path, entry] of derived) for (const prefix of prefixes) if (path.startsWith(prefix)) derivedSymbolData.push({ ...entry, guidPath: { guids: path.slice(prefix.length).split('/').map(toGuid) } });
      target.meta.fig = { ...target.meta.fig, symbolData: { symbolID: swap.component.guid, symbolOverrides }, derivedSymbolData };
      expand(swap.id);
    }
  }
  const toGuid = (text) => { const [sessionID, localID] = text.split(':').map(Number); return { sessionID, localID }; };

  for (const id of [...pending]) {
    if (take(id)?.node.kind === 'instance') expand(id);
  }

  // ---- overrides: every property where an instance layer differs from what the engine would copy from its source

  const canonical = (value) => JSON.stringify(value, (key, item) => (item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map((name) => [name, item[name]])) : item));
  const valueOf = (node, property) => (node[property] === undefined ? DEFAULTS[property] ?? null : node[property]);
  function markOverrides(targetId, sourceId, isRoot) {
    const target = take(targetId).node;
    const source = take(sourceId).node;
    const overridden = new Set(target.overrides ?? []);
    for (const property of PROPERTIES) {
      if (isRoot && (property === 'x' || property === 'y')) continue;
      if (canonical(valueOf(target, property)) !== canonical(valueOf(source, property))) overridden.add(property);
    }
    if (overridden.size) target.overrides = [...overridden].sort();
    else delete target.overrides;
    const byKey = new Map(target.children.map((child) => [take(child).node.mainId, child]));
    for (const sourceChild of source.children) {
      const match = byKey.get(keyOf(sourceChild));
      if (!match) throw new Error(`Instance ${targetId} lost the copy of ${sourceChild}.`);
      markOverrides(match, sourceChild, false);
    }
    if (target.children.length !== source.children.length) throw new Error(`Instance ${targetId} does not follow its main component.`);
  }
  for (const [id, record] of nodes) {
    if (record.node.kind === 'instance' && !record.node.mainId) {
      counts.instances++;
      markOverrides(id, record.node.componentId, true);
    }
  }

  // ---- variables, bindings and modes

  const variableKinds = { COLOR: 'color', FLOAT: 'number', STRING: 'string', BOOLEAN: 'boolean' };
  const SCOPES = {
    ALL_FILLS: ['fill'], FRAME_FILL: ['fill'], SHAPE_FILL: ['fill'], TEXT_FILL: ['fill'], STROKE_COLOR: ['stroke'], STROKE_FLOAT: ['strokeWidth'],
    CORNER_RADIUS: ['cornerRadius'], WIDTH_HEIGHT: ['width', 'height'], GAP: ['gap', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'],
    OPACITY: ['opacity'], FONT_SIZE: ['fontSize'], LINE_HEIGHT: ['lineHeight'], LETTER_SPACING: ['letterSpacing'],
    PARAGRAPH_SPACING: ['paragraphSpacing'], TEXT_CONTENT: ['text'], FONT_FAMILY: ['fontFamily'],
  };
  const SCOPE_KIND = { fill: 'color', stroke: 'color', text: 'string', fontFamily: 'string', visible: 'boolean' };
  const collections = {};
  const variableMap = {};
  const variableIds = new Map();
  for (const set of changes.filter((node) => node.type === 'VARIABLE_SET').slice(0, 256)) {
    const modes = (set.variableSetModes ?? []).filter((mode) => mode?.id).slice(0, 40).map((mode, index) => ({ id: vfId(mode.id), name: String(mode.name || `Mode ${index + 1}`).slice(0, 64) }));
    if (!modes.length) { report('unsupported', 'variables.collection', `Variable collection "${cleanName(set.name, 'Collection')}" has no modes and was not imported.`); continue; }
    collections[vfId(set.guid)] = { name: cleanName(set.name, 'Collection'), modes };
  }
  const literal = (value, kind) => {
    if (!value) return undefined;
    if (kind === 'color' && value.colorValue) return colorHex(value.colorValue);
    if (kind === 'number' && Number.isFinite(value.floatValue)) return round(value.floatValue);
    if (kind === 'string' && typeof value.textValue === 'string') return value.textValue.slice(0, 10_000);
    if (kind === 'boolean' && typeof value.boolValue === 'boolean') return value.boolValue;
    return undefined;
  };
  const figVariables = changes.filter((node) => node.type === 'VARIABLE');
  for (const variable of figVariables) {
    const kind = variableKinds[variable.variableResolvedType];
    const collection = collections[vfId(variable.variableSetID?.guid ?? { sessionID: -1, localID: -1 })];
    if (!kind || !collection) {
      report('unsupported', 'variables.type', `Variable "${cleanName(variable.name, 'Variable')}" (${String(variable.variableResolvedType ?? 'unknown').toLowerCase()}) is not supported yet; kept raw in the import record.`);
      continue;
    }
    variableIds.set(gid(variable.guid), vfId(variable.guid));
  }
  for (const variable of figVariables) {
    const id = variableIds.get(gid(variable.guid));
    if (!id) continue;
    const kind = variableKinds[variable.variableResolvedType];
    const collectionId = vfId(variable.variableSetID.guid);
    const values = {};
    const byMode = new Map((variable.variableDataValues?.entries ?? []).map((entry) => [vfId(entry.modeID ?? { sessionID: -1, localID: -1 }), entry.variableData]));
    let fallback;
    for (const mode of collections[collectionId].modes) {
      const data = byMode.get(mode.id);
      const alias = data?.value?.alias?.guid && variableIds.get(gid(data.value.alias.guid));
      const value = alias ? { alias } : literal(data?.value, kind);
      if (value !== undefined) { values[mode.id] = value; fallback ??= value; }
    }
    if (fallback === undefined) { report('unsupported', 'variables.value', `Variable "${cleanName(variable.name, 'Variable')}" has no readable value; it was not imported.`); variableIds.delete(gid(variable.guid)); continue; }
    for (const mode of collections[collectionId].modes) {
      if (values[mode.id] === undefined) {
        values[mode.id] = fallback;
        report('approximated', 'variables.modeValue', `Variable "${cleanName(variable.name, 'Variable')}" has no value for mode "${mode.name}"; its first value is used.`);
      }
    }
    const figScopes = (variable.variableScopes ?? []).filter((scope) => scope !== 'ALL_SCOPES');
    const scopes = [...new Set(figScopes.flatMap((scope) => SCOPES[scope] ?? []))].filter((scope) => (SCOPE_KIND[scope] ?? 'number') === kind);
    if (figScopes.length && !scopes.length) report('approximated', 'variables.scope', `Variable "${cleanName(variable.name, 'Variable')}" scopes (${figScopes.join(', ').toLowerCase()}) have no VibeForge equivalent; it can bind to any ${kind} property.`);
    variableMap[id] = { name: cleanName(variable.name, 'Variable').slice(0, 512), collectionId, kind, values, ...(scopes.length ? { scopes } : {}) };
  }
  // Aliases of variables that were dropped, or of another type, fall back to the alias's own first literal.
  for (const variable of Object.values(variableMap)) {
    for (const [mode, value] of Object.entries(variable.values)) {
      if (value && typeof value === 'object' && (!variableMap[value.alias] || variableMap[value.alias].kind !== variable.kind)) {
        const target = variableMap[value.alias];
        const resolved = target && Object.values(target.values).find((item) => typeof item !== 'object');
        variable.values[mode] = resolved ?? (variable.kind === 'color' ? '#000000' : variable.kind === 'number' ? 0 : variable.kind === 'boolean' ? false : '');
      }
    }
  }
  const FIELDS = {
    CORNER_RADIUS: 'cornerRadius', PARAGRAPH_SPACING: 'paragraphSpacing', STROKE_WEIGHT: 'strokeWidth', STACK_SPACING: 'gap',
    STACK_PADDING_LEFT: 'paddingLeft', STACK_PADDING_TOP: 'paddingTop', STACK_PADDING_RIGHT: 'paddingRight', STACK_PADDING_BOTTOM: 'paddingBottom',
    VISIBLE: 'visible', TEXT_DATA: 'text', WIDTH: 'width', HEIGHT: 'height', FONT_FAMILY: 'fontFamily', OPACITY: 'opacity', FONT_SIZE: 'fontSize',
    LETTER_SPACING: 'letterSpacing', LINE_HEIGHT: 'lineHeight',
  };
  const PROPERTY_KIND = { fill: 'color', stroke: 'color', text: 'string', fontFamily: 'string', visible: 'boolean' };
  const BINDS_ON = {
    fill: (node) => !['line', 'group'].includes(node.kind), stroke: (node) => node.kind !== 'group', strokeWidth: (node) => node.kind !== 'group',
    width: (node) => !['group', 'vector', 'boolean'].includes(node.kind), height: (node) => !['group', 'line', 'vector', 'boolean'].includes(node.kind),
    opacity: () => true, visible: () => true, cornerRadius: (node) => ['frame', 'component', 'instance', 'rectangle', 'section', 'componentSet'].includes(node.kind),
    gap: (node) => Boolean(node.layout), paddingTop: (node) => Boolean(node.layout), paddingRight: (node) => Boolean(node.layout),
    paddingBottom: (node) => Boolean(node.layout), paddingLeft: (node) => Boolean(node.layout),
  };
  const bindable = (node, property) => (BINDS_ON[property] ? BINDS_ON[property](node) : node.kind === 'text');
  const sourceOf = (id) => { const match = /^f(-?\d+)-(-?\d+)$/.exec(id); return match ? figById.get(`${match[1]}:${match[2]}`) : undefined; };
  const modesOf = (fig) => {
    const modes = {};
    for (const entry of fig?.variableModeBySetMap?.entries ?? []) {
      const collectionId = entry.variableSetID?.guid && vfId(entry.variableSetID.guid);
      const mode = entry.variableModeID && vfId(entry.variableModeID);
      if (collectionId && collections[collectionId]?.modes.some((item) => item.id === mode)) modes[collectionId] = mode;
    }
    return modes;
  };
  let boundLayers = 0;
  for (const [id, record] of nodes) {
    const fig = sourceOf(id);
    if (!fig || record.node.mainId) continue;
    const node = record.node;
    const bindings = {};
    const bind = (property, data) => {
      const variable = data?.value?.alias?.guid && variableIds.get(gid(data.value.alias.guid));
      if (!variable || !variableMap[variable]) return;
      if (variableMap[variable].kind !== (PROPERTY_KIND[property] ?? 'number') || !bindable(node, property)) return;
      const scopes = variableMap[variable].scopes;
      if (scopes && !scopes.includes(property)) return;
      bindings[property] = variable;
    };
    for (const entry of fig.variableConsumptionMap?.entries ?? []) {
      const property = FIELDS[entry.variableField];
      if (property) bind(property, entry.variableData);
      else if (entry.variableField && entry.variableField !== 'MISSING') report('unsupported', 'variables.binding', `A variable bound to ${String(entry.variableField).toLowerCase().replace(/_/g, ' ')} is not supported yet; the resolved value is used.`, { id, sourceId: gid(fig.guid), name: node.name });
    }
    const firstPaint = (paints) => (paints ?? []).find((paint) => paint && paint.visible !== false);
    if (node.kind !== 'text' || !node.textRanges?.length) bind('fill', firstPaint(fig.fillPaints)?.colorVar);
    bind('stroke', firstPaint(fig.strokePaints)?.colorVar);
    if (Object.keys(bindings).length) { node.bindings = bindings; boundLayers++; }
    const modes = modesOf(fig);
    if (Object.keys(modes).length) node.variableModes = modes;
  }
  for (const page of pages) {
    const modes = modesOf(sourceOf(page.id));
    if (Object.keys(modes).length) page.variableModes = modes;
  }
  const variableCount = Object.keys(variableMap).length;
  if (variableCount) report('info', 'variables', `${variableCount} variable(s) in ${Object.keys(collections).length} collection(s) were imported with their modes; ${boundLayers} layer(s) are bound to them.`);

  // ---- prototype interactions

  const TRIGGERS = { ON_CLICK: 'click', ON_HOVER: 'hover', MOUSE_ENTER: 'hover', ON_PRESS: 'press', MOUSE_DOWN: 'press', DRAG: 'drag', AFTER_TIMEOUT: 'afterDelay', ON_KEY_DOWN: 'key' };
  const EASINGS = { LINEAR: 'linear', IN_CUBIC: 'easeIn', EASE_IN: 'easeIn', OUT_CUBIC: 'easeOut', INOUT_CUBIC: 'easeInOut', IN_BACK_CUBIC: 'easeInBack', OUT_BACK_CUBIC: 'easeOutBack', INOUT_BACK_CUBIC: 'easeInOutBack' };
  const KEYS = { 13: 'Enter', 27: 'Escape', 32: ' ', 9: 'Tab', 8: 'Backspace', 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown' };
  const frameIds = new Set([...nodes].filter(([, record]) => ['frame', 'component', 'instance', 'section', 'componentSet', 'group'].includes(record.node.kind)).map(([id]) => id));
  const transitionOf = (action, record) => {
    const type = String(action.transitionType ?? 'INSTANT_TRANSITION');
    const duration = Math.min(10_000, Math.max(0, Math.round(finite(action.transitionDuration, 0.3) * 1000)));
    const easing = EASINGS[action.easingType ?? 'OUT_CUBIC'] ?? 'easeOut';
    if (action.easingType && !EASINGS[action.easingType]) report('approximated', 'prototype.easing', `Easing ${String(action.easingType).toLowerCase().replace(/_/g, ' ')} plays as ease out.`, record);
    if (type === 'INSTANT_TRANSITION') return undefined;
    if (type === 'DISSOLVE' || type === 'FADE') return { kind: 'dissolve', duration, easing };
    if (type === 'SMART_ANIMATE' || type === 'MAGIC_MOVE' || action.transitionShouldSmartAnimate) return { kind: 'smartAnimate', duration, easing };
    const match = /^(SLIDE_FROM|SLIDE_OUT_TO|PUSH_FROM|MOVE_FROM|MOVE_OUT_TO)_(LEFT|RIGHT|TOP|BOTTOM)$/.exec(type);
    if (!match) { report('approximated', 'prototype.transition', `Transition ${type.toLowerCase().replace(/_/g, ' ')} plays as dissolve.`, record); return { kind: 'dissolve', duration, easing }; }
    const from = { LEFT: 'right', RIGHT: 'left', TOP: 'down', BOTTOM: 'up' }[match[2]];
    const to = { LEFT: 'left', RIGHT: 'right', TOP: 'up', BOTTOM: 'down' }[match[2]];
    const kind = { SLIDE_FROM: 'slideIn', SLIDE_OUT_TO: 'slideOut', PUSH_FROM: 'push', MOVE_FROM: 'moveIn', MOVE_OUT_TO: 'moveOut' }[match[1]];
    return { kind, duration, easing, direction: match[1].includes('OUT') ? to : from };
  };
  const actionOf = (action, record) => {
    const destination = action.transitionNodeID && vfId(action.transitionNodeID);
    const transition = transitionOf(action, record);
    switch (action.connectionType) {
      case 'BACK': return { type: 'back' };
      case 'CLOSE': return { type: 'closeOverlay' };
      case 'URL': {
        const url = String(action.connectionURL ?? '');
        if (/^(https?:\/\/|mailto:)\S+$/i.test(url) && url.length <= 2048) return { type: 'openUrl', url };
        report('unsupported', 'prototype.url', 'A prototype link that is not an http, https or mailto URL was not imported.', record);
        return undefined;
      }
      case 'INTERNAL_NODE': {
        if (!destination || !nodes.has(destination)) { report('unsupported', 'prototype.destination', 'A prototype connection leads to a layer that was not imported.', record); return undefined; }
        const navigation = action.navigationType ?? 'NAVIGATE';
        if (navigation === 'SCROLL_TO') return { type: 'scrollTo', destination };
        if (navigation === 'SWAP_STATE') {
          const target = nodes.get(destination);
          const parent = target?.meta?.parentId && nodes.get(target.meta.parentId);
          if (target?.node.kind === 'component' && parent?.node.kind === 'componentSet') return { type: 'changeTo', destination, ...(transition ? { transition } : {}) };
          report('unsupported', 'prototype.destination', 'A change-to connection leads to a layer that is not a variant.', record);
          return undefined;
        }
        if (!frameIds.has(destination)) { report('unsupported', 'prototype.destination', 'A prototype connection leads to a layer that is not a frame.', record); return undefined; }
        if (navigation === 'OVERLAY') return { type: 'openOverlay', destination, ...(transition ? { transition } : {}) };
        if (navigation !== 'NAVIGATE') report('approximated', 'prototype.navigation', `${String(navigation).toLowerCase().replace(/_/g, ' ')} connections navigate to the destination.`, record);
        return { type: 'navigate', destination, ...(transition ? { transition } : {}) };
      }
      case 'SET_VARIABLE': {
        const variableId = action.targetVariable?.id?.guid ? variableIds.get(gid(action.targetVariable.id.guid)) : action.targetVariableID && variableIds.get(gid(action.targetVariableID));
        const variable = variableId && variableMap[variableId];
        const value = variable && literal((action.targetVariableData ?? action.targetVariableValue)?.value ?? action.targetVariableValue, variable.kind);
        if (variable && value !== undefined) return { type: 'setVariable', variableId, value };
        report('unsupported', 'prototype.setVariable', 'A set-variable action uses a variable or expression that is not supported yet; kept raw.', record);
        return undefined;
      }
      case 'NONE': case undefined: return undefined;
      default:
        report('unsupported', 'prototype.action', `Prototype action ${String(action.connectionType).toLowerCase().replace(/_/g, ' ')} is not supported yet; kept raw.`, record);
        return undefined;
    }
  };
  let reactionCount = 0;
  for (const [id, record] of nodes) {
    const fig = sourceOf(id);
    if (!fig || record.node.mainId) continue;
    const where = { id, sourceId: gid(fig.guid), name: record.node.name };
    const interactions = (fig.prototypeInteractions ?? []).filter((interaction) => interaction && !interaction.isDeleted);
    if (!interactions.length && fig.transitionNodeID) interactions.push({ event: { interactionType: fig.interactionType ?? 'ON_CLICK', transitionTimeout: fig.transitionTimeout }, actions: [{ connectionType: 'INTERNAL_NODE', navigationType: 'NAVIGATE', transitionNodeID: fig.transitionNodeID, transitionType: fig.transitionType, transitionDuration: fig.transitionDuration, easingType: fig.easingType }] });
    const reactions = [];
    for (const interaction of interactions.slice(0, 32)) {
      const type = TRIGGERS[interaction.event?.interactionType ?? 'ON_CLICK'];
      if (!type) { report('unsupported', 'prototype.trigger', `Prototype trigger ${String(interaction.event?.interactionType).toLowerCase().replace(/_/g, ' ')} is not supported yet; kept raw.`, where); continue; }
      let trigger = { type };
      if (type === 'afterDelay') trigger = { type, delay: Math.min(600_000, Math.max(0, Math.round(finite(interaction.event.transitionTimeout, 0.8) * 1000))) };
      if (type === 'key') {
        const code = interaction.event?.keyTrigger?.keyCodes?.[0];
        const key = KEYS[code] ?? (code >= 48 && code <= 90 ? String.fromCharCode(code).toLowerCase() : undefined);
        if (!key) { report('unsupported', 'prototype.key', 'A key trigger with this key is not supported yet; kept raw.', where); continue; }
        trigger = { type, key };
      }
      const actions = (Array.isArray(interaction.actions) ? interaction.actions : [interaction.actions]).filter(Boolean).slice(0, 16).map((action) => actionOf(action, where)).filter(Boolean);
      if (actions.length) reactions.push({ trigger, actions });
    }
    if (reactions.length) { record.node.reactions = reactions; reactionCount += reactions.length; }
  }
  for (const page of pages) {
    const flows = [];
    for (const fig of changes) {
      if (!fig.prototypeStartingPoint || flows.length >= 64) continue;
      const id = vfId(fig.guid);
      if (!nodes.has(id) || !frameIds.has(id)) continue;
      if (!page.children.includes(id)) continue;
      flows.push({ id: `flow-${id}`.slice(0, 128), name: String(fig.prototypeStartingPoint.name || 'Flow').slice(0, 64), startId: id });
    }
    if (flows.length) page.flows = flows;
  }
  if (reactionCount) report('info', 'prototype', `${reactionCount} prototype interaction(s) were imported.`);

  // ---- assemble

  const documentNodes = {};
  for (const [id, record] of nodes) {
    const node = record.node;
    const out = {};
    for (const [key, value] of Object.entries(node)) {
      if (value === undefined || key === 'children' && !value.length) continue;
      out[key] = value;
    }
    if (node.children.length) out.children = node.children;
    documentNodes[id] = out;
    if (node.kind === 'component') counts.components++;
    if (node.kind === 'text') counts.textLayers++;
    if (node.kind === 'vector') counts.vectors++;
  }
  counts.pages = pages.length;
  counts.layers = nodes.size;
  counts.images = images.size;
  counts.styles = Object.keys(styles).length;
  // Variables and other document records, kept raw (bounded) in the document's import record.
  const records = [];
  let recordBytes = 0;
  for (const node of changes) {
    if (!NOT_LAYERS.has(node.type)) continue;
    const entry = { id: gid(node.guid), type: node.type, name: cleanName(node.name, node.type), parent: gid(node.parentIndex?.guid) || null };
    for (const field of ['variableSetID', 'variableResolvedType', 'variableDataValues', 'variableScopes', 'variableSetModes']) if (node[field] !== undefined) entry[field] = jsonSafe(node[field]);
    const size = JSON.stringify(entry).length;
    if (recordBytes + size > 200_000) { report('info', 'variables.budget', 'Some variable values did not fit the import record; their names are listed in the report only.'); break; }
    recordBytes += size;
    records.push(entry);
  }
  const skippedTypes = {};
  for (const node of changes) if (!['DOCUMENT', 'CANVAS'].includes(node.type) && !NOT_LAYERS.has(node.type) && !isStyle(node) && !nodes.has(vfId(node.guid))) skippedTypes[node.type] = (skippedTypes[node.type] ?? 0) + 1;
  for (const [type, count] of Object.entries(skippedTypes)) report('unsupported', 'node.notReached', `${count} ${type} node(s) are not attached to any page and were not imported.`);
  if (rawDropped) report('info', 'raw.budget', `${rawDropped} layer(s) had more unsupported data than fits the design file; only the property names were kept.`);
  if (opened.rejected?.length) report('unsupported', 'archive.unsafeEntries', `${opened.rejected.length} archive entr${opened.rejected.length === 1 ? 'y has' : 'ies have'} unsafe names and were not read.`);

  const fontList = [...fonts.values()].map((font) => ({ family: font.family, styles: [...font.styles].sort(), layers: font.layers })).sort((a, b) => a.family.localeCompare(b.family));
  const summary = {
    importer: IMPORTER,
    source: {
      fileName: source.fileName ?? null, path: source.path ?? null, sha256: source.sha256 ?? null, byteLength: source.byteLength ?? null,
      container: opened.container, formatVersion: opened.version, figmaFileName: typeof opened.meta?.file_name === 'string' ? opened.meta.file_name.slice(0, 200) : null,
    },
    importedAt: source.importedAt ?? new Date().toISOString(),
    counts,
    issueTotals,
    fonts: fontList,
    missingImages: missingImages.size,
  };
  const name = documentName(opened.meta?.file_name && opened.meta.file_name !== 'Untitled' ? opened.meta.file_name : source.fileName);
  const document = {
    version: 1, revision: 0, name, pages, nodes: documentNodes,
    ...(variableCount ? { variables: { collections, variables: variableMap } } : {}),
    ...(Object.keys(styles).length ? { styles } : {}),
    ...(images.size ? { assets: Object.fromEntries([...images.values()].map((image) => [image.sha256, { sha256: image.sha256, mediaType: image.mediaType, byteLength: image.bytes.length }])) } : {}),
    extensions: { 'vibeforge.figImport': { ...summary, issues: issues.slice(0, MAX_DOC_ISSUES), issuesTruncated: issues.length > MAX_DOC_ISSUES, ...(records.length ? { records } : {}) } },
  };
  return { document, images: [...images.values()], report: { ...summary, name, issues, issuesTruncated: Object.values(issueTotals).reduce((sum, value) => sum + value, 0) > issues.length } };
}

function sniff(bytes) {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length > 6 && ['GIF87a', 'GIF89a'].includes(Buffer.from(bytes.subarray(0, 6)).toString('latin1'))) return 'image/gif';
  if (bytes.length > 12 && Buffer.from(bytes.subarray(0, 4)).toString('latin1') === 'RIFF' && Buffer.from(bytes.subarray(8, 12)).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

module.exports = { mapFigma, placement, parseVectorNetwork, networkSubpaths, commandSubpaths, colorHex, documentName, IMPORTER, PROPERTIES };
