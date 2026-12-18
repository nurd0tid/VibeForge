import { designEdit, type DesignLocation, type DesignNode, type DesignOperation, type DesignPatch, type DesignView } from './client';
import { richLayout, textHeight } from './paint';

/** Properties that change the size a text layer's text takes. */
const TEXT_SIZE_KEYS = ['text', 'textRanges', 'fontSize', 'fontWeight', 'fontFamily', 'lineHeight', 'letterSpacing', 'paragraphSpacing', 'textCase', 'textResize', 'maxLines', 'width'] as const;

let context: CanvasRenderingContext2D | null | undefined;
const measuring = () => (context === undefined ? (context = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')) : context);

/**
 * The box a text layer needs under its resize mode, after a patch: auto width fits the widest line and the lines,
 * auto height keeps the width and fits the wrapped lines, as the painter lays them out.
 * Returns the width and height to add to the patch, or nothing for a fixed box or a patch that changes no text metric.
 */
export function fitText(node: DesignNode, patch: DesignPatch): Partial<Pick<DesignNode, 'width' | 'height'>> {
  if (node.kind !== 'text') return {};
  const next = { ...node, ...patch } as DesignNode & { textResize?: string | null };
  const mode = next.textResize;
  if (!mode || !TEXT_SIZE_KEYS.some((key) => key in patch)) return {};
  const context = measuring();
  if (!context) return {};
  const height = textHeight(context, next);
  const out: Partial<Pick<DesignNode, 'width' | 'height'>> = {};
  if (Math.abs(height - node.height) > 0.01 || 'height' in patch) out.height = Math.round(height * 100) / 100;
  if (mode === 'autoWidth') {
    const width = Math.max(1, Math.ceil(Math.max(0, ...richLayout(context, next).map((line) => line.width)) * 100) / 100);
    if (Math.abs(width - node.width) > 0.01) out.width = width;
  }
  return out;
}

/** How far a text layer reaches outside its box: its lines below it, or letters standing on a path around it. */
export function textOverflow(node: DesignNode) {
  if (node.textPath) return Math.max(node.fontSize ?? 16, ...(node.textRanges ?? []).map((range) => range.fontSize ?? 0)) * 1.2;
  const context = node.kind === 'text' ? measuring() : null;
  return context ? Math.max(0, textHeight(context, node) - node.height) : 0;
}

const changed = (before: DesignNode | undefined, after: DesignNode) => !before || TEXT_SIZE_KEYS.some((key) => before[key] !== after[key] && JSON.stringify(before[key]) !== JSON.stringify(after[key]));

/**
 * Measure again every text layer whose metrics or width an edit changed, directly or through layout, variables,
 * styles or components. Untouched layers keep their saved boxes, even where this machine's fonts would differ.
 */
export function refitText(before: DesignView, after: DesignView): DesignOperation[] {
  const known = new Map(before.scene.nodes.map((node) => [node.id, node]));
  const due = after.scene.nodes.filter((node) => node.kind === 'text' && node.textResize && changed(known.get(node.id), node)).flatMap((node) => {
    const box = fitText(node, { width: node.width });
    // Layout owns a dimension that fills its container.
    if (node.verticalSizing === 'fill') delete box.height;
    if (node.horizontalSizing === 'fill') delete box.width;
    if (box.height !== undefined && Math.abs(box.height - node.height) <= 0.05) delete box.height;
    if (box.width !== undefined && Math.abs(box.width - node.width) <= 0.05) delete box.width;
    return Object.keys(box).length ? [{ node, operation: { type: 'updateNode' as const, id: node.id, patch: box } }] : [];
  });
  // Main components first: their instances follow them, and only what still differs gets its own size.
  const mains = due.filter(({ node }) => !node.mainId);
  return (mains.length ? mains : due).map(({ operation }) => operation);
}

/** Save an edit, then the new boxes of text that follows its content, as one undo step. */
export async function applyDesign(previous: DesignView, location: DesignLocation, operations: DesignOperation[]): Promise<DesignView> {
  const byId = new Map(previous.scene.nodes.map((node) => [node.id, node]));
  // As in the reference: a new width (or Fill container) fixes the width and lets the height follow the wrapped
  // text; a new height fixes the box.
  const planned = operations.map((operation): DesignOperation => {
    if (operation.type !== 'updateNode') return operation;
    const { patch } = operation;
    const text = byId.get(operation.id);
    if (!text?.textResize || TEXT_SIZE_KEYS.some((key) => key !== 'width' && key in patch)) return operation;
    const resized = (key: 'width' | 'height') => patch[key] !== undefined && Math.abs(patch[key] - text[key]) > 0.01;
    if (resized('height') || patch.verticalSizing === 'fill') return { ...operation, patch: { ...patch, textResize: null } };
    return text.textResize === 'autoWidth' && (resized('width') || patch.horizontalSizing === 'fill')
      ? { ...operation, patch: { ...patch, textResize: 'autoHeight' } } : operation;
  });
  let view = await designEdit(previous, { action: 'apply', location, id: previous.id, revision: previous.document.revision, operations: planned });
  // A taller line of text can resize its container and that its siblings, so measure until it settles.
  for (let round = 0; round < 6; round++) {
    const boxes = refitText(previous, view).slice(0, 100);
    if (!boxes.length) break;
    view = await designEdit(view, { action: 'apply', location, id: view.id, revision: view.document.revision, operations: boxes, amend: true });
  }
  return view;
}
