// Pure Design Studio command logic: keyboard mapping and transaction planning.
// Shortcut choices follow the reference editor's documented defaults; exact
// reference behavior is tracked under FD-SHELL-0011 until observed natively.

export type CommandNode = {
  id: string;
  pageId: string;
  parentId?: string | null;
  kind: string;
  /** Set on a layer inside an instance. */
  mainId?: string;
  /** Auto layout of a frame, component or instance. */
  layout?: unknown;
  name: string;
  x: number;
  y: number;
  visible: boolean;
  locked: boolean;
  flipX: boolean;
  flipY: boolean;
};

export type DesignCommand =
  | 'undo' | 'redo' | 'delete' | 'duplicate' | 'rename'
  | 'bringForward' | 'sendBackward' | 'bringToFront' | 'sendToBack'
  | 'selectParent' | 'selectChild' | 'deselect'
  | 'toggleVisible' | 'toggleLocked' | 'flipHorizontal' | 'flipVertical'
  | 'nudgeLeft' | 'nudgeRight' | 'nudgeUp' | 'nudgeDown'
  | 'selectAll' | 'group' | 'ungroup' | 'frameSelection'
  | 'createComponent' | 'detachInstance' | 'resetOverrides' | 'addAutoLayout' | 'removeAutoLayout' | 'copyProperties' | 'pasteProperties' | AlignCommand
  | 'copy' | 'cut' | 'paste' | 'pasteOver' | 'pasteReplace' | 'copyAsPng' | 'placeImage' | 'selectInverse' | 'selectMatching' | 'selectNext' | 'selectPrevious' | 'swapFillStroke' | 'toggleDevMode' | TextStepCommand
  | BooleanCommand | 'flatten' | 'outlineStroke' | 'useAsMask' | 'combineAsVariants' | 'toggleLayoutGrids' | 'toggleOutlineMode';

/** Text property steps: [property, change per step]. */
export const textSteps = {
  fontSizeUp: ['fontSize', 1], fontSizeDown: ['fontSize', -1], fontWeightUp: ['fontWeight', 100], fontWeightDown: ['fontWeight', -100],
  letterSpacingUp: ['letterSpacing', 0.1], letterSpacingDown: ['letterSpacing', -0.1], lineHeightUp: ['lineHeight', 1], lineHeightDown: ['lineHeight', -1],
} as const;
export type TextStepCommand = keyof typeof textSteps;
export const isTextStep = (command: string): command is TextStepCommand => Object.hasOwn(textSteps, command);

type Lettered = { kind: string; fontSize?: number; fontWeight?: number; letterSpacing?: number; lineHeight?: number };
/** The patch of one text property step, or nothing at the end of its range. */
export function stepText(node: Lettered, command: TextStepCommand): Record<string, number> | undefined {
  if (node.kind !== 'text') return undefined;
  const [property, change] = textSteps[command];
  const size = node.fontSize ?? 16;
  const now = { fontSize: size, fontWeight: node.fontWeight ?? 400, letterSpacing: node.letterSpacing ?? 0, lineHeight: node.lineHeight ?? Math.round(size * 1.2) }[property];
  const [min, max] = { fontSize: [1, 1000], fontWeight: [100, 900], letterSpacing: [-100, 100], lineHeight: [1, 1000] }[property];
  const next = Math.min(max, Math.max(min, Math.round((now + change) * 100) / 100));
  return next === now ? undefined : { [property]: next };
}

export const booleanCommands = ['union', 'subtract', 'intersect', 'exclude'] as const;
export type BooleanCommand = (typeof booleanCommands)[number];
export const isBoolean = (command: string): command is BooleanCommand => (booleanCommands as readonly string[]).includes(command);

export const alignCommands = [
  'alignLeft', 'alignHorizontalCenter', 'alignRight', 'alignTop', 'alignVerticalCenter', 'alignBottom', 'distributeHorizontal', 'distributeVertical',
] as const;
export type AlignCommand = (typeof alignCommands)[number];
export const isAlign = (command: string): command is AlignCommand => (alignCommands as readonly string[]).includes(command);

