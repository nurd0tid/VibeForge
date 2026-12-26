'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { apply, handlePoint, handles, identity, invert, resize, rotate, type Handle, type Matrix } from '@/lib/design-geometry';
import { snapMove, type Guide } from '@/lib/design-snap';
import { moveOnPixels, onPixel } from '@/lib/design-pixels';
import { measure } from '@/lib/design-handoff';
import { boundsOf, clickTarget, enterGroup, marqueeSelection, selectionRoots, toggleInSelection, unionBounds } from '@/lib/design-selection';
import type { DesignNode, DesignPatch, DesignTool, Geometry, PathPoint, RulerGuide } from './client';
import { Rulers } from './Rulers';
import { gridBands, gridLines } from '@/lib/design-grids';
import { clipChain, paintLayers, paintReach } from './layers';
import { Button } from '@/components/ui/button';
import { useCanvasSurface } from './canvas-surface';
import { SceneCache, fontEpoch, movingRun, type Reach as Box } from './scene-cache';
import { canStandIn, reuse, type Area } from '@/lib/design-scene-view';
import { fillRuleOf, fontFor, traceBranches, traceCompound, tracePath, type ImageSource } from './paint';
import { shapePoints } from '@/lib/design-shapes';
import { nearestStart } from '@/lib/design-text-path';
import { fitText, textOverflow } from '@/features/design/text-fit';
import { codePointOffset, followEdit, selectionStyle, styleRange, type RangeStyle } from '@/lib/design-text-ranges';
import { fitPath, moveAnchor, moveHandle, nearestOnPath, smoothStroke } from '@/lib/design-path';
import { traceBox } from '@/lib/design-corners';
import { anchorsOf, branchPaths, connect, insertOnNetwork, nearestOnNetwork, networkOf, removeFromNetwork, toggleOnNetwork, withAnchors, type Network } from '@/lib/design-network';

export { fontFor, tracePath } from './paint';

type Point = { x: number; y: number };
type View = Point & { scale: number };
type Drag = {
  /** Snap to pixel grid is on. */
  pixels?: boolean;
  start: Point;
  last: Point;
  tool: DesignTool;
  view: View;
  mode: 'pan' | 'draw' | 'move' | 'resize' | 'rotate' | 'marquee' | 'pen' | 'pencil' | 'anchor' | 'handle' | 'none';
  /** Path editing: the anchor being dragged, or whose handle is. */
  anchor?: number;
  which?: 'in' | 'out';
  /** Alt held: a handle moves without its opposite handle. */
  alt?: boolean;
  /** Selection when a Shift-marquee started, so the marquee adds to it. */
  base?: string[];
  node?: DesignNode;
  handle?: Handle;
  shift?: boolean;
  /** The points of a pencil stroke so far, on the canvas. */
  trail?: Point[];
};

export type DrawTool = 'frame' | 'section' | 'slice' | 'image' | 'rectangle' | 'line' | 'arrow' | 'ellipse' | 'polygon' | 'star' | 'text';
/** A drawn box; a line or arrow also carries its clockwise angle and has zero height. */
/** `placed`: put down with a click at its default size, not dragged out. */
export type DrawBounds = Geometry & { rotation?: number; placed?: boolean };
const placement: Record<DrawTool, Geometry> = {
  frame: { x: 0, y: 0, width: 360, height: 240 },
  section: { x: 0, y: 0, width: 640, height: 480 },
  slice: { x: 0, y: 0, width: 100, height: 100 },
  image: { x: 0, y: 0, width: 100, height: 100 },
  line: { x: 0, y: 0, width: 100, height: 0 },
  arrow: { x: 0, y: 0, width: 100, height: 0 },
  polygon: { x: 0, y: 0, width: 100, height: 100 },
  star: { x: 0, y: 0, width: 100, height: 100 },
  rectangle: { x: 0, y: 0, width: 128, height: 80 },
  ellipse: { x: 0, y: 0, width: 96, height: 96 },
  text: { x: 0, y: 0, width: 160, height: 40 },
};
const handleSize = 7;

