// Copy and paste of layer properties, and batch rename, for Design Studio. Pure functions shared by the editor and tests.

type Styled = {
  kind: string; closed?: boolean;
  fill?: string | null; gradient?: unknown; assetId?: string; stroke?: string | null; strokeWidth: number;
  strokeAlign?: string; strokeJoin?: string; strokeCap?: string; dash?: number[]; opacity: number; blendMode?: string; blur?: number;
  shadows?: { inner?: boolean }[]; cornerRadius: number; cornerRadii?: number[] | null;
  fontFamily?: string; fontSize?: number; fontWeight?: number; lineHeight?: number; letterSpacing?: number; paragraphSpacing?: number; textAlign?: string;
};

/** The appearance of a layer, as patch values; absent properties are copied as their cleared or default value. */
export type CopiedProperties = Record<string, unknown> & { sourceKind: string };

export function copyProperties(node: Styled): CopiedProperties {
  return {
    sourceKind: node.kind,
    fill: node.fill ?? null, gradient: node.gradient ?? null, assetId: node.assetId ?? null,
    stroke: node.stroke ?? null, strokeWidth: node.strokeWidth, strokeAlign: node.strokeAlign ?? 'center',
    strokeJoin: node.strokeJoin ?? null, strokeCap: node.strokeCap ?? null, dash: node.dash ?? [],
    opacity: node.opacity, blendMode: node.blendMode ?? 'normal', blur: node.blur ?? 0, shadows: node.shadows ?? [],
    cornerRadius: node.cornerRadius, cornerRadii: node.cornerRadii ?? null,
    ...(node.kind === 'text' ? {
      fontFamily: node.fontFamily ?? null, fontSize: node.fontSize ?? null, fontWeight: node.fontWeight ?? null, lineHeight: node.lineHeight ?? null,
      letterSpacing: node.letterSpacing ?? 0, paragraphSpacing: node.paragraphSpacing ?? 0, textAlign: node.textAlign ?? null,
    } : {}),
  };
}

const rounded = new Set(['frame', 'rectangle', 'component', 'instance']);
const imageFilled = new Set(['frame', 'component', 'instance', 'section', 'rectangle', 'ellipse', 'polygon', 'star', 'vector']);
const textKeys = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'paragraphSpacing', 'textAlign'];

/**
 * The patch that pastes copied properties onto a layer: only what that kind of layer can carry, as the reference
 * editor does (a text style reaches text only, a corner radius reaches frames and rectangles only).
 */
export function pasteProperties(copied: CopiedProperties, target: { kind: string; closed?: boolean; mainId?: string }): Record<string, unknown> {
  const { kind } = target;
  if (kind === 'group') return { opacity: copied.opacity, blendMode: copied.blendMode };
  const patch: Record<string, unknown> = { opacity: copied.opacity, blendMode: copied.blendMode, blur: copied.blur };
  if (kind === 'text') {
    patch.fill = copied.fill;
    if (copied.sourceKind === 'text') for (const key of textKeys) patch[key] = copied[key];
    return patch;
  }
  const shadows = (copied.shadows as { inner?: boolean }[]) ?? [];
  Object.assign(patch, {
    stroke: copied.stroke, strokeWidth: copied.strokeWidth, strokeJoin: copied.strokeJoin, strokeCap: copied.strokeCap, dash: copied.dash,
    shadows: kind === 'line' ? shadows.filter((shadow) => !shadow.inner) : shadows,
  });
  if (kind === 'line') return patch;
  patch.strokeAlign = copied.strokeAlign;
  patch.fill = copied.fill;
  patch.gradient = copied.gradient;
  patch.assetId = imageFilled.has(kind) && (kind !== 'vector' || target.closed) ? copied.assetId : null;
  if (rounded.has(kind)) { patch.cornerRadius = copied.cornerRadius; patch.cornerRadii = copied.cornerRadii; }
  return patch;
}

/**
 * Batch rename, as the reference editor's: `renameTo` may use `$&` for the current name, `$n` for a number counting
 * up from `start` and `$N` for one counting down. With `match`, only that text inside each name is replaced.
 * Names keep 1 to 128 characters; an empty result keeps the old name.
 */
export function batchRename(names: string[], options: { renameTo: string; match?: string; start?: number }): string[] {
  const start = options.start ?? 1;
  return names.map((name, index) => {
    const replacement = options.renameTo
      .replaceAll('$&', name)
      .replaceAll('$n', String(start + index))
      .replaceAll('$N', String(start + names.length - 1 - index));
    const next = (options.match ? name.split(options.match).join(replacement) : replacement).trim().slice(0, 128).trim();
    return next || name;
  });
}