export type ShortcutTool = 'select' | 'pan' | 'scale' | 'frame' | 'section' | 'slice' | 'pencil' | 'rectangle' | 'line' | 'arrow' | 'ellipse' | 'pen' | 'text' | 'comment';

type Key = { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean };

export const commandLabels: Record<DesignCommand, string> = {
  undo: 'Undo', redo: 'Redo', delete: 'Delete', duplicate: 'Duplicate', rename: 'Rename',
  bringForward: 'Bring forward', sendBackward: 'Send backward', bringToFront: 'Bring to front', sendToBack: 'Send to back',
  selectParent: 'Select parent', selectChild: 'Select first child', deselect: 'Deselect',
  toggleVisible: 'Show/Hide', toggleLocked: 'Lock/Unlock', flipHorizontal: 'Flip horizontal', flipVertical: 'Flip vertical',
  nudgeLeft: 'Nudge left', nudgeRight: 'Nudge right', nudgeUp: 'Nudge up', nudgeDown: 'Nudge down',
  selectAll: 'Select all', group: 'Group selection', ungroup: 'Ungroup', frameSelection: 'Frame selection',
  createComponent: 'Create component', detachInstance: 'Detach instance', resetOverrides: 'Reset all changes',
  addAutoLayout: 'Add auto layout', removeAutoLayout: 'Remove auto layout', copyProperties: 'Copy properties', pasteProperties: 'Paste properties', alignLeft: 'Align left', alignHorizontalCenter: 'Align horizontal centers', alignRight: 'Align right',
  alignTop: 'Align top', alignVerticalCenter: 'Align vertical centers', alignBottom: 'Align bottom',
  distributeHorizontal: 'Distribute horizontal spacing', distributeVertical: 'Distribute vertical spacing',
  union: 'Union selection', subtract: 'Subtract selection', intersect: 'Intersect selection', exclude: 'Exclude selection',
  flatten: 'Flatten', outlineStroke: 'Outline stroke', useAsMask: 'Use as mask', combineAsVariants: 'Combine as variants',
  toggleLayoutGrids: 'Layout grids',
  toggleOutlineMode: 'Outline mode',
  copy: 'Copy', cut: 'Cut', paste: 'Paste', pasteOver: 'Paste over selection', pasteReplace: 'Paste to replace', copyAsPng: 'Copy as PNG', placeImage: 'Place image',
  selectInverse: 'Select inverse', selectMatching: 'Select matching layers', selectNext: 'Select next sibling', selectPrevious: 'Select previous sibling',
  swapFillStroke: 'Swap fill and stroke', toggleDevMode: 'Dev Mode',
  fontSizeUp: 'Larger text', fontSizeDown: 'Smaller text', fontWeightUp: 'Bolder text', fontWeightDown: 'Lighter text',
  letterSpacingUp: 'More letter spacing', letterSpacingDown: 'Less letter spacing', lineHeightUp: 'Taller lines', lineHeightDown: 'Shorter lines',
};