function point(event: MouseEvent<HTMLElement> | PointerEvent<HTMLElement>): Point {
  const rect = event.currentTarget.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function toScene(local: Point, view: View): Point {
  return { x: (local.x - view.x) / view.scale, y: (local.y - view.y) / view.scale };
}

function moved(drag: Drag) {
  return Math.hypot(drag.last.x - drag.start.x, drag.last.y - drag.start.y) >= 3;
}

/** Shift, a locked ratio and the Scale tool resize both sides together. */
const keepsRatio = (drag: Drag) => Boolean(drag.tool === 'scale' || drag.shift || drag.node?.lockAspectRatio);

/** Where a resize handle is, in the layer's own box: on a whole pixel of the page, or of a turned layer's box. */
function resizePoint(drag: Drag, node: DesignNode): Point | undefined {
  const at = toScene(drag.last, drag.view);
  // The Scale tool keeps proportions, so its sides follow the factor.
  if (!drag.pixels || drag.tool === 'scale') return invert(node.matrix, at);
  const upright = Math.abs(node.matrix[1]) < 1e-6 && Math.abs(node.matrix[2]) < 1e-6;
  if (upright) return invert(node.matrix, onPixel(at));
  const local = invert(node.matrix, at);
  return local && onPixel(local);
}

const isLine = (tool: DesignTool | DesignNode['kind']) => tool === 'line' || tool === 'arrow';

/**
 * The box a draw gesture makes. Shift draws a square, or a line in 45° steps, as in the reference editor.
 * A line is stored as a horizontal segment of its length, rotated about its center.
 */
function drawing(drag: Drag): DrawBounds {
  const place = (local: Point) => (drag.pixels ? onPixel : (at: Point) => at)(toScene(local, drag.view));
  const start = place(drag.start);
  let end = place(drag.last);
  const fallback = placement[drag.tool as DrawTool];
  if (!moved(drag)) return { ...fallback, ...start, placed: true };
  if (isLine(drag.tool)) {
    let angle = Math.atan2(end.y - start.y, end.x - start.x);
    const length = Math.max(1, Math.hypot(end.x - start.x, end.y - start.y));
    if (drag.shift) angle = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
    end = { x: start.x + Math.cos(angle) * length, y: start.y + Math.sin(angle) * length };
    const rotation = Math.round(angle * 180 / Math.PI * 100) / 100;
    return { x: (start.x + end.x) / 2 - length / 2, y: (start.y + end.y) / 2, width: length, height: 0, ...(rotation ? { rotation } : {}) };
  }
  let width = Math.max(1, Math.abs(end.x - start.x));
  let height = Math.max(1, Math.abs(end.y - start.y));
  if (drag.shift) width = height = Math.max(width, height);
  return {
    x: end.x < start.x ? start.x - width : start.x, y: end.y < start.y ? start.y - height : start.y, width, height,
  };
}


const lineHandles: Handle[] = [{ hx: -1, hy: 0 }, { hx: 1, hy: 0 }];
const columnHandles: Handle[] = [{ hx: 0, hy: -1 }, { hx: 0, hy: 1 }];
// A zero-height line or vector resizes along its length only; a zero-width vector along its height.
const handlesFor = (node: DesignNode) => (node.kind === 'line' || node.height === 0 ? lineHandles : node.width === 0 ? columnHandles : handles);
let probeContext: CanvasRenderingContext2D | null | undefined;
/** A detached 2D context for path hit tests. */
const hitContext = () => (probeContext === undefined ? (probeContext = document.createElement('canvas').getContext('2d', { willReadFrequently: true })) : probeContext);

function hit(node: DesignNode, position: Point): boolean {
  // Groups are reached through their children, never through the gaps between them; boolean operands through the
  // boolean layer, and masks through the layers panel.
  if (!node.interactive || node.kind === 'group' || node.operand || node.isMask) return false;
  const local = invert(node.matrix, position);
  if (!local) return false;
  if (node.kind === 'line') {
    const reach = Math.max(node.strokeWidth / 2, 3);
    return local.x >= -reach && local.x <= node.width + reach && Math.abs(local.y) <= reach;
  }
  if (node.kind === 'vector' || node.kind === 'boolean') {
    const path = new Path2D();
    traceCompound(path, node);
    const branches = new Path2D();
    traceBranches(branches, node);
    const probe = hitContext();
    if (!probe) return false;
    probe.lineWidth = Math.max(node.strokeWidth, 6);
    const filled = node.kind === 'boolean' || ((node.closed || Boolean(node.contours?.length)) && Boolean(node.fill || node.gradient || node.assetId));
    return (filled && probe.isPointInPath(path, local.x, local.y, fillRuleOf(node))) || probe.isPointInStroke(path, local.x, local.y) || (Boolean(node.branches?.length) && probe.isPointInStroke(branches, local.x, local.y));
  }
  const x = local.x / node.width;
  const y = local.y / node.height;
  // A slice is picked by its edge, so the layers it covers stay reachable.
  if (node.kind === 'slice') {
    const edge = Math.min(local.x, local.y, node.width - local.x, node.height - local.y);
    return edge >= -3 && edge <= 3;
  }
  if (x < 0 || x > 1 || y < 0 || y > 1) return false;
  return node.kind !== 'ellipse' || (x - 0.5) ** 2 + (y - 0.5) ** 2 <= 0.25;
}

/** Whether a point lies inside a mask layer's shape. */
function insideMask(mask: DesignNode, position: Point): boolean {
  const local = invert(mask.matrix, position);
  const probe = hitContext();
  if (!local || !probe) return false;
  probe.save();
  probe.setTransform(1, 0, 0, 1, 0, 0);
  clipProbe(probe, mask);
  const inside = probe.isPointInPath(local.x, local.y, fillRuleOf(mask));
  probe.restore();
  return inside;
}

function clipProbe(probe: CanvasRenderingContext2D, mask: DesignNode) {
  probe.beginPath();
  if (mask.kind === 'text' || mask.kind === 'line' || ['frame', 'rectangle', 'component', 'instance', 'section'].includes(mask.kind)) {
    if (mask.height > 0) traceBox(probe, mask);
    else probe.rect(0, 0, mask.width, 1);
  } else if (mask.kind === 'ellipse') probe.ellipse(mask.width / 2, mask.height / 2, mask.width / 2, mask.height / 2, 0, 0, 2 * Math.PI);
  else if (mask.kind === 'polygon' || mask.kind === 'star') {
    shapePoints(mask.kind, mask.width, mask.height, mask.pointCount ?? (mask.kind === 'star' ? 5 : 3), mask.innerRadius).forEach((corner, index) => {
      if (index) probe.lineTo(corner.x, corner.y); else probe.moveTo(corner.x, corner.y);
    });
    probe.closePath();
  } else traceCompound(probe, mask);
}

function insideBox(node: DesignNode, position: Point): boolean {
  const local = invert(node.matrix, position);
  return Boolean(local && local.x >= 0 && local.y >= 0 && local.x <= node.width && local.y <= node.height);
}

function parentMatrix(nodes: DesignNode[], node: DesignNode): Matrix {
  return nodes.find((candidate) => candidate.id === node.parentId)?.matrix ?? identity;
}

/** Which transform handle, if any, lies under a scene point for the selected layer. */
function handleAt(node: DesignNode, position: Point, scale: number): { handle?: Handle; rotate?: boolean } {
  const local = invert(node.matrix, position);
  if (!local) return {};
  const tolerance = (handleSize / 2 + 2) / scale;
  for (const handle of handlesFor(node)) {
    const anchor = handlePoint(handle, node.width, node.height);
    if (Math.abs(local.x - anchor.x) <= tolerance && Math.abs(local.y - anchor.y) <= tolerance) return { handle };
  }
  const reach = 18 / scale;
  for (const handle of handlesFor(node).filter((entry) => entry.hx && entry.hy)) {
    const anchor = handlePoint(handle, node.width, node.height);
    const outward = (local.x - anchor.x) * handle.hx >= 0 && (local.y - anchor.y) * handle.hy >= 0;
    if (outward && Math.hypot(local.x - anchor.x, local.y - anchor.y) <= reach) return { rotate: true };
  }
  return {};
}

function cursorFor(handle?: Handle) {
  if (!handle) return undefined;
  if (handle.hx && handle.hy) return handle.hx === handle.hy ? 'nwse-resize' : 'nesw-resize';
  return handle.hx ? 'ew-resize' : 'ns-resize';
}

/** Handles shown while editing a path: the selected anchor's and its neighbours'. */
function shownHandles(network: Network, selected?: number): { anchor: number; which: 'in' | 'out'; at: [number, number] }[] {
  const path = anchorsOf(network);
  if (selected === undefined || !path[selected]) return [];
  const main = network.path.length;
  // Neighbours along the path; next to a branch's anchor, along that branch.
  const around = new Set([selected, ...[selected - 1, selected + 1].filter((index) => (index < main) === (selected < main))]);
  if (network.closed && selected < main) { around.add((selected + main - 1) % main); around.add((selected + 1) % main); }
  return [...around].filter((index) => index >= 0 && index < path.length).flatMap((index) => [
    ...(path[index].handleIn ? [{ anchor: index, which: 'in' as const, at: path[index].handleIn! }] : []),
    ...(path[index].handleOut ? [{ anchor: index, which: 'out' as const, at: path[index].handleOut! }] : []),
  ]);
}

/** The anchors a path-editing drag is producing, in the layer's local box. */
function draftPath(drag: Drag): PathPoint[] | undefined {
  const node = drag.node;
  if (!node?.path || drag.anchor === undefined || (drag.mode !== 'anchor' && drag.mode !== 'handle')) return undefined;
  const from = invert(node.matrix, toScene(drag.start, drag.view));
  const to = invert(node.matrix, toScene(drag.last, drag.view));
  if (!from || !to) return undefined;
  const anchors = anchorsOf(networkOf(node));
  const held = anchors[drag.anchor];
  if (drag.mode === 'anchor' && drag.pixels && held) {
    const world = apply(node.matrix, { x: held.x + to.x - from.x, y: held.y + to.y - from.y });
    const settled = invert(node.matrix, onPixel(world));
    if (settled) return moveAnchor(anchors, drag.anchor, settled.x - held.x, settled.y - held.y);
  }
  if (drag.mode === 'anchor') return moveAnchor(anchors, drag.anchor, to.x - from.x, to.y - from.y);
  const point = anchors[drag.anchor];
  const own = drag.which === 'in' ? point.handleIn : point.handleOut;
  const other = drag.which === 'in' ? point.handleOut : point.handleIn;
  // Equal handles stay equal (mirror angle and length); unequal ones keep their own lengths (mirror angle).
  const lengths = Boolean(own && other && Math.abs(Math.hypot(own[0] - point.x, own[1] - point.y) - Math.hypot(other[0] - point.x, other[1] - point.y)) < 0.5);
  return moveHandle(anchors, drag.anchor, drag.which ?? 'out', to, { independent: drag.alt, lengths });
}

const frameLike = (node: DesignNode) => node.kind === 'frame' || node.kind === 'component' || node.kind === 'instance';

/**
 * Render one layer and its descendants offscreen at `scale` for export, with the same painter as the canvas.
 * The image covers the layer's box; editor-only marks (outlines, names, selection) are not drawn.
 */
export function renderLayer(nodes: DesignNode[], rootId: string, scale: number, images: ReadonlyMap<string, ImageSource>): HTMLCanvasElement {
  const root = nodes.find((node) => node.id === rootId);
  if (!root) throw new Error('The layer to export no longer exists.');
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(root.width * scale));
  canvas.height = Math.max(1, Math.round(root.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The export image could not be created.');
  // Map the root's local box to the image: image = scale * inverse(root) * world.
  const toImage = multiplyMatrix([scale, 0, 0, scale, 0, 0], invertMatrix(root.matrix));
  paintLayers(context, nodes, {
    matrixOf: (node) => multiplyMatrix(toImage, node.matrix), scale, images, rootId,
    // Editor outlines are only drawn for layers without a parent.
    shown: (node) => node.id === rootId ? { ...node, parentId: 'export' } : node,
  });
  return canvas;
}

/** The top layer under a world point, honoring clipping frames and masks, as a canvas click finds it. */
export function topLayerAt(nodes: DesignNode[], position: Point): DesignNode | undefined {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return nodes.findLast((node) => node.alpha > 0 && hit(node, position) && clipChain(byId, node).every((frame) => insideBox(frame, position))
    && (node.maskIds ?? []).every((id) => { const mask = byId.get(id); return !mask || insideMask(mask, position); }));
}

function invertMatrix([a, b, c, d, e, f]: Matrix): Matrix {
  const det = a * d - b * c || 1;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

function multiplyMatrix([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix {
  return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
}

const noImages: ReadonlyMap<string, HTMLImageElement> = new Map();
const round2 = (value: number) => Math.round(value * 100) / 100;
const minScale = 0.02;
const maxScale = 256;
const clampScale = (scale: number) => Math.max(minScale, Math.min(maxScale, scale));
const snapKey = 'vibeforge-design-snap-pixels';
const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** Relative luminance of a #RRGGBB color, 0 (black) to 1 (white). */
function luminance(color: string) {
  const [r, g, b] = [1, 3, 5].map((index) => parseInt(color.slice(index, index + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function DesignCanvas({ nodes, selection, tool, busy, background, images = noImages, missingImages, zoomSlot, showGrids = true, wireframe = false, sampling = false, onSample, guides, onGuides, overlay, onComment, onDuplicate, onScale, onView, onSelect, onDraw, onTextPath, onPath, onMove, onTransform, onText, onTextStyle }: {
  /** Eyedropper: the next click on the canvas picks the rendered color there. */
  sampling?: boolean;
  onSample?: (color: string) => void;
  /** Ruler guides of the page; absent hides the rulers. */
  guides?: RulerGuide[];
  onGuides?: (guides: RulerGuide[]) => void;
  /** Draw frames' layout grids over them (editor only). */
  showGrids?: boolean;
  /** Show only object paths and text contours, like the editor's outline/wireframe mode. */
  wireframe?: boolean;
  /** Decoded images by digest, for image fills. */
  images?: ReadonlyMap<string, HTMLImageElement>;
  /** Images whose file is missing or damaged: their layers are marked instead of looking empty. */
  missingImages?: ReadonlySet<string>;
  /** Drawn over the canvas in its coordinates, such as comment pins. */
  overlay?: (view: View, size: { width: number; height: number }, hitTest: (position: Point) => DesignNode | undefined) => ReactNode;
  /** The comment tool clicked here. */
  onComment?: (position: Point, node?: DesignNode) => void;
  /** The Text tool clicked a vector's outline: put text on it, starting `start` (0 to 1) along. */
  onTextPath?: (vector: DesignNode, start: number) => void;
  /** Create a vector from a finished pen path; points are relative to the bounds' origin. */
  onPath: (bounds: Geometry, path: PathPoint[], closed: boolean, pencil?: boolean) => void;
  nodes: DesignNode[];
  /** The page's canvas background; the editor default when unset. */
  background?: string;
  /** Where the zoom menu goes, such as the properties panel header; the canvas corner when absent. */
  zoomSlot?: HTMLElement | null;
  /** Selected layer IDs; the last one is the primary selection. */
  selection: string[];
  tool: DesignTool;
  busy: boolean;
  onSelect: (ids: string[]) => void;
  /** Move the selection by a world-space delta. */
  onMove: (ids: string[], delta: Point) => void;
  onDraw: (shape: DrawTool, bounds: DrawBounds) => void;
  onTransform: (node: DesignNode, patch: DesignPatch) => void;
  /** Scale a layer with its content by a factor and put it at a place relative to its parent. */
  onScale?: (node: DesignNode, factor: number, place: Point) => void;
  /** The point of the canvas in the middle of the view, whenever it changes. */
  onView?: (center: Point) => void;
  /** An Alt-drag: leave the layers and move copies of them. */
  onDuplicate?: (ids: string[], delta: Point) => void;
  onText: (node: DesignNode, text: string) => void;
  /** Style a selection while editing text: the edited text and the layer's new styled ranges. */
  onTextStyle?: (node: DesignNode, text: string, ranges: NonNullable<DesignNode['textRanges']>) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const previewCanvas = useRef<HTMLCanvasElement | null>(null);
  // Pictures of a heavy scene, and the signal to paint it sharply once the view rests.
  const sceneCache = useRef<SceneCache | null>(null);
  const [rested, setRested] = useState(0);
  const surface = useCanvasSurface(canvas);
  const { generation, mode: renderMode, restored } = surface;
  const [view, setView] = useState<View>({ x: 44, y: 44, scale: 1 });
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [drag, setDrag] = useState<Drag>();
  const [hover, setHover] = useState<string>();
  // Holding Alt (Option) shows distances from the selection to the hovered layer or the parent frame.
  const [measuring, setMeasuring] = useState(false);
  const [pixelGrid, setPixelGrid] = useState(true);
  const [snapToPixels, setSnapToPixels] = useState(() => typeof localStorage === 'undefined' || localStorage.getItem(snapKey) !== 'off');
  const toggleSnapToPixels = useCallback(() => setSnapToPixels((on) => {
    localStorage.setItem(snapKey, on ? 'off' : 'on');
    return !on;
  }), []);
  // Pixel preview shows the page as an export at 1x or 2x would hold it; 0 is off.
  const [pixelPreview, setPixelPreview] = useState<0 | 1 | 2>(0);
  // Keyboard box selection: a pointer moved with the arrow keys, and where its selection box started.
  const [boxCursor, setBoxCursor] = useState<{ at: Point; from?: Point; base?: string[] }>();
  useEffect(() => {
    const track = (event: KeyboardEvent) => setMeasuring(event.altKey);
    const reset = () => setMeasuring(false);
    window.addEventListener('keydown', track);
    window.addEventListener('keyup', track);
    window.addEventListener('blur', reset);
    return () => { window.removeEventListener('keydown', track); window.removeEventListener('keyup', track); window.removeEventListener('blur', reset); };
  }, []);
  const [editing, setEditing] = useState<string>();
  const [renaming, setRenaming] = useState<string>();
  const [renameValue, setRenameValue] = useState('');
  const renameInput = useRef<HTMLInputElement>(null);
  const cancelRename = useRef(false);
  const renameNode = nodes.find((node) => node.id === renaming);
  useEffect(() => {
    if (!renaming) return;
    renameInput.current?.focus();
    renameInput.current?.select();
  }, [renaming]);
  // Imported documents should open like a design editor: the first rendered scene is immediately visible.
  // Keep this keyed to the scene identity so ordinary text/position edits do not keep fighting the user's view.
  const fittedScene = useRef('');
  // The text being typed into a layer: the canvas paints it live, with its wrapping and styled ranges.
  const [liveText, setLiveText] = useState<string>();
  const [spacePan, setSpacePan] = useState(false);
  // The pen path being drawn, in scene coordinates, and the pointer for its rubber band.
  const [pen, setPen] = useState<PathPoint[]>();
  const [penHover, setPenHover] = useState<Point>();
  // Path editing of a vector layer, and the selected anchor.
  const [pathEditState, setPathEdit] = useState<{ id: string; anchor?: number; drawing?: boolean }>();
  const selected = selection.length === 1 ? selection[0] : undefined;
  const selectedNode = nodes.find((node) => node.id === selected);
  // Groups resize with their children, so they get no resize or rotate handles.
  const transformable = selectedNode?.interactive && (tool === 'scale' ? !selectedNode.mainId : selectedNode.kind !== 'group');
  const chosen = useMemo(() => new Set(selection), [selection]);
  const byId = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  /** Top-most layer under a point, honoring frames that clip their content. */
  const pick = (position: Point) => nodes.findLast((node) => hit(node, position) && clipChain(byId, node).every((frame) => insideBox(frame, position))
    && (node.maskIds ?? []).every((id) => { const mask = byId.get(id); return !mask || insideMask(mask, position); }));
  const editingNode = nodes.find((node) => node.id === editing);
  // The edited layer as typed so far, with the box it will get.
  const liveNode = useMemo(() => {
    if (!editingNode) return undefined;
    const text = liveText ?? editingNode.text ?? '';
    const typed = { ...editingNode, text, textRanges: editingNode.textRanges && followEdit(editingNode.textRanges, editingNode.text ?? '', text) };
    return { ...typed, ...fitText(typed, { text }) };
  }, [editingNode, liveText]);
  const editor = useRef<HTMLTextAreaElement>(null);
  // The selected characters of the text being edited (code points), for styling a part of the text.
  const [textSelection, setTextSelection] = useState<{ start: number; end: number }>();
  const readSelection = () => {
    const field = editor.current;
    if (!field) return undefined;
    const value = field.value;
    return { start: codePointOffset(value, field.selectionStart), end: codePointOffset(value, field.selectionEnd), text: value };
  };
  const styleSelection = (patch: Partial<RangeStyle> | ((ranges: NonNullable<DesignNode['textRanges']>, length: number, start: number, end: number) => Partial<RangeStyle>)) => {
    const chosen = readSelection();
    if (!editingNode || !onTextStyle || !chosen || chosen.end <= chosen.start) return;
    const length = Array.from(chosen.text).length;
    const ranges = followEdit(editingNode.textRanges ?? [], editingNode.text ?? '', chosen.text);
    const next = styleRange(ranges, length, chosen.start, chosen.end, typeof patch === 'function' ? patch(ranges, length, chosen.start, chosen.end) : patch);
    onTextStyle(editingNode, chosen.text, next);
  };
  const toggleBold = () => styleSelection((ranges, length, start, end) => {
    const weight = selectionStyle(ranges, length, start, end, 'fontWeight') ?? editingNode?.fontWeight ?? 400;
    return { fontWeight: weight >= 600 ? ((editingNode?.fontWeight ?? 400) >= 600 ? 400 : undefined) : 700 };
  });
  const toggleItalic = () => styleSelection((ranges, length, start, end) => ({ italic: !selectionStyle(ranges, length, start, end, 'italic') }));
  const toggleDecoration = (decoration: 'underline' | 'strikethrough') => styleSelection((ranges, length, start, end) => ({
    decoration: selectionStyle(ranges, length, start, end, 'decoration') === decoration ? undefined : decoration,
  }));
  const activeTool: DesignTool = spacePan ? 'pan' : tool;
  // Path editing lasts while the vector is the only selection and the move, pen or hand tool is active.
  const pathEdit = pathEditState && selection.length === 1 && selection[0] === pathEditState.id && ['select', 'pen', 'pan'].includes(activeTool) ? pathEditState : undefined;
  const pathNode = pathEdit ? nodes.find((node) => node.id === pathEdit.id && node.kind === 'vector' && node.interactive) : undefined;
  /**
   * The canvas offset of a move drag, snapped so the moving layers' edges and centers line up with their siblings'
   * and their frame's (smart guides), with the guides to draw.
   */
  const moveOffset = useCallback((active: Drag): Point & { guides: Guide[] } => {
    const raw = { x: (active.last.x - active.start.x) / active.view.scale, y: (active.last.y - active.start.y) / active.view.scale };
    if (!active.node) return { ...raw, guides: [] };
    const roots = selectionRoots(nodes, chosen.has(active.node.id) ? selection : [active.node.id]).filter((node) => !node.locked);
    const area = unionBounds(roots.map((node) => boundsOf(node)));
    if (!area) return { ...raw, guides: [] };
    const settle = (offset: Point & { guides: Guide[] }) => active.pixels ? moveOnPixels({ x: area.minX, y: area.minY }, offset) : offset;
    const moving = new Set(roots.map((node) => node.id));
    const parentId = roots[0].parentId ?? null;
    const parent = parentId ? byId.get(parentId) : undefined;
    const targets = nodes.filter((node) => (node.parentId ?? null) === parentId && !moving.has(node.id) && node.alpha > 0).map((node) => boundsOf(node));
    if (parent && parent.alpha > 0) targets.push(boundsOf(parent));
    const far = 1e7;
    for (const guide of guides ?? []) targets.push(guide.axis === 'x' ? { minX: guide.position, maxX: guide.position, minY: far, maxY: far } : { minX: far, maxX: far, minY: guide.position, maxY: guide.position });
    const shifted = { minX: area.minX + raw.x, maxX: area.maxX + raw.x, minY: area.minY + raw.y, maxY: area.maxY + raw.y };
    const snap = snapMove(shifted, targets, 5 / active.view.scale);
    return settle({ x: raw.x + snap.dx, y: raw.y + snap.dy, guides: snap.guides });
  }, [nodes, chosen, selection, byId, guides]);
  /** Commit an edited path: the box is fitted to the anchors and moved so the path stays in place. */
  const commitPath = useCallback((node: DesignNode, network: Network) => {
    const fit = fitPath(anchorsOf(network), node);
    const fitted = withAnchors(network, fit.path);
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    if (fit.width === 0 && fit.height === 0) return;
    onTransform(node, {
      path: fitted.path, ...(network.closed !== node.closed ? { closed: network.closed } : {}), ...(network.branches.length || node.branches?.length ? { branches: fitted.branches } : {}), width: fit.width, height: fit.height,
      x: round2(node.x - (parent?.x ?? 0) + fit.dx), y: round2(node.y - (parent?.y ?? 0) + fit.dy),
    });
  }, [byId, onTransform]);
  useEffect(() => {
    // Enter on a selected vector edits its path; Enter or Escape leaves path editing. Delete removes the selected
    // anchor, and the arrow keys nudge it (Shift for 10), before the editor's own shortcuts see the key.
    const keydown = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
      if (boxCursor) return;
      if (!pathEdit) {
        // Only with the move tool: with the pen, Enter finishes the path being drawn.
        if (event.key === 'Enter' && plain && !event.shiftKey && activeTool === 'select' && selectedNode?.kind === 'vector' && selectedNode.interactive && !busy) {
          event.preventDefault();
          event.stopImmediatePropagation();
          setPathEdit({ id: selectedNode.id });
        }
        return;
      }
      if (!pathNode) return;
      if ((event.key === 'Enter' || event.key === 'Escape') && plain) {
        event.preventDefault();
        event.stopImmediatePropagation();
        // The first Enter or Escape ends the branch being drawn, the next one path editing.
        setPathEdit(pathEdit.drawing ? { id: pathNode.id, anchor: pathEdit.anchor } : undefined);
        return;
      }
      const anchor = pathEdit.anchor;
      if (anchor === undefined || busy) return;
      if ((event.key === 'Backspace' || event.key === 'Delete') && plain) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const next = removeFromNetwork(networkOf(pathNode), anchor);
        if (!next) return;
        setPathEdit({ id: pathNode.id });
        commitPath(pathNode, next);
        return;
      }
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      const step = arrows[event.key];
      if (step && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        event.stopImmediatePropagation();
        // Arrow keys move the anchor on the canvas; convert the step into the layer's local axes.
        const amount = event.shiftKey ? 10 : 1;
        const origin = invert(pathNode.matrix, apply(pathNode.matrix, { x: 0, y: 0 }));
        const moved = invert(pathNode.matrix, { x: pathNode.matrix[4] + step[0] * amount, y: pathNode.matrix[5] + step[1] * amount });
        if (!origin || !moved) return;
        const network = networkOf(pathNode);
        commitPath(pathNode, withAnchors(network, moveAnchor(anchorsOf(network), anchor, moved.x - origin.x, moved.y - origin.y)));
      }
    };
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
  }, [pathEdit, pathNode, selectedNode, busy, commitPath, activeTool, boxCursor]);

  /** Commit the pen path as a vector layer: two distinct anchors at least, otherwise discard it. */
  const penRef = useRef<PathPoint[]>(undefined);
  useEffect(() => { penRef.current = pen; }, [pen]);
  const finishPen = useCallback((closed = false, dropLast = false) => {
    const path = dropLast && penRef.current && penRef.current.length > 2 ? penRef.current.slice(0, -1) : penRef.current;
    penRef.current = undefined;
    setPen(undefined);
    {
      if (path && path.length >= 2) {
        const xs = path.map((anchor) => anchor.x);
        const ys = path.map((anchor) => anchor.y);
        const [minX, minY] = [Math.min(...xs), Math.min(...ys)];
        const bounds = { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY };
        if (bounds.width > 0 || bounds.height > 0) {
          const shift = ([x, y]: [number, number]): [number, number] => [round2(x - minX), round2(y - minY)];
          onPath(bounds, path.map((anchor) => ({
            x: round2(anchor.x - minX), y: round2(anchor.y - minY),
            ...(anchor.handleIn ? { handleIn: shift(anchor.handleIn) } : {}),
            ...(anchor.handleOut ? { handleOut: shift(anchor.handleOut) } : {}),
          })), closed && path.length > 2);
        }
      }
    }
    setPenHover(undefined);
  }, [onPath]);
  useEffect(() => {
    if (!pen) return;
    // Enter or Escape finishes the path before the editor's own shortcuts see the key.
    // Backspace or Delete removes the last anchor while drawing, and Cmd/Ctrl+Z does the same, as in the reference editor.
    const keydown = (event: KeyboardEvent) => {
      const undoKey = (event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'z';
      if (event.key === 'Backspace' || event.key === 'Delete' || undoKey) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const remaining = (penRef.current ?? []).slice(0, -1);
        penRef.current = remaining.length ? remaining : undefined;
        setPen(remaining.length ? remaining : undefined);
        if (!remaining.length) setPenHover(undefined);
        return;
      }
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      finishPen();
    };
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
  }, [pen, finishPen]);
  // Choosing another tool commits the path in progress.
  useEffect(() => {
    if (activeTool === 'pen' || !pen) return;
    const timer = setTimeout(() => finishPen());
    return () => clearTimeout(timer);
  }, [activeTool, pen, finishPen]);

  /** Zoom about the center of the canvas. */
  const zoomTo = useCallback((next: (scale: number) => number) => {
    setView((current) => {
      const scale = clampScale(next(current.scale));
      const anchor = { x: size.width / 2, y: size.height / 2 };
      const scene = { x: (anchor.x - current.x) / current.scale, y: (anchor.y - current.y) / current.scale };
      return { x: anchor.x - scene.x * scale, y: anchor.y - scene.y * scale, scale };
    });
  }, [size]);
  /** Fit the selection, or every visible layer (always with `all`), in view. */
  const zoomToFit = useCallback((all = false) => {
    const shown = (selection.length && !all ? nodes.filter((node) => chosen.has(node.id)) : nodes).filter((node) => node.alpha > 0);
    if (!shown.length || !size.width) return;
    const corners = shown.flatMap((node) => [[0, 0], [node.width, 0], [0, node.height], [node.width, node.height]].map(([x, y]) => apply(node.matrix, { x, y })));
    const [minX, minY] = [Math.min(...corners.map((c) => c.x)), Math.min(...corners.map((c) => c.y))];
    const [maxX, maxY] = [Math.max(...corners.map((c) => c.x)), Math.max(...corners.map((c) => c.y))];
    const scale = clampScale(Math.min(8, (size.width - 80) / Math.max(1, maxX - minX), (size.height - 80) / Math.max(1, maxY - minY)));
    setView({ scale, x: size.width / 2 - ((minX + maxX) / 2) * scale, y: size.height / 2 - ((minY + maxY) / 2) * scale });
  }, [chosen, nodes, selection.length, size]);
  useEffect(() => {
    if (!nodes.length || !size.width || !size.height) {
      if (!nodes.length) fittedScene.current = '';
      return;
    }
    const signature = `${nodes.length}:${nodes[0]?.id ?? ''}:${nodes.at(-1)?.id ?? ''}`;
    if (fittedScene.current === signature) return;
    fittedScene.current = signature;
    const frame = window.requestAnimationFrame(() => zoomToFit(true));
    return () => window.cancelAnimationFrame(frame);
  }, [nodes, size.height, size.width, zoomToFit]);
  const mac = useMemo(() => isMac(), []);
  useEffect(() => {
    // Reference zoom shortcuts: Cmd/Ctrl + and -, Shift+0 for 100% and Shift+1 to fit.
    const keydown = (event: KeyboardEvent) => {
      const target = event.target;
      if (event.defaultPrevented || (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)))) return;
      const command = mac ? event.metaKey : event.ctrlKey;
      if (command && !event.altKey && (event.key === '=' || event.key === '+')) { event.preventDefault(); zoomTo((scale) => scale * 2); }
      else if (command && !event.altKey && event.key === '-') { event.preventDefault(); zoomTo((scale) => scale / 2); }
      else if (!command && !event.altKey && event.shiftKey && event.code === 'Digit0') { event.preventDefault(); zoomTo(() => 1); }
      else if (!command && !event.altKey && event.shiftKey && event.code === 'Digit1') { event.preventDefault(); zoomToFit(true); }
      else if (!command && !event.altKey && event.shiftKey && event.code === 'Digit2') { event.preventDefault(); zoomToFit(); }
      else if (command && !event.altKey && !event.shiftKey && event.key === "'") { event.preventDefault(); setPixelGrid((shown) => !shown); }
      // With Shift the key types a double quote on most layouts, so the key's place counts.
      else if (command && !event.altKey && event.shiftKey && (event.code === 'Quote' || event.key === "'" || event.key === '"')) { event.preventDefault(); toggleSnapToPixels(); }
      else if (event.ctrlKey && !event.metaKey && !event.shiftKey && event.altKey !== mac && event.code === 'KeyP') { event.preventDefault(); setPixelPreview((factor) => factor ? 0 : 1); }
      else if (!command && !event.altKey && !selection.length && event.key.startsWith('Arrow') && (target === document.body || target === canvas.current)) {
        // With nothing selected the arrow keys move the view.
        event.preventDefault();
        const step = event.shiftKey ? 200 : 50;
        const [dx, dy] = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[event.key]!;
        setView((current) => ({ ...current, x: current.x + dx, y: current.y + dy }));
      }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [mac, zoomTo, zoomToFit, selection.length, toggleSnapToPixels]);
  /** Move the keyboard pointer, or with Cmd (Ctrl) pull a selection box from where it was. */
  const steerBox = useCallback((by: Point, stretch: boolean) => {
    if (!boxCursor) return;
    const at = { x: boxCursor.at.x + by.x / view.scale, y: boxCursor.at.y + by.y / view.scale };
    const from = stretch ? boxCursor.from ?? boxCursor.at : undefined;
    setBoxCursor({ at, from });
    if (from) onSelect(marqueeSelection(nodes, from, at));
    // Keep the pointer in view.
    const local = { x: at.x * view.scale + view.x, y: at.y * view.scale + view.y };
    const margin = 24;
    const shift = (value: number, length: number) => value < margin ? margin - value : value > length - margin ? length - margin - value : 0;
    const [dx, dy] = [shift(local.x, size.width), shift(local.y, size.height)];
    if (dx || dy) setView((current) => ({ ...current, x: current.x + dx, y: current.y + dy }));
  }, [boxCursor, nodes, onSelect, size, view]);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      const handled = () => { event.preventDefault(); event.stopImmediatePropagation(); };
      if (event.code === 'Space' && (mac ? event.altKey && !event.ctrlKey : event.ctrlKey && !event.altKey) && !event.metaKey && !event.shiftKey) {
        handled();
        if (event.repeat || pathEdit || pen) return;
        const middle = selectedNode ? apply(selectedNode.matrix, { x: selectedNode.width / 2, y: selectedNode.height / 2 }) : undefined;
        const shown = middle && { x: middle.x * view.scale + view.x, y: middle.y * view.scale + view.y };
        const within = shown && shown.x > 0 && shown.y > 0 && shown.x < size.width && shown.y < size.height;
        setBoxCursor(boxCursor ? undefined : { at: within ? middle! : toScene({ x: size.width / 2, y: size.height / 2 }, view) });
        canvas.current?.focus();
        return;
      }
      const onCanvas = target === document.body || target === canvas.current;
      if (!boxCursor) {
        // With a drawing tool, Enter puts a new layer of the usual size in the middle of the view.
        if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.repeat && onCanvas && !busy && activeTool in placement) {
          handled();
          const usual = placement[activeTool as DrawTool];
          const center = toScene({ x: size.width / 2, y: size.height / 2 }, view);
          onDraw(activeTool as DrawTool, { ...usual, x: Math.round(center.x - usual.width / 2), y: Math.round(center.y - usual.height / 2), placed: true });
        }
        return;
      }
      if (!onCanvas || event.altKey) return;
      if (event.key === 'Escape') { handled(); setBoxCursor(undefined); return; }
      if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) {
        handled();
        const found = clickTarget(nodes, pick(boxCursor.at), false);
        setBoxCursor({ at: boxCursor.at });
        onSelect(found ? [found.id] : []);
        return;
      }
      if (!event.key.startsWith('Arrow') || (mac ? event.ctrlKey : event.metaKey)) return;
      handled();
      const step = event.shiftKey ? 50 : 10;
      const [dx, dy] = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key]!;
      steerBox({ x: dx, y: dy }, mac ? event.metaKey : event.ctrlKey);
    };
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
  });
  useEffect(() => { onView?.(toScene({ x: size.width / 2, y: size.height / 2 }, view)); }, [onView, size, view]);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [generation]);

  // Hold Space to pan temporarily, as in common design editors.
  useEffect(() => {
    const editable = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
    const down = (event: KeyboardEvent) => {
      if (event.code === 'Space' && !event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey && !editable(event.target)) {
        event.preventDefault();
        setSpacePan(true);
      }
    };
    const up = (event: KeyboardEvent) => { if (event.code === 'Space') setSpacePan(false); };
    const blur = () => setSpacePan(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, []);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const scroll = (event: WheelEvent) => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const rect = element.getBoundingClientRect();
        const anchor = { x: event.clientX - rect.left, y: event.clientY - rect.top };
        setView((current) => {
          const anchorScene = toScene(anchor, current);
          const scale = clampScale(current.scale * Math.exp(-event.deltaY * 0.005));
          return { x: anchor.x - anchorScene.x * scale, y: anchor.y - anchorScene.y * scale, scale };
        });
      } else setView((current) => ({ ...current, x: current.x - event.deltaX, y: current.y - event.deltaY }));
    };
    element.addEventListener('wheel', scroll, { passive: false });
    return () => element.removeEventListener('wheel', scroll);
  }, [generation]);

  useEffect(() => {
    const element = canvas.current;
    if (!element || !size.width || !size.height) return;
    const context = element.getContext('2d', { willReadFrequently: renderMode === 'software' });
    if (!context) return;
    let resting: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(16_000_000 / (size.width * size.height)));
      const width = Math.max(1, Math.floor(size.width * ratio));
      const height = Math.max(1, Math.floor(size.height * ratio));
      if (element.width !== width || element.height !== height) {
        element.width = width;
        element.height = height;
      }
      const visualView = drag?.mode === 'pan'
        ? { ...drag.view, x: drag.view.x + drag.last.x - drag.start.x, y: drag.view.y + drag.last.y - drag.start.y }
        : view;
      const { scale } = visualView;
      const base: Matrix = [ratio * scale, 0, 0, ratio * scale, ratio * visualView.x, ratio * visualView.y];
      const place = (matrix: Matrix) => context.setTransform(
        base[0] * matrix[0], base[0] * matrix[1], base[0] * matrix[2], base[0] * matrix[3],
        base[0] * matrix[4] + base[4], base[0] * matrix[5] + base[5],
      );
      const topLeft = toScene({ x: 0, y: 0 }, visualView);
      const bottomRight = toScene({ x: size.width, y: size.height }, visualView);
      const snapped = drag?.mode === 'move' && drag.node && moved(drag) ? moveOffset(drag) : undefined;
      const offset = snapped && { x: snapped.x, y: snapped.y };
      const displaced = new Set<string>();
      const movers = new Set(offset ? selectionRoots(nodes, selection).filter((node) => !node.locked).map((node) => node.id) : []);
      const shifted = (node: DesignNode): Matrix => {
        const move = offset && (movers.has(node.id) || (node.parentId && displaced.has(node.parentId)));
        if (move) displaced.add(node.id);
        return move ? [...node.matrix.slice(0, 4), node.matrix[4] + offset.x, node.matrix[5] + offset.y] as Matrix : node.matrix;
      };
      const visible = (matrix: Matrix, node: DesignNode) => {
        const overflow = textOverflow(node);
        const around = node.textPath ? overflow : 0;
        const [left, right, top, bottom] = [-around, node.width + around, -around, node.height + overflow];
        const corners = [apply(matrix, { x: left, y: top }), apply(matrix, { x: right, y: top }), apply(matrix, { x: left, y: bottom }), apply(matrix, { x: right, y: bottom })];
        return !(Math.max(...corners.map((c) => c.x)) < topLeft.x || Math.max(...corners.map((c) => c.y)) < topLeft.y
          || Math.min(...corners.map((c) => c.x)) > bottomRight.x || Math.min(...corners.map((c) => c.y)) > bottomRight.y);
      };
      const placed = new Map(nodes.map((node) => [node.id, shifted(node)]));
      const draft = drag && pathNode ? draftPath(drag) : undefined;
      const paint = (to: CanvasRenderingContext2D, view: Matrix, at: number, after?: (node: DesignNode, marks: CanvasRenderingContext2D) => void, skip?: (node: DesignNode) => boolean) => paintLayers(to, nodes, {
        scale: at, images, after, wireframe,
        matrixOf: (node) => multiplyMatrix(view, placed.get(node.id) ?? node.matrix),
        skip: skip ?? ((node) => !visible(placed.get(node.id)!, node.id === liveNode?.id ? liveNode : node)),
        shown: (node) => node.id === liveNode?.id ? { ...liveNode, matrix: node.matrix } : draft && node.id === pathNode?.id ? { ...node, path: draft } : node,
      });
      // Sections, and frames on the page or directly in a section, show their names above them.
      const named = (node: DesignNode) => node.kind === 'section' || (frameLike(node) && (!node.parentId || byId.get(node.parentId)?.kind === 'section'));
      const name = (node: DesignNode, marks: CanvasRenderingContext2D) => {
        if (node.assetId && missingImages?.has(node.assetId)) {
          marks.strokeStyle = marks.fillStyle = '#ff5c5c';
          marks.lineWidth = 1 / scale;
          marks.beginPath();
          marks.rect(0, 0, node.width, node.height);
          marks.moveTo(0, 0);
          marks.lineTo(node.width, node.height);
          marks.moveTo(node.width, 0);
          marks.lineTo(0, node.height);
          marks.stroke();
          marks.font = `${11 / scale}px system-ui`;
          marks.textBaseline = 'top';
          marks.fillText('Image missing', 6 / scale, 6 / scale, Math.max(1, node.width - 12 / scale));
        }
        if (!named(node)) return;
        // Components and instances are labelled in the component color.
        marks.fillStyle = node.kind === 'component' || node.kind === 'instance' ? '#a78bfa' : '#c1c4ce';
        marks.font = `${11 / scale}px system-ui`;
        marks.textBaseline = 'bottom';
        marks.fillText(node.name, 0, -4 / scale);
      };
      /** The part of the window a layer can paint in at `matrix`, with its effects and the name above it. */
      const reachOf = (node: DesignNode, matrix: Matrix): Box => {
        const around = paintReach(node);
        const title = named(node) ? { width: node.name.length * 11 / scale, height: 20 / scale } : { width: 0, height: 0 };
        const [left, right, top, bottom] = [-around, Math.max(node.width + around, title.width), -around - title.height, node.height + around];
        const corners = [apply(matrix, { x: left, y: top }), apply(matrix, { x: right, y: top }), apply(matrix, { x: left, y: bottom }), apply(matrix, { x: right, y: bottom })];
        const [xs, ys] = [corners.map((corner) => corner.x * scale + visualView.x), corners.map((corner) => corner.y * scale + visualView.y)];
        return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
      };
      let homes: Map<DesignNode, Box> | undefined;
      const reach = (node: DesignNode) => {
        if (displaced.has(node.id)) return reachOf(node, placed.get(node.id)!);
        homes ??= sceneCache.current?.reaches([nodes, visualView.x, visualView.y, scale, fontEpoch()]) ?? new Map<DesignNode, Box>();
        let box = homes.get(node);
        if (!box) homes.set(node, box = reachOf(node, node.matrix));
        return box;
      };
      const meets = (box: Box, area: Area) => box.right >= area.x && box.left <= area.x + area.width && box.bottom >= area.y && box.top <= area.y + area.height;
      /** The part of the window that holds these boxes. */
      const covering = (boxes: Box[]): Area => {
        const [x, y] = [Math.max(0, Math.min(...boxes.map((box) => box.left))), Math.max(0, Math.min(...boxes.map((box) => box.top)))];
        return { x, y, width: Math.max(0, Math.min(size.width, Math.max(...boxes.map((box) => box.right))) - x), height: Math.max(0, Math.min(size.height, Math.max(...boxes.map((box) => box.bottom))) - y) };
      };
      /** The page color, its dots and the layers (or a run of them), in the whole window or only in some `areas` of it. */
      const paintScene = (to: CanvasRenderingContext2D, { areas, run, backing = true }: { areas?: Area[]; run?: (index: number) => boolean; backing?: boolean } = {}) => {
        to.save();
        to.setTransform(ratio, 0, 0, ratio, 0, 0);
        to.globalAlpha = 1;
        if (areas) {
          to.beginPath();
          for (const area of areas) to.rect(Math.floor(area.x * ratio) / ratio, Math.floor(area.y * ratio) / ratio, Math.ceil(area.width * ratio + 1) / ratio, Math.ceil(area.height * ratio + 1) / ratio);
          to.clip();
        }
        if (backing) {
          to.fillStyle = wireframe ? '#242424' : background ?? '#1b1c22';
          to.fillRect(0, 0, size.width, size.height);
          const step = 24 * scale;
          if (!wireframe && step >= 9) {
            to.fillStyle = !background ? '#363842' : luminance(background) > 0.5 ? 'rgba(0, 0, 0, 0.14)' : 'rgba(255, 255, 255, 0.1)';
            for (let x = visualView.x % step; x < size.width; x += step) {
              for (let y = visualView.y % step; y < size.height; y += step) to.fillRect(x, y, 1, 1);
            }
          }
        }
        const order = run && new Map(nodes.map((node, index) => [node.id, index]));
        let count = 0;
        paint(to, base, scale, name, (node) => {
          if (order && !run!(order.get(node.id)!)) return true;
          const live = node.id === liveNode?.id ? liveNode : node;
          // A shadow or a name can reach into an area from a layer outside it.
          const shows = areas ? areas.some((area) => meets(reach(live), area)) : visible(placed.get(node.id)!, live);
          // A soft effect costs the graphics card as much as many plain layers, more so when zoomed in.
          if (shows) count += live.shadows?.length || live.blur || live.backgroundBlur ? 30 : 1;
          return !shows;
        });
        to.restore();
        return count;
      };
      // Pixel preview paints the visible page at the export's own size and shows each of its pixels as a square. Where
      // the screen has fewer pixels than the export there is nothing to see.
      const preview = pixelPreview && scale * ratio > pixelPreview ? previewCanvas.current ??= document.createElement('canvas') : undefined;
      const sheet = preview?.getContext('2d');
      if (preview && sheet) {
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        context.globalAlpha = 1;
        context.fillStyle = background ?? '#1b1c22';
        context.fillRect(0, 0, size.width, size.height);
        const [left, top] = [Math.floor(topLeft.x), Math.floor(topLeft.y)];
        [preview.width, preview.height] = [Math.ceil(bottomRight.x + 1 - left) * pixelPreview, Math.ceil(bottomRight.y + 1 - top) * pixelPreview];
        // The page color is part of it, for blend modes and background blur.
        sheet.fillStyle = background ?? '#1b1c22';
        sheet.fillRect(0, 0, preview.width, preview.height);
        paint(sheet, [pixelPreview, 0, 0, pixelPreview, -left * pixelPreview, -top * pixelPreview], pixelPreview);
        context.save();
        place([1, 0, 0, 1, left, top]);
        context.imageSmoothingEnabled = false;
        context.drawImage(preview, 0, 0, preview.width / pixelPreview, preview.height / pixelPreview);
        context.restore();
        for (const node of nodes) {
          if (node.alpha <= 0 || !visible(placed.get(node.id)!, node)) continue;
          place(placed.get(node.id)!);
          name(node, context);
        }
      } else {
        // A heavy scene is painted once into a picture. While only the view moves, the picture moves with it and just
        // the edges it leaves open are painted. A dragged layer leaves the picture where it was, and only the part of
        // the window it is over now is painted; over a crowd, it goes between pictures of what is below and above.
        const software = renderMode === 'software';
        if (sceneCache.current?.software !== software) sceneCache.current = new SceneCache(software);
        const cache = sceneCache.current;
        const key = [nodes, images, missingImages, background, wireframe, liveNode, draft, restored, generation, width, height, ratio, fontEpoch()];
        const put = (picture: CanvasRenderingContext2D, x = 0, y = 0, zoom = 1) => {
          context.setTransform(1, 0, 0, 1, 0, 0);
          context.globalAlpha = 1;
          context.drawImage(picture.canvas, x * ratio, y * ratio, width * zoom, height * zoom);
        };
        const run = cache.heavy && offset ? movingRun(nodes, byId, displaced) : undefined;
        const { first = 0, last = 0 } = run ?? {};
        const still = [...key, first, last, visualView.x, visualView.y, scale];
        const riders = run ? nodes.slice(first, last + 1) : [];
        const spot = run && covering(riders.map(reach));
        const crowd = spot ? nodes.reduce((count, node, index) => count + Number((index < first || index > last) && node.alpha > 0 && meets(reach(node), spot)), 0) : 0;
        const whole = run && crowd <= 250 ? cache.get('scene', key) : undefined;
        let ground = run && crowd <= 250 ? cache.get('ground', still) : undefined;
        if (!ground && whole && whole.view.x === visualView.x && whole.view.y === visualView.y && whole.view.scale === scale) {
          ground = cache.take('ground', still, visualView, width, height);
          ground?.context.drawImage(whole.context.canvas, 0, 0);
          if (ground) paintScene(ground.context, { areas: [covering(riders.map((node) => reachOf(node, node.matrix)))], run: (index) => index < first || index > last });
        }
        const halves = run && !ground && (['below', 'above'] as const).map((slot) => {
          const known = cache.get(slot, still);
          if (known) return known;
          const taken = cache.take(slot, still, visualView, width, height);
          if (taken) paintScene(taken.context, { backing: slot === 'below', run: (index) => slot === 'below' ? index < first : index > last });
          return taken;
        });
        if (!offset) cache.drop('ground', 'below', 'above');
        if (!cache.get('wide', key)) cache.drop('wide');
        // The picture to move with the view, and a wider one under it for the edges it leaves open.
        const pictures = !offset && cache.heavy ? (['scene', 'wide'] as const).flatMap((slot) => {
          const picture = cache.get(slot, key);
          const shift = picture && reuse(picture.view, visualView, size);
          return picture && shift && shift.zoom <= (slot === 'wide' ? 8 : 2.5) ? [{ ...shift, context: picture.context }] : [];
        }) : [];
        const under = pictures.at(-1);
        const exact = pictures[0] && !pictures[0].x && !pictures[0].y && pictures[0].zoom === 1;
        const sharpen = cache.rested;
        cache.rested = false;
        if (ground && spot) {
          put(ground.context);
          if (spot.width && spot.height) paintScene(context, { areas: [spot] });
        } else if (halves && halves[0] && halves[1]) {
          put(halves[0].context);
          paintScene(context, { backing: false, run: (index) => index >= first && index <= last });
          put(halves[1].context);
        } else if (under && (exact || (!sharpen && canStandIn(under)))) {
          if (!exact) {
            if (under.areas.length) paintScene(context, { areas: under.areas });
            resting = setTimeout(() => { cache.rested = true; setRested((count) => count + 1); }, 140);
          }
          for (const picture of exact ? [pictures[0]] : [...pictures].reverse()) put(picture.context, picture.x, picture.y, picture.zoom);
        } else {
          const started = performance.now();
          if (cache.heavy && !offset) cache.widen(key, visualView);
          const picture = cache.heavy && !offset ? cache.take('scene', key, visualView, width, height) : undefined;
          const count = paintScene(picture?.context ?? context);
          if (picture) put(picture.context);
          cache.note(count, performance.now() - started);
        }
      }
      context.globalAlpha = 1;
      if (showGrids && !wireframe) {
        for (const node of nodes) {
          if (!node.layoutGrids?.length || node.alpha <= 0) continue;
          const matrix = placed.get(node.id) ?? node.matrix;
          if (!visible(matrix, node)) continue;
          context.save();
          place(matrix);
          context.beginPath();
          context.rect(0, 0, node.width, node.height);
          context.clip();
          for (const grid of node.layoutGrids) {
            if (grid.visible === false) continue;
            context.fillStyle = grid.color;
            context.strokeStyle = grid.color;
            for (const band of gridBands(grid, node.width, node.height)) context.fillRect(band.x, band.y, band.width, band.height);
            const lines = gridLines(grid, node.width, node.height);
            // A square grid finer than 4 screen pixels would only tint the frame, as the reference hides it when zoomed out.
            if (grid.size * scale < 4) continue;
            context.lineWidth = 1 / scale;
            context.beginPath();
            for (const x of lines.xs) { context.moveTo(x, 0); context.lineTo(x, node.height); }
            for (const y of lines.ys) { context.moveTo(0, y); context.lineTo(node.width, y); }
            context.stroke();
          }
          context.restore();
        }
      }
      // Slices are marks of the editor: a dashed box that no export or presentation shows.
      for (const node of nodes) {
        if (node.kind !== 'slice' || node.alpha <= 0) continue;
        place(placed.get(node.id) ?? node.matrix);
        context.strokeStyle = '#9aa0b5';
        context.lineWidth = 1 / scale;
        context.setLineDash([4 / scale, 3 / scale]);
        context.strokeRect(0, 0, node.width, node.height);
        context.setLineDash([]);
      }
      if (pixelGrid && scale >= 8) {
        // One line per pixel, once pixels are large enough to tell apart.
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        context.strokeStyle = 'rgba(128, 134, 156, 0.35)';
        context.lineWidth = 1;
        context.beginPath();
        for (let x = visualView.x % scale; x < size.width; x += scale) { context.moveTo(Math.round(x) + 0.5, 0); context.lineTo(Math.round(x) + 0.5, size.height); }
        for (let y = visualView.y % scale; y < size.height; y += scale) { context.moveTo(0, Math.round(y) + 0.5); context.lineTo(size.width, Math.round(y) + 0.5); }
        context.stroke();
      }
      const outline = (matrix: Matrix, width: number, height: number, color: string) => {
        place(matrix);
        context.strokeStyle = color;
        context.lineWidth = 1 / scale;
        context.strokeRect(0, 0, width, height);
      };
      const hovered = nodes.find((node) => node.id === hover && !chosen.has(node.id));
      if (hovered && !drag) outline(hovered.matrix, hovered.width, hovered.height, '#6f86e6');
      if (selectedNode && selectedNode.alpha > 0 && selectedNode.id !== editing) {
        let matrix = shifted(selectedNode);
        let { width: w, height: h } = selectedNode;
        if (drag?.mode === 'resize' && drag.handle) {
          const local = resizePoint(drag, selectedNode);
          const next = local && resize(selectedNode, parentMatrix(nodes, selectedNode), drag.handle, local, keepsRatio(drag));
          if (next) {
            const parent = parentMatrix(nodes, selectedNode);
            const [a, b, c, d] = selectedNode.matrix;
            const center = apply(parent, { x: next.x + next.width / 2, y: next.y + next.height / 2 });
            matrix = [a, b, c, d, center.x - (a * next.width + c * next.height) / 2, center.y - (b * next.width + d * next.height) / 2];
            [w, h] = [next.width, next.height];
          }
        }
        if (drag?.mode === 'rotate') {
          const center = apply(selectedNode.matrix, { x: w / 2, y: h / 2 });
          const angle = Math.atan2(toScene(drag.last, drag.view).y - center.y, toScene(drag.last, drag.view).x - center.x)
            - Math.atan2(toScene(drag.start, drag.view).y - center.y, toScene(drag.start, drag.view).x - center.x);
          const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
          const [a, b, c, d, e, f] = selectedNode.matrix;
          const turn = (x: number, y: number) => ({ x: cos * (x - center.x) - sin * (y - center.y) + center.x, y: sin * (x - center.x) + cos * (y - center.y) + center.y });
          const origin = turn(e, f);
          matrix = [cos * a - sin * b, sin * a + cos * b, cos * c - sin * d, sin * c + cos * d, origin.x, origin.y];
        }
        outline(matrix, w, h, '#9fb4ff');
        if (transformable && !drag && !pathNode) {
          place(matrix);
          context.fillStyle = '#ffffff';
          context.strokeStyle = '#6f86e6';
          const s = handleSize / scale;
          for (const handle of handlesFor(selectedNode)) {
            const anchor = handlePoint(handle, w, h);
            context.fillRect(anchor.x - s / 2, anchor.y - s / 2, s, s);
            context.strokeRect(anchor.x - s / 2, anchor.y - s / 2, s, s);
          }
        }
      }
      const measureTo = measuring && selectedNode && !drag ? hovered ?? (selectedNode.parentId ? byId.get(selectedNode.parentId) : undefined) : undefined;
      if (measureTo && selectedNode) {
        place(identity);
        outline(measureTo.matrix, measureTo.width, measureTo.height, '#ff5c5c');
        place(identity);
        context.strokeStyle = '#ff5c5c';
        context.fillStyle = '#ff5c5c';
        context.lineWidth = 1 / scale;
        context.font = `${11 / scale}px system-ui`;
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        for (const line of measure(selectedNode, measureTo)) {
          context.beginPath();
          if (line.axis === 'x') { context.moveTo(line.from, line.at); context.lineTo(line.to, line.at); }
          else { context.moveTo(line.at, line.from); context.lineTo(line.at, line.to); }
          context.stroke();
          const label = String(line.distance);
          const [lx, ly] = line.axis === 'x' ? [(line.from + line.to) / 2, line.at] : [line.at, (line.from + line.to) / 2];
          const width = context.measureText(label).width + 8 / scale;
          context.fillRect(lx - width / 2, ly - 8 / scale, width, 16 / scale);
          context.fillStyle = '#ffffff';
          context.fillText(label, lx, ly);
          context.fillStyle = '#ff5c5c';
        }
        context.textAlign = 'start';
      }
      if (snapped?.guides.length) {
        place(identity);
        context.strokeStyle = '#ff5c5c';
        context.lineWidth = 1 / scale;
        for (const guide of snapped.guides) {
          context.beginPath();
          if (guide.axis === 'x') { context.moveTo(guide.at, guide.from); context.lineTo(guide.at, guide.to); }
          else { context.moveTo(guide.from, guide.at); context.lineTo(guide.to, guide.at); }
          context.stroke();
        }
      }
      if (pathNode) {
        // Path editing: the path, its anchors (the selected one filled) and the selected anchor's handles.
        const network = draft ? withAnchors(networkOf(pathNode), draft) : networkOf(pathNode);
        const path = anchorsOf(network);
        place(pathNode.matrix);
        context.beginPath();
        tracePath(context, network.path, network.closed);
        for (const branch of branchPaths(network)) tracePath(context, branch, false);
        // The next segment of a branch being drawn follows the pointer.
        const from = pathEdit?.drawing && pathEdit.anchor !== undefined ? path[pathEdit.anchor] : undefined;
        const to = from && penHover && invert(pathNode.matrix, penHover);
        if (from && to) { context.moveTo(from.x, from.y); context.lineTo(to.x, to.y); }
        context.strokeStyle = '#6f86e6';
        context.lineWidth = 1 / scale;
        context.stroke();
        const s = 7 / scale;
        for (const handle of shownHandles(network, pathEdit?.anchor)) {
          const anchor = path[handle.anchor];
          context.beginPath();
          context.moveTo(anchor.x, anchor.y);
          context.lineTo(handle.at[0], handle.at[1]);
          context.strokeStyle = '#9fb4ff';
          context.stroke();
          context.beginPath();
          context.arc(handle.at[0], handle.at[1], s / 2.4, 0, 2 * Math.PI);
          context.fillStyle = '#ffffff';
          context.fill();
          context.strokeStyle = '#6f86e6';
          context.stroke();
        }
        for (const [index, anchor] of path.entries()) {
          context.fillStyle = index === pathEdit?.anchor ? '#6f86e6' : '#ffffff';
          context.strokeStyle = '#6f86e6';
          context.fillRect(anchor.x - s / 2, anchor.y - s / 2, s, s);
          context.strokeRect(anchor.x - s / 2, anchor.y - s / 2, s, s);
        }
      }
      if (selection.length > 1) {
        const members = nodes.filter((node) => chosen.has(node.id) && node.alpha > 0);
        for (const node of members) outline(shifted(node), node.width, node.height, '#9fb4ff');
        const area = unionBounds(members.map((node) => boundsOf({ ...node, matrix: shifted(node) })));
        if (area) {
          place(identity);
          context.strokeStyle = '#6f86e6';
          context.lineWidth = 1 / scale;
          context.setLineDash([4 / scale, 3 / scale]);
          context.strokeRect(area.minX, area.minY, area.maxX - area.minX, area.maxY - area.minY);
          context.setLineDash([]);
        }
      }
      if (drag?.mode === 'marquee') {
        const [a, b] = [toScene(drag.start, drag.view), toScene(drag.last, drag.view)];
        place(identity);
        context.fillStyle = 'rgba(111, 134, 230, 0.12)';
        context.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
        context.strokeStyle = '#6f86e6';
        context.lineWidth = 1 / scale;
        context.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      }
      if (pen?.length) {
        place(identity);
        context.beginPath();
        tracePath(context, pen, false);
        if (penHover && drag?.mode !== 'pen') context.lineTo(penHover.x, penHover.y);
        context.strokeStyle = '#aebcff';
        context.lineWidth = 1.5 / scale;
        context.stroke();
        const s = 6 / scale;
        for (const [index, anchor] of pen.entries()) {
          context.fillStyle = index === 0 ? '#6f86e6' : '#ffffff';
          context.strokeStyle = '#6f86e6';
          context.fillRect(anchor.x - s / 2, anchor.y - s / 2, s, s);
          context.strokeRect(anchor.x - s / 2, anchor.y - s / 2, s, s);
          for (const handle of [anchor.handleIn, anchor.handleOut]) {
            if (!handle) continue;
            context.beginPath();
            context.moveTo(anchor.x, anchor.y);
            context.lineTo(handle[0], handle[1]);
            context.stroke();
            context.beginPath();
            context.arc(handle[0], handle[1], s / 2, 0, 2 * Math.PI);
            context.fill();
          }
        }
      }
      if (drag?.mode === 'pencil' && drag.trail) {
        place(identity);
        context.beginPath();
        for (const [index, entry] of drag.trail.entries()) if (index) context.lineTo(entry.x, entry.y); else context.moveTo(entry.x, entry.y);
        context.strokeStyle = '#e8eaf2';
        context.lineWidth = 2;
        context.lineJoin = context.lineCap = 'round';
        context.stroke();
      }
      if (drag?.mode === 'draw') {
        const bounds = drawing(drag);
        place(identity);
        context.strokeStyle = '#aebcff';
        context.lineWidth = 1 / scale;
        context.setLineDash([5 / scale, 3 / scale]);
        if (isLine(drag.tool)) {
          const angle = ((bounds.rotation ?? 0) * Math.PI) / 180;
          const [cx, cy, half] = [bounds.x + bounds.width / 2, bounds.y, bounds.width / 2];
          context.beginPath();
          context.moveTo(cx - Math.cos(angle) * half, cy - Math.sin(angle) * half);
          context.lineTo(cx + Math.cos(angle) * half, cy + Math.sin(angle) * half);
          context.stroke();
        } else context.strokeRect(bounds.x, bounds.y, bounds.width, bounds.height);
        context.setLineDash([]);
      }
    });
    return () => { cancelAnimationFrame(frame); clearTimeout(resting); };
  }, [nodes, byId, selection, chosen, selected, selectedNode, transformable, view, size, drag, hover, editing, liveNode, background, pen, penHover, images, pathNode, pathEdit, moveOffset, measuring, showGrids, wireframe, pixelGrid, pixelPreview, snapToPixels, missingImages, generation, renderMode, restored, rested]);

  function begin(event: PointerEvent<HTMLCanvasElement>) {
    if (sampling && onSample && canvas.current) {
      // The color as rendered, including opacity and blending, as the reference's eyedropper picks it.
      const element = canvas.current;
      const ratio = element.width / element.getBoundingClientRect().width;
      const rect = element.getBoundingClientRect();
      const [r, g, b] = element.getContext('2d')!.getImageData(Math.round((event.clientX - rect.left) * ratio), Math.round((event.clientY - rect.top) * ratio), 1, 1).data;
      onSample(`#${[r, g, b].map((value) => value.toString(16).padStart(2, '0')).join('')}`);
      return;
    }
    setBoxCursor(undefined);
    const local = point(event);
    const screenPoint = local;
    const position = toScene(local, view);
    // A path edit left by selecting something else does not come back when the vector is selected again.
    if (pathEditState && !pathEdit) setPathEdit(undefined);
    if (event.button === 2) {
      // Right-click selects the layer under the pointer before the context menu opens.
      const target = clickTarget(nodes, pick(position), event.metaKey || event.ctrlKey);
      if (target && !chosen.has(target.id)) onSelect([target.id]);
      return;
    }
    if (event.button !== 0 && event.button !== 1) return;
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    if (activeTool === 'comment' && event.button === 0) {
      event.preventDefault();
      onComment?.(position, pick(position));
      return;
    }
    const pan = event.button === 1 || activeTool === 'pan';
    if (pan) {
      setDrag({ pixels: snapToPixels, start: local, last: local, tool: activeTool, view, mode: 'pan' });
      return;
    }
    if (busy) return;
    if (pathNode && pathEdit) {
      const local = invert(pathNode.matrix, position);
      const network = networkOf(pathNode);
      const path = anchorsOf(network);
      const reach = 6 / view.scale;
      if (local) {
        // With the pen, clicking an anchor starts a branch there; the next clicks draw it until it joins an anchor.
        const drawn = activeTool === 'pen' && pathEdit.drawing && pathEdit.anchor !== undefined && path[pathEdit.anchor] ? pathEdit.anchor : undefined;
        const draw = (to: Point | number, on = network) => {
          const result = connect(on, drawn!, to);
          if (!result) return;
          setPathEdit({ id: pathNode.id, anchor: result.anchor, drawing: typeof to !== 'number' });
          commitPath(pathNode, result.network);
        };
        const handle = drawn === undefined && shownHandles(network, pathEdit.anchor).find((entry) => Math.hypot(entry.at[0] - local.x, entry.at[1] - local.y) <= reach);
        if (handle) {
          setDrag({ pixels: snapToPixels, start: screenPoint, last: screenPoint, tool, view, mode: 'handle', node: pathNode, anchor: handle.anchor, which: handle.which, alt: event.altKey });
          return;
        }
        const anchor = path.findIndex((entry) => Math.hypot(entry.x - local.x, entry.y - local.y) <= reach);
        if (anchor >= 0) {
          if (drawn !== undefined) { if (anchor !== drawn) draw(anchor); return; }
          setPathEdit({ id: pathNode.id, anchor, ...(activeTool === 'pen' ? { drawing: true } : {}) });
          setDrag({ pixels: snapToPixels, start: screenPoint, last: screenPoint, tool, view, mode: 'anchor', node: pathNode, anchor });
          return;
        }
        const near = nearestOnNetwork(network, local);
        if (near && near.distance <= reach) {
          // With the pen, a click on the path adds an anchor there; with the move tool it keeps editing.
          if (activeTool === 'pen') {
            const { network: next, inserted } = insertOnNetwork(network, near);
            if (drawn !== undefined) {
              const result = connect(next, drawn >= inserted ? drawn + 1 : drawn, inserted);
              setPathEdit({ id: pathNode.id, anchor: inserted });
              commitPath(pathNode, result?.network ?? next);
              return;
            }
            setPathEdit({ id: pathNode.id, anchor: inserted });
            commitPath(pathNode, next);
          } else setPathEdit({ id: pathNode.id });
          return;
        }
        if (drawn !== undefined) { draw({ x: round2(local.x), y: round2(local.y) }); return; }
      }
      // A click away from the path leaves path editing.
      setPathEdit(undefined);
      if (activeTool === 'pen') return;
    }
    if (activeTool === 'pen') {
      // Clicking the first anchor closes the path; any other click adds an anchor, and dragging pulls its handles.
      const first = pen?.[0];
      if (pen && first && pen.length >= 3 && Math.hypot(first.x - position.x, first.y - position.y) <= 8 / view.scale) {
        finishPen(true);
        return;
      }
      const placed = snapToPixels ? onPixel(position) : { x: round2(position.x), y: round2(position.y) };
      setPen((path) => [...(path ?? []), placed]);
      setDrag({ pixels: snapToPixels, start: local, last: local, tool: activeTool, view, mode: 'pen' });
      return;
    }
    if (activeTool === 'text' && onTextPath) {
      const vector = nodes.findLast((node) => {
        if (node.kind !== 'vector' || !node.interactive || node.mainId || node.operand || !node.path) return false;
        const local = invert(node.matrix, position);
        const near = local && nearestOnPath(node.path, node.closed, local);
        return Boolean(near && near.distance <= 6 / view.scale);
      });
      if (vector) {
        onTextPath(vector, nearestStart(vector.path!, vector.closed, invert(vector.matrix, position)!));
        return;
      }
    }
    if (activeTool === 'pencil') {
      setDrag({ pixels: snapToPixels, start: local, last: local, tool: activeTool, view, mode: 'pencil', trail: [position] });
      return;
    }
    if (activeTool !== 'select' && activeTool !== 'scale') {
      setDrag({ pixels: snapToPixels, start: local, last: local, tool: activeTool, view, mode: 'draw' });
      return;
    }
    if (selectedNode && transformable) {
      const target = handleAt(selectedNode, position, view.scale);
      if (target.handle) {
        setDrag({ pixels: snapToPixels, start: local, last: local, tool, view, mode: 'resize', node: selectedNode, handle: target.handle, shift: event.shiftKey });
        return;
      }
      if (target.rotate) {
        setDrag({ pixels: snapToPixels, start: local, last: local, tool, view, mode: 'rotate', node: selectedNode, shift: event.shiftKey });
        return;
      }
    }
    // Cmd/Ctrl-click selects the deepest layer, inside groups.
    const node = clickTarget(nodes, pick(position), event.metaKey || event.ctrlKey);
    if (!node) {
      // Empty canvas: start a marquee; Shift keeps the current selection and adds to it.
      if (!event.shiftKey) onSelect([]);
      setDrag({ pixels: snapToPixels, start: local, last: local, tool, view, mode: 'marquee', base: event.shiftKey ? selection : [] });
      return;
    }
    if (event.shiftKey) {
      onSelect(toggleInSelection(selection, node.id));
      if (chosen.has(node.id)) return;
      setDrag({ pixels: snapToPixels, start: local, last: local, tool, view, mode: 'move', node });
      return;
    }
    // Pressing on a layer that is already part of a multi-selection keeps the selection to move it together.
    if (!chosen.has(node.id)) onSelect([node.id]);
    setDrag({ pixels: snapToPixels, start: local, last: local, tool, view, mode: 'move', node });
  }

  function end(event: PointerEvent<HTMLCanvasElement>) {
    if (!drag) return;
    const active = { ...drag, last: point(event), shift: event.shiftKey };
    setDrag(undefined);
    const dx = active.last.x - active.start.x;
    const dy = active.last.y - active.start.y;
    const node = active.node;
    if ((active.mode === 'anchor' || active.mode === 'handle') && node) {
      const next = moved(active) ? draftPath(active) : undefined;
      if (next) commitPath(node, withAnchors(networkOf(node), next));
      return;
    }
    if (active.mode === 'pencil') {
      // Hand jitter below about a pixel and a half on screen is not part of the stroke.
      const path = smoothStroke([...(drag.trail ?? []), toScene(active.last, active.view)], 1.5 / active.view.scale);
      if (!moved(active) && path.length < 3) return;
      const [xs, ys] = [path.map((entry) => entry.x), path.map((entry) => entry.y)];
      const [minX, minY] = [Math.min(...xs), Math.min(...ys)];
      const shift = ([x, y]: [number, number]): [number, number] => [round2(x - minX), round2(y - minY)];
      onPath({ x: minX, y: minY, width: round2(Math.max(...xs) - minX), height: round2(Math.max(...ys) - minY) }, path.map((entry) => ({
        x: round2(entry.x - minX), y: round2(entry.y - minY), ...(entry.handleIn ? { handleIn: shift(entry.handleIn) } : {}), ...(entry.handleOut ? { handleOut: shift(entry.handleOut) } : {}),
      })), false, true);
      return;
    }
    if (active.mode === 'pan') setView({ ...active.view, x: active.view.x + dx, y: active.view.y + dy });
    else if (active.mode === 'draw') onDraw(active.tool as DrawTool, drawing(active));
    else if (active.mode === 'marquee') {
      if (!moved(active)) return;
      const found = marqueeSelection(nodes, toScene(active.start, active.view), toScene(active.last, active.view));
      onSelect([...(active.base ?? []).filter((id) => !found.includes(id)), ...found]);
    } else if (active.mode === 'move' && node && !moved(active) && !active.shift && selection.length > 1) {
      // A plain click on one member of a multi-selection narrows the selection to it.
      onSelect([node.id]);
    } else if (!node || !moved(active)) return;
    else if (active.mode === 'move') {
      const ids = chosen.has(node.id) ? selection : [node.id];
      const offset = moveOffset(active);
      const delta = { x: round2(offset.x), y: round2(offset.y) };
      if (event.altKey && onDuplicate) onDuplicate(ids, delta);
      else onMove(ids, delta);
    } else if (active.mode === 'resize' && active.handle) {
      const local = resizePoint(active, node);
      const next = local && resize(node, parentMatrix(nodes, node), active.handle, local, keepsRatio(active));
      if (next && active.tool === 'scale') {
        const factor = node.width ? next.width / node.width : next.height / node.height;
        if (Math.abs(factor - 1) > 1e-4) onScale?.(node, factor, { x: round2(next.x), y: round2(next.y) });
      } else if (next) onTransform(node, next);
    } else if (active.mode === 'rotate') {
      const center = apply(node.matrix, { x: node.width / 2, y: node.height / 2 });
      onTransform(node, {
        rotation: rotate(node.rotation, center, toScene(active.start, active.view), toScene(active.last, active.view), parentMatrix(nodes, node), active.shift),
      });
    }
  }

  function hoverCursor(position: Point) {
    if (activeTool === 'pan') return drag ? 'grabbing' : 'grab';
    if (activeTool !== 'select' && activeTool !== 'scale') return 'crosshair';
    if (drag?.mode === 'rotate') return 'alias';
    if (drag?.mode === 'resize') return cursorFor(drag.handle);
    if (selectedNode && transformable) {
      const target = handleAt(selectedNode, position, view.scale);
      if (target.handle) return cursorFor(target.handle);
      if (target.rotate) return 'alias';
    }
    return 'default';
  }

  const [cursor, setCursor] = useState('default');
  // While panning, what lies over the canvas moves with it.
  const shownView = drag?.mode === 'pan' ? { ...view, x: view.x + drag.last.x - drag.start.x, y: view.y + drag.last.y - drag.start.y } : view;
  const command = mac ? '⌘' : 'Ctrl+';
  const zoomMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger render={<button type="button" aria-label={`Zoom ${Math.round(view.scale * 100)}%, zoom options`} title="Zoom options"
        className="flex h-7 items-center gap-0.5 rounded px-1.5 font-mono text-xs tabular-nums text-foreground hover:bg-muted" />}>
        {Math.round(view.scale * 100)}%<ChevronDown className="size-3 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <DropdownMenuItem onClick={() => zoomTo((scale) => scale * 2)}>Zoom in<DropdownMenuShortcut>{command}+</DropdownMenuShortcut></DropdownMenuItem>
        <DropdownMenuItem onClick={() => zoomTo((scale) => scale / 2)}>Zoom out<DropdownMenuShortcut>{command}-</DropdownMenuShortcut></DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!nodes.length} onClick={() => zoomToFit(true)}>Zoom to fit<DropdownMenuShortcut>⇧1</DropdownMenuShortcut></DropdownMenuItem>
        <DropdownMenuItem disabled={!selection.length} onClick={() => zoomToFit()}>Zoom to selection<DropdownMenuShortcut>⇧2</DropdownMenuShortcut></DropdownMenuItem>
        <DropdownMenuItem onClick={() => zoomTo(() => 1)}>Zoom to 100%<DropdownMenuShortcut>⇧0</DropdownMenuShortcut></DropdownMenuItem>
        <DropdownMenuItem onClick={() => setView({ x: 44, y: 44, scale: 1 })}>Reset pan and zoom</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => setPixelGrid((shown) => !shown)}>{pixelGrid ? 'Hide pixel grid' : 'Show pixel grid'}<DropdownMenuShortcut>{command}&apos;</DropdownMenuShortcut></DropdownMenuItem>
        <DropdownMenuCheckboxItem closeOnClick checked={snapToPixels} onCheckedChange={toggleSnapToPixels}>Snap to pixel grid<DropdownMenuShortcut>{mac ? '⇧⌘' : 'Ctrl+Shift+'}&apos;</DropdownMenuShortcut></DropdownMenuCheckboxItem>
        {([1, 2] as const).map((factor) => (
          <DropdownMenuCheckboxItem key={factor} closeOnClick checked={pixelPreview === factor} onCheckedChange={(on) => setPixelPreview(on ? factor : 0)}>
            Pixel preview {factor}x{factor === 1 && <DropdownMenuShortcut>{mac ? '⌃P' : 'Ctrl+Alt+P'}</DropdownMenuShortcut>}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  // The red-line distances shown while holding Alt, also announced for screen readers.
  const measurementText = (() => {
    if (!measuring || !selectedNode || drag) return '';
    const other = nodes.find((node) => node.id === hover && !chosen.has(node.id)) ?? (selectedNode.parentId ? byId.get(selectedNode.parentId) : undefined);
    if (!other) return '';
    const lines = measure(selectedNode, other);
    return lines.length ? `Distance to ${other.name}: ${lines.map((line) => `${line.axis === 'x' ? 'horizontal' : 'vertical'} ${line.distance}`).join(', ')}` : '';
  })();
  const screen = editingNode && (() => {
    const [a, b, c, d, e, f] = editingNode.matrix;
    const s = view.scale;
    return `matrix(${s * a}, ${s * b}, ${s * c}, ${s * d}, ${s * e + view.x}, ${s * f + view.y})`;
  })();

  return (
    <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-[#1b1c22]">
      {(surface.lost || renderMode === 'software') && (
        <div role="status" className="absolute left-1/2 top-3 z-10 flex -translate-x-1/2 items-center gap-2 rounded-md border border-border bg-popover px-2.5 py-1 text-xs text-popover-foreground shadow-md">
          {surface.lost ? 'Restoring the canvas…' : 'Drawing without the graphics card'}
          {!surface.lost && <Button type="button" variant="outline" size="xs" onClick={surface.retry}>Use it again</Button>}
        </div>
      )}
      <canvas
        key={generation}
        ref={canvas}
        data-render-mode={surface.lost ? 'lost' : renderMode}
        role="application"
        aria-label="Design canvas"
        aria-roledescription="design canvas"
        data-unsaved={pen ? 'a path you are drawing' : undefined}
        data-dragging={drag ? '' : undefined}
        tabIndex={0}
        className="absolute inset-0 size-full touch-none outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-primary"
        style={{ cursor: sampling || activeTool === 'comment' ? 'crosshair' : activeTool === 'pan' ? (drag ? 'grabbing' : 'grab') : cursor }}
        onPointerDown={begin}
        onPointerMove={(event) => {
          const last = point(event);
          const position = toScene(last, view);
          setDrag((active) => active ? { ...active, last, ...(active.trail ? { trail: [...active.trail, position] } : {}), shift: event.shiftKey, alt: active.mode === 'handle' ? event.altKey || active.alt : active.alt } : active);
          if (activeTool === 'pen') {
            setPenHover(position);
            if (drag?.mode === 'pen' && moved({ ...drag, last })) {
              // Dragging after placing an anchor makes it smooth with mirrored handles.
              setPen((path) => path && path.map((anchor, index) => index < path.length - 1 ? anchor : {
                ...anchor,
                handleOut: [round2(position.x), round2(position.y)],
                handleIn: [round2(2 * anchor.x - position.x), round2(2 * anchor.y - position.y)],
              }));
            }
          }
          setCursor(hoverCursor(position) ?? 'default');
          if (event.altKey !== measuring) setMeasuring(event.altKey);
          if (!drag && (activeTool === 'select' || activeTool === 'scale')) setHover(clickTarget(nodes, pick(position), event.metaKey || event.ctrlKey)?.id);
        }}
        onPointerLeave={() => setHover(undefined)}
        onPointerUp={end}
        onPointerCancel={() => setDrag(undefined)}
        onDoubleClick={(event) => {
          if (activeTool === 'pen' && pathEdit?.drawing) { setPathEdit({ id: pathEdit.id, anchor: pathEdit.anchor }); return; }
          if (activeTool === 'pen') {
            // The double-click's first press added an anchor at the same place; drop it and finish.
            finishPen(false, true);
            return;
          }
          if (busy || activeTool !== 'select') return;
          const position = toScene(point(event), view);
          const frameTitle = nodes.findLast((node) => {
            const named = node.kind === 'section' || (frameLike(node) && (!node.parentId || byId.get(node.parentId)?.kind === 'section'));
            if (!named) return false;
            const local = invert(node.matrix, position);
            return Boolean(local && local.x >= 0 && local.x <= Math.max(20, node.name.length * 11 / view.scale) && local.y <= 0 && local.y >= -20 / view.scale);
          });
          if (frameTitle) {
            onSelect([frameTitle.id]);
            cancelRename.current = false;
            setRenameValue(frameTitle.name);
            setRenaming(frameTitle.id);
            return;
          }
          if (pathNode && pathEdit) {
            // Double-click an anchor to switch it between corner and smooth, or the path to add an anchor.
            const local = invert(pathNode.matrix, position);
            const network = networkOf(pathNode);
            const path = anchorsOf(network);
            const reach = 6 / view.scale;
            if (!local) return;
            const anchor = path.findIndex((entry) => Math.hypot(entry.x - local.x, entry.y - local.y) <= reach);
            if (anchor >= 0) { commitPath(pathNode, toggleOnNetwork(network, anchor)); return; }
            const near = nearestOnNetwork(network, local);
            if (near && near.distance <= reach) {
              const { network: next, inserted } = insertOnNetwork(network, near);
              setPathEdit({ id: pathNode.id, anchor: inserted });
              commitPath(pathNode, next);
            }
            return;
          }
          const deep = pick(position);
          // Double-click inside a selected group selects the child under the pointer.
          const inside = enterGroup(nodes, selected, deep);
          if (inside) { onSelect([inside.id]); return; }
          const target = clickTarget(nodes, deep, false);
          if (target?.kind === 'text') {
            // Figma-style direct editing: double-clicking a text layer selects it and opens the field,
            // even when the layer was not selected in the Layers panel first.
            onSelect([target.id]);
            setEditing(target.id);
          }
          // Double-click a vector to edit its path.
          const vector = deep?.kind === 'vector' ? deep : target?.kind === 'vector' ? target : undefined;
          if (vector) { onSelect([vector.id]); setPathEdit({ id: vector.id }); }
        }}
      />
      {renameNode && (() => {
        const [a, b, c, d, e, f] = renameNode.matrix;
        const transform = `matrix(${view.scale * a}, ${view.scale * b}, ${view.scale * c}, ${view.scale * d}, ${view.scale * e + view.x}, ${view.scale * f + view.y}) translate(0, ${-20 / view.scale}px)`;
        return <input
          ref={renameInput}
          aria-label="Rename frame on canvas"
          data-frame-title-editor
          value={renameValue}
          maxLength={128}
          className="absolute left-0 top-0 z-20 rounded border border-primary bg-popover px-1 text-foreground shadow-sm outline-none"
          style={{ transform, transformOrigin: '0 0', width: `${Math.max(88, renameValue.length * 11 + 24) / view.scale}px`, height: `${20 / view.scale}px`, font: `${11 / view.scale}px system-ui` }}
          onChange={(event) => setRenameValue(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
            if (event.key === 'Escape') { event.preventDefault(); cancelRename.current = true; setRenaming(undefined); }
          }}
          onBlur={() => {
            if (cancelRename.current) { cancelRename.current = false; return; }
            const next = renameValue.trim();
            if (next && next !== renameNode.name) onTransform(renameNode, { name: next });
            setRenaming(undefined);
          }}
        />;
      })()}
      {boxCursor && (() => {
        const on = (at: Point) => ({ x: at.x * shownView.scale + shownView.x, y: at.y * shownView.scale + shownView.y });
        const [at, from] = [on(boxCursor.at), boxCursor.from && on(boxCursor.from)];
        const under = clickTarget(nodes, pick(boxCursor.at), false);
        return (
          <>
            {from && <div aria-hidden data-keyboard-box className="pointer-events-none absolute border border-pink-500 bg-pink-500/10"
              style={{ left: Math.min(at.x, from.x), top: Math.min(at.y, from.y), width: Math.abs(at.x - from.x), height: Math.abs(at.y - from.y) }} />}
            <svg aria-hidden data-keyboard-cursor viewBox="0 0 16 16" className="pointer-events-none absolute size-4 fill-pink-500 stroke-white" style={{ left: at.x, top: at.y }}><path d="M0 0L5 14L7.5 8.5L13 6Z" /></svg>
            <span role="status" className="sr-only">{from ? `${selection.length} ${selection.length === 1 ? 'layer' : 'layers'} in the box` : under ? `Over ${under.name}. Press Enter to select it.` : 'Keyboard box selection. Move with the arrow keys.'}</span>
          </>
        );
      })()}
      {editingNode && screen && onTextStyle && textSelection && textSelection.end > textSelection.start && (
        <div role="toolbar" aria-label="Selected text style" className="absolute left-0 top-0 z-10 flex items-center gap-0.5 rounded-md border border-border bg-card p-0.5 text-xs shadow-md"
          style={{ transform: `${screen} translate(0, -36px)`, transformOrigin: '0 0' }}
          // Keep the text field focused, and its selection, while a style is picked.
          onMouseDown={(event) => { if (!(event.target instanceof HTMLInputElement)) event.preventDefault(); }}>
          <button type="button" aria-label="Bold selection" title="Bold (⌘B)" className="rounded px-1.5 py-0.5 font-bold hover:bg-muted" onClick={toggleBold}>B</button>
          <button type="button" aria-label="Italic selection" title="Italic (⌘I)" className="rounded px-1.5 py-0.5 italic hover:bg-muted" onClick={toggleItalic}>I</button>
          <button type="button" aria-label="Underline selection" title="Underline (⌘U)" className="rounded px-1.5 py-0.5 underline hover:bg-muted" onClick={() => toggleDecoration('underline')}>U</button>
          <button type="button" aria-label="Strikethrough selection" title="Strikethrough (⌘⇧X)" className="rounded px-1.5 py-0.5 line-through hover:bg-muted" onClick={() => toggleDecoration('strikethrough')}>S</button>
          <input type="color" aria-label="Selection color" className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0"
            defaultValue={(selectionStyle(editingNode.textRanges ?? [], Array.from(editingNode.text ?? '').length, textSelection.start, textSelection.end, 'fill') ?? editingNode.fill ?? '#000000').slice(0, 7)}
            onChange={(event) => styleSelection({ fill: event.currentTarget.value })} />
          <input type="number" aria-label="Selection font size" min={1} max={1000} className="h-5 w-12 rounded border border-border bg-transparent px-1"
            placeholder={String(editingNode.fontSize ?? 16)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key !== 'Enter') return;
              const size = Number(event.currentTarget.value);
              if (size >= 1 && size <= 1000) styleSelection({ fontSize: size });
              editor.current?.focus();
            }} />
        </div>
      )}
      {editingNode && liveNode && screen && (
        <textarea
          ref={editor}
          dir="auto"
          aria-label="Edit text layer"
          autoFocus
          data-unsaved={liveText !== undefined && liveText !== (editingNode.text ?? '') ? 'text you are typing' : undefined}
          onSelect={() => { const chosen = readSelection(); setTextSelection(chosen && { start: chosen.start, end: chosen.end }); }}
          onInput={(event) => setLiveText(event.currentTarget.value)}
          data-live-styles={editingNode.textRanges?.length ? '' : undefined}
          defaultValue={editingNode.text ?? ''}
          maxLength={65_536}
          className={`absolute left-0 top-0 resize-none overflow-hidden border-0 bg-transparent p-0 outline-1 outline-[#9fb4ff] ${liveNode.textPath ? 'z-10 rounded bg-popover text-popover-foreground' : 'text-transparent'}`}
          style={{
            // The canvas paints the text underneath as it is typed; the field keeps only its caret and selection.
            // Half a pixel wider, like the painter's tolerance, so both break lines at the same words.
            width: liveNode.width + 0.5, height: liveNode.height + textOverflow(liveNode), transform: screen, transformOrigin: '0 0',
            whiteSpace: liveNode.textResize === 'autoWidth' ? 'pre' : 'pre-wrap', overflowWrap: 'anywhere', unicodeBidi: 'plaintext',
            caretColor: editingNode.fill?.slice(0, 7) || '#e8eaf2',
            // Text on a path is typed in a plain field under it, while the canvas shows it on the path.
            ...(liveNode.textPath ? { width: Math.max(160, liveNode.width), height: 28, whiteSpace: 'pre', caretColor: 'auto', transform: `${screen} translate(0px, ${liveNode.height + textOverflow(liveNode)}px)` } : {}),
            font: liveNode.textPath ? '14px system-ui' : fontFor(editingNode),
            lineHeight: liveNode.textPath ? '28px' : editingNode.lineHeight ? `${editingNode.lineHeight}px` : 1.2, textAlign: editingNode.textAlign ?? 'left', opacity: editingNode.alpha,
            letterSpacing: editingNode.letterSpacing ? `${editingNode.letterSpacing}px` : undefined,
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
            const primary = event.metaKey || event.ctrlKey;
            const key = event.key.toLowerCase();
            if (primary && onTextStyle && (['b', 'i', 'u'].includes(key) && !event.shiftKey || key === 'x' && event.shiftKey)) {
              event.preventDefault();
              if (key === 'b') toggleBold();
              else if (key === 'i') toggleItalic();
              else toggleDecoration(key === 'u' ? 'underline' : 'strikethrough');
              return;
            }
            if (event.key === 'Escape' || (event.key === 'Enter' && (event.metaKey || event.ctrlKey))) {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
          onBlur={(event) => {
            // Picking a style in the selection toolbar keeps editing.
            if (event.relatedTarget instanceof HTMLElement && event.relatedTarget.closest('[aria-label="Selected text style"]')) return;
            const text = event.currentTarget.value;
            setEditing(undefined);
            setLiveText(undefined);
            setTextSelection(undefined);
            if (text !== (editingNode.text ?? '')) onText(editingNode, text);
            canvas.current?.focus();
          }}
        />
      )}
      {overlay?.(shownView, size, pick)}
      {guides && onGuides && <Rulers view={shownView} size={size} guides={guides} disabled={busy} onChange={onGuides} />}
      {zoomSlot ? createPortal(zoomMenu, zoomSlot) : <div className={`absolute right-3 z-10 ${guides ? 'top-8' : 'top-3'} rounded-md border border-border bg-card`}>{zoomMenu}</div>}
      {spacePan && tool !== 'pan' && <span className="sr-only" aria-live="polite">Panning</span>}
      <span className="sr-only" aria-live="polite" data-measurements>{measurementText}</span>
      {sampling && <p role="status" className="pointer-events-none absolute left-1/2 top-8 z-10 -translate-x-1/2 rounded-md bg-card px-2 py-1 text-xs text-foreground shadow">Click a color to apply it · Esc to cancel</p>}
    </div>
  );
}