export function shortcutLabel(command: DesignCommand, mac: boolean): string | undefined {
  const mod = mac ? '⌘' : 'Ctrl+';
  const shift = mac ? '⇧' : 'Shift+';
  const alt = mac ? '⌥' : 'Alt+';
  const labels: Partial<Record<DesignCommand, string>> = {
    undo: `${mod}Z`, redo: `${shift}${mod}Z`, delete: mac ? '⌫' : 'Delete', duplicate: `${mod}D`, rename: `${mod}R`,
    bringForward: `${mod}]`, sendBackward: `${mod}[`, bringToFront: `${alt}${mod}]`, sendToBack: `${alt}${mod}[`,
    selectParent: `${shift}Enter`, selectChild: 'Enter', deselect: 'Esc',
    toggleVisible: `${shift}${mod}H`, toggleLocked: `${shift}${mod}L`, flipHorizontal: `${shift}H`, flipVertical: `${shift}V`,
    selectAll: `${mod}A`, group: `${mod}G`, ungroup: `${shift}${mod}G`, frameSelection: `${alt}${mod}G`,
    copyProperties: `${alt}${mod}C`, pasteProperties: `${alt}${mod}V`,
    createComponent: `${alt}${mod}K`, detachInstance: `${alt}${mod}B`, addAutoLayout: `${shift}A`, removeAutoLayout: `${alt}${shift}A`, alignLeft: `${alt}A`, alignHorizontalCenter: `${alt}H`, alignRight: `${alt}D`,
    alignTop: `${alt}W`, alignVerticalCenter: `${alt}V`, alignBottom: `${alt}S`,
    distributeHorizontal: `${alt}${shift}H`, distributeVertical: `${alt}${shift}V`,
    union: `${alt}${shift}U`, subtract: `${alt}${shift}S`, intersect: `${alt}${shift}I`, exclude: `${alt}${shift}E`,
    flatten: `${mod}E`, outlineStroke: `${alt}${mod}O`, useAsMask: mac ? '⌃⌘M' : 'Ctrl+Alt+M',
    toggleLayoutGrids: mac ? '⌃G' : 'Ctrl+Shift+4',
    toggleOutlineMode: mac ? '⌃⇧O' : 'Ctrl+Shift+O',
    copy: `${mod}C`, cut: `${mod}X`, paste: `${mod}V`, pasteOver: `${shift}${mod}V`, pasteReplace: `${shift}${mod}R`, copyAsPng: `${shift}${mod}C`, placeImage: `${shift}${mod}K`,
    selectInverse: `${shift}${mod}A`, selectMatching: `${alt}${mod}A`, selectNext: 'Tab', selectPrevious: `${shift}Tab`, swapFillStroke: `${shift}X`, toggleDevMode: `${shift}D`,
    fontSizeUp: `${shift}${mod}>`, fontSizeDown: `${shift}${mod}<`, fontWeightUp: `${alt}${mod}>`, fontWeightDown: `${alt}${mod}<`,
    letterSpacingUp: `${alt}>`, letterSpacingDown: `${alt}<`, lineHeightUp: `${alt}${shift}>`, lineHeightDown: `${alt}${shift}<`,
  };
  return labels[command];
}

/** Map a key event to an editor command. `mac` selects Cmd versus Ctrl as the primary modifier. */
export function commandForKey(event: Key, mac: boolean): { command: DesignCommand; amount?: number } | undefined {
  const primary = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if ((key === 'o' || event.code === 'KeyO') && event.shiftKey && event.ctrlKey && !event.metaKey && !event.altKey) return { command: 'toggleOutlineMode' };
  // Use as mask: Ctrl+Cmd+M on macOS, Ctrl+Alt+M elsewhere.
  if ((key === 'm' || event.code === 'KeyM') && !event.shiftKey && (mac ? event.metaKey && event.ctrlKey && !event.altKey : event.ctrlKey && event.altKey && !event.metaKey)) return { command: 'useAsMask' };
  // Show or hide layout grids: Ctrl+G on macOS, Ctrl+Shift+4 elsewhere.
  if (mac ? event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && (key === 'g' || event.code === 'KeyG')
    : event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey && (event.code === 'Digit4' || key === '4' || key === '$')) return { command: 'toggleLayoutGrids' };
  // Text steps use the < and > keys, whichever character the modifiers make of them.
  const angle = event.code === 'Period' || key === '>' ? 'Up' : event.code === 'Comma' || key === '<' ? 'Down' : undefined;
  if (angle && (primary ? event.shiftKey !== event.altKey : event.altKey && !event.metaKey && !event.ctrlKey)) {
    return { command: `${primary ? (event.shiftKey ? 'fontSize' : 'fontWeight') : event.shiftKey ? 'lineHeight' : 'letterSpacing'}${angle}` as TextStepCommand };
  }
  if (primary) {
    if (!event.altKey) {
      const clip: Record<string, DesignCommand> = event.shiftKey ? { c: 'copyAsPng', v: 'pasteOver', r: 'pasteReplace', k: 'placeImage', a: 'selectInverse' } : { c: 'copy', x: 'cut', v: 'paste' };
      const command = clip[key];
      if (command) return { command };
    }
    if ((key === 'a' || event.code === 'KeyA') && event.altKey && !event.shiftKey) return { command: 'selectMatching' };
    if (key === 'z') return { command: event.shiftKey ? 'redo' : 'undo' };
    if (key === 'y' && !mac) return { command: 'redo' };
    if (key === 'd' && !event.shiftKey) return { command: 'duplicate' };
    if (key === 'r' && !event.shiftKey) return { command: 'rename' };
    if (key === 'h' && event.shiftKey) return { command: 'toggleVisible' };
    if (key === 'l' && event.shiftKey) return { command: 'toggleLocked' };
    if (key === 'a' && !event.shiftKey && !event.altKey) return { command: 'selectAll' };
    if ((key === 'e' || event.code === 'KeyE') && !event.shiftKey && !event.altKey) return { command: 'flatten' };
    if ((key === 'o' || event.code === 'KeyO') && event.altKey && !event.shiftKey) return { command: 'outlineStroke' };
    if ((key === 'g' || event.code === 'KeyG') && event.altKey && !event.shiftKey) return { command: 'frameSelection' };
    // Option composes characters on macOS, so these match the physical key.
    if ((key === 'k' || event.code === 'KeyK') && event.altKey && !event.shiftKey) return { command: 'createComponent' };
    if ((key === 'b' || event.code === 'KeyB') && event.altKey && !event.shiftKey) return { command: 'detachInstance' };
    if ((key === 'c' || event.code === 'KeyC') && event.altKey && !event.shiftKey) return { command: 'copyProperties' };
    if ((key === 'v' || event.code === 'KeyV') && event.altKey && !event.shiftKey) return { command: 'pasteProperties' };
    if (key === 'g' && !event.altKey) return { command: event.shiftKey ? 'ungroup' : 'group' };
    // Bracket keys report their shifted glyphs on some layouts, so match the physical key too.
    if (key === ']' || event.code === 'BracketRight') return { command: event.altKey ? 'bringToFront' : 'bringForward' };
    if (key === '[' || event.code === 'BracketLeft') return { command: event.altKey ? 'sendToBack' : 'sendBackward' };
    return undefined;
  }
  if (event.altKey && !event.metaKey && !event.ctrlKey) {
    // Option produces composed characters on macOS, so alignment matches the physical key.
    const letter = event.code?.startsWith('Key') ? event.code.slice(3).toLowerCase() : key;
    if (event.shiftKey) {
      return ({
        h: { command: 'distributeHorizontal' }, v: { command: 'distributeVertical' }, a: { command: 'removeAutoLayout' },
        u: { command: 'union' }, s: { command: 'subtract' }, i: { command: 'intersect' }, e: { command: 'exclude' },
      } as const)[letter as 'h'];
    }
    return ({
      a: { command: 'alignLeft' }, h: { command: 'alignHorizontalCenter' }, d: { command: 'alignRight' },
      w: { command: 'alignTop' }, v: { command: 'alignVerticalCenter' }, s: { command: 'alignBottom' },
    } as const)[letter as 'a'];
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return undefined;
  const amount = event.shiftKey ? 10 : 1;
  switch (key) {
    case 'ArrowLeft': return { command: 'nudgeLeft', amount };
    case 'ArrowRight': return { command: 'nudgeRight', amount };
    case 'ArrowUp': return { command: 'nudgeUp', amount };
    case 'ArrowDown': return { command: 'nudgeDown', amount };
    case 'Delete': case 'Backspace': return { command: 'delete' };
    case 'Escape': return { command: 'deselect' };
    case 'Tab': return { command: event.shiftKey ? 'selectPrevious' : 'selectNext' };
    case 'x': return event.shiftKey ? { command: 'swapFillStroke' } : undefined;
    case 'd': return event.shiftKey ? { command: 'toggleDevMode' } : undefined;
    case 'Enter': return { command: event.shiftKey ? 'selectParent' : 'selectChild' };
    case 'h': return event.shiftKey ? { command: 'flipHorizontal' } : undefined;
    case 'a': return event.shiftKey ? { command: 'addAutoLayout' } : undefined;
    case 'v': return event.shiftKey ? { command: 'flipVertical' } : undefined;
    default: return undefined;
  }
}

export function toolForKey(event: Key): ShortcutTool | undefined {
  if (event.metaKey || event.ctrlKey || event.altKey) return undefined;
  // Shift+L draws an arrow and Shift+S a section, as in the reference editor.
  if (event.shiftKey) return ({ l: 'arrow', s: 'section', p: 'pencil' } as const)[event.key.toLowerCase() as 'l'];
  return ({ v: 'select', h: 'pan', k: 'scale', s: 'slice', f: 'frame', a: 'frame', r: 'rectangle', l: 'line', o: 'ellipse', p: 'pen', t: 'text', c: 'comment' } as const)[
    event.key.toLowerCase() as 'v'
  ];
}

export type Plan = {
  operations?: Record<string, unknown>[];
  /** Selection after success; `null` clears it, `undefined` keeps it. */
  select?: string | null;
  /** Ask the UI to start renaming this layer. */
  rename?: string;
};

/** Siblings of a node in paint order (scene order is a depth-first paint order). */
export function siblingsOf(nodes: CommandNode[], node: CommandNode): CommandNode[] {
  return nodes.filter((candidate) => candidate.pageId === node.pageId && (candidate.parentId ?? null) === (node.parentId ?? null));
}

export function planCommand(
  command: DesignCommand,
  nodes: CommandNode[],
  selectedId: string | undefined,
  options: { amount?: number; newId?: string } = {},
): Plan | undefined {
  const node = nodes.find((candidate) => candidate.id === selectedId);
  if (command === 'deselect') return node?.parentId ? { select: node.parentId } : { select: null };
  if (!node) return undefined;
  const parent = nodes.find((candidate) => candidate.id === node.parentId);
  const relative = { x: node.x - (parent?.x ?? 0), y: node.y - (parent?.y ?? 0) };
  const amount = options.amount ?? 1;
  const update = (patch: Record<string, unknown>) => ({ operations: [{ type: 'updateNode', id: node.id, patch }] });
  // An instance's layers follow its main component: they cannot be removed, copied or reordered on their own.
  const structural = ['delete', 'duplicate', 'bringForward', 'sendBackward', 'bringToFront', 'sendToBack'];
  if (node.mainId && structural.includes(command)) return undefined;
  switch (command) {
    case 'createComponent': return node.kind === 'frame' && !node.mainId ? { operations: [{ type: 'createComponent', id: node.id }], select: node.id } : undefined;
    case 'detachInstance': return node.kind === 'instance' && !node.mainId ? { operations: [{ type: 'detachInstance', id: node.id }], select: node.id } : undefined;
    case 'resetOverrides': return node.kind === 'instance' || node.mainId ? { operations: [{ type: 'resetOverrides', id: node.id }] } : undefined;
    case 'removeAutoLayout': return node.layout ? update({ layout: null, horizontalSizing: 'fixed', verticalSizing: 'fixed' }) : undefined;
    case 'selectParent': return node.parentId ? { select: node.parentId } : undefined;
    case 'selectChild': {
      const child = nodes.find((candidate) => candidate.parentId === node.id);
      return child ? { select: child.id } : undefined;
    }
    case 'rename': return { rename: node.id };
    case 'toggleVisible': return update({ visible: !node.visible });
    case 'toggleLocked': return update({ locked: !node.locked });
    case 'flipHorizontal': return node.locked || node.kind === 'group' ? undefined : update({ flipX: !node.flipX });
    case 'flipVertical': return node.locked || node.kind === 'group' ? undefined : update({ flipY: !node.flipY });
    case 'nudgeLeft': return node.locked ? undefined : update({ x: relative.x - amount });
    case 'nudgeRight': return node.locked ? undefined : update({ x: relative.x + amount });
    case 'nudgeUp': return node.locked ? undefined : update({ y: relative.y - amount });
    case 'nudgeDown': return node.locked ? undefined : update({ y: relative.y + amount });
    case 'delete': return node.locked ? undefined : { operations: [{ type: 'removeNode', id: node.id }], select: node.parentId ?? null };
    case 'duplicate': {
      if (!options.newId) return undefined;
      return { operations: [{ type: 'duplicateNode', id: node.id, newId: options.newId, offsetX: 0, offsetY: 0 }], select: options.newId };
    }
    case 'bringForward': case 'sendBackward': case 'bringToFront': case 'sendToBack': {
      const siblings = siblingsOf(nodes, node);
      const index = siblings.findIndex((candidate) => candidate.id === node.id);
      const last = siblings.length - 1;
      const target = { bringForward: Math.min(last, index + 1), sendBackward: Math.max(0, index - 1), bringToFront: last, sendToBack: 0 }[command];
      if (target === index) return undefined;
      return { operations: [{ type: 'moveNode', id: node.id, pageId: node.pageId, parentId: node.parentId ?? null, index: target }] };
    }
    default: return undefined;
  }
}

/** Move a layer to the top level of another page, keeping its absolute position. */
export function planMoveToPage(nodes: CommandNode[], id: string, pageId: string): Plan | undefined {
  const node = nodes.find((candidate) => candidate.id === id);
  if (!node || node.pageId === pageId) return undefined;
  return {
    operations: [
      { type: 'moveNode', id, pageId, parentId: null },
      { type: 'updateNode', id, patch: { x: node.x, y: node.y } },
    ],
    select: null,
  };
}

/**
 * Commands that apply in the current context, for Quick actions: what the selection's kinds, count and the history
 * allow. Each command still validates itself when it runs.
 */
export function availableCommands(selected: Pick<CommandNode, 'kind' | 'layout' | 'parentId'>[], history: { canUndo: boolean; canRedo: boolean }): DesignCommand[] {
  const count = selected.length;
  const all = Object.keys(commandLabels) as DesignCommand[];
  return all.filter((command) => {
    if (command === 'undo') return history.canUndo;
    if (command === 'redo') return history.canRedo;
    if (['selectAll', 'toggleLayoutGrids', 'toggleOutlineMode', 'selectInverse', 'paste', 'placeImage', 'toggleDevMode'].includes(command)) return true;
    if (!count) return false;
    if (isTextStep(command)) return selected.some((node) => node.kind === 'text');
    if (command === 'ungroup') return selected.some((node) => node.kind === 'group');
    if (command === 'detachInstance' || command === 'resetOverrides') return selected.some((node) => node.kind === 'instance');
    if (command === 'removeAutoLayout') return selected.some((node) => Boolean(node.layout));
    if (command === 'selectChild') return selected.some((node) => ['frame', 'group', 'component', 'instance', 'section', 'boolean', 'componentSet'].includes(node.kind));
    if (command === 'selectParent') return selected.some((node) => Boolean(node.parentId));
    if (command === 'distributeHorizontal' || command === 'distributeVertical') return count >= 3;
    if (isAlign(command)) return count >= 2 || selected.some((node) => Boolean(node.parentId));
    if (isBoolean(command)) return count >= 2;
    if (command === 'combineAsVariants') return count >= 2 && selected.every((node) => node.kind === 'component');
    if (command === 'outlineStroke') return selected.some((node) => ['line', 'vector', 'rectangle', 'ellipse', 'polygon', 'star', 'arrow'].includes(node.kind));
    return true;
  });
}
