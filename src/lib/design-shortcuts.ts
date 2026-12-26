// Every keyboard action of the Design Studio editor, in one list: the Keyboard shortcuts dialog shows it, and
// design-shortcuts.test.ts checks it against the key handlers on both platforms. Commands and tools come from
// design-commands; the rest are handled by the page and the canvas.
import { commandLabels, shortcutLabel, type DesignCommand, type ShortcutTool } from './design-commands.ts';

export type Shortcut = {
  group: string; label: string; mac: string; other: string;
  /** When the action applies; without it, always in the editor. */
  when?: string;
  command?: DesignCommand; tool?: ShortcutTool;
};

const groups: [string, string | undefined, DesignCommand[]][] = [
  ['Edit', undefined, ['undo', 'redo', 'paste', 'placeImage', 'selectAll', 'selectInverse']],
  ['Edit', 'with a selection', ['copy', 'cut', 'pasteOver', 'pasteReplace', 'copyAsPng', 'duplicate', 'delete', 'rename', 'copyProperties', 'pasteProperties', 'deselect', 'selectParent', 'selectChild', 'selectNext', 'selectPrevious', 'selectMatching', 'swapFillStroke', 'toggleVisible', 'toggleLocked', 'flipHorizontal', 'flipVertical']],
  ['Arrange', 'with a selection', ['bringForward', 'sendBackward', 'bringToFront', 'sendToBack', 'group', 'ungroup', 'frameSelection', 'addAutoLayout', 'removeAutoLayout', 'alignLeft', 'alignHorizontalCenter', 'alignRight', 'alignTop', 'alignVerticalCenter', 'alignBottom']],
  ['Arrange', 'with three or more layers', ['distributeHorizontal', 'distributeVertical']],
  ['Shapes', 'with two or more layers', ['union', 'subtract', 'intersect', 'exclude']],
  ['Shapes', 'with a selection', ['flatten', 'outlineStroke', 'useAsMask']],
  ['Components', 'with a selection', ['createComponent', 'detachInstance']],
  ['Text', 'with text selected', ['fontSizeUp', 'fontSizeDown', 'fontWeightUp', 'fontWeightDown', 'letterSpacingUp', 'letterSpacingDown', 'lineHeightUp', 'lineHeightDown']],
];
const tools: [ShortcutTool, string, string, string][] = [
  ['select', 'Move', 'V', 'V'], ['pan', 'Hand', 'H', 'H'], ['scale', 'Scale', 'K', 'K'], ['frame', 'Frame', 'F', 'F'], ['section', 'Section', '⇧S', 'Shift+S'], ['slice', 'Slice', 'S', 'S'], ['rectangle', 'Rectangle', 'R', 'R'],
  ['line', 'Line', 'L', 'L'], ['arrow', 'Arrow', '⇧L', 'Shift+L'], ['ellipse', 'Ellipse', 'O', 'O'], ['pen', 'Pen', 'P', 'P'], ['pencil', 'Pencil', '⇧P', 'Shift+P'], ['text', 'Text', 'T', 'T'], ['comment', 'Comment', 'C', 'C'],
];

export const shortcuts: Shortcut[] = [
  ...tools.map(([tool, label, mac, other]) => ({ group: 'Tools', label, mac, other, tool })),
  { group: 'Tools', label: 'Pan while held', mac: 'Space', other: 'Space' },
  { group: 'Tools', label: 'Place a new layer', mac: 'Enter', other: 'Enter', when: 'while a drawing tool is chosen' },
  { group: 'Select', label: 'Keyboard box selection', mac: '⌥Space', other: 'Ctrl+Space' },
  { group: 'Select', label: 'Move its pointer', mac: '←→↑↓', other: '←→↑↓', when: 'while selecting with the keyboard; Shift moves faster' },
  { group: 'Select', label: 'Select under the pointer', mac: 'Enter', other: 'Enter', when: 'while selecting with the keyboard' },
  { group: 'Select', label: 'Draw a selection box', mac: '⌘ and arrows', other: 'Ctrl and arrows', when: 'while selecting with the keyboard; Shift draws faster' },
  { group: 'Select', label: 'Leave box selection', mac: 'Esc', other: 'Esc', when: 'while selecting with the keyboard' },
  { group: 'Tools', label: 'Pick a color', mac: 'I', other: 'I', when: 'with a selection' },
  { group: 'View', label: 'Zoom in', mac: '⌘+', other: 'Ctrl++' },
  { group: 'View', label: 'Zoom out', mac: '⌘-', other: 'Ctrl+-' },
  { group: 'View', label: 'Zoom to 100%', mac: '⇧0', other: 'Shift+0' },
  { group: 'View', label: 'Zoom to fit', mac: '⇧1', other: 'Shift+1' },
  { group: 'View', label: 'Zoom to the selection', mac: '⇧2', other: 'Shift+2' },
  { group: 'View', label: 'Pixel grid', mac: "⌘'", other: "Ctrl+'" },
  { group: 'View', label: 'Snap to pixel grid', mac: "⇧⌘'", other: "Shift+Ctrl+'" },
  { group: 'View', label: 'Pixel preview', mac: '⌃P', other: 'Alt+Ctrl+P' },
  { group: 'View', label: 'Layers', mac: '⌥1', other: 'Alt+1' },
  { group: 'View', label: 'Assets', mac: '⌥2', other: 'Alt+2' },
  { group: 'View', label: commandLabels.toggleDevMode, mac: '⇧D', other: 'Shift+D', command: 'toggleDevMode' },
  { group: 'View', label: 'Go to the toolbar', mac: 'F6', other: 'Ctrl+F6' },
  { group: 'View', label: commandLabels.toggleLayoutGrids, mac: shortcutLabel('toggleLayoutGrids', true)!, other: shortcutLabel('toggleLayoutGrids', false)!, command: 'toggleLayoutGrids' },
  { group: 'View', label: commandLabels.toggleOutlineMode, mac: shortcutLabel('toggleOutlineMode', true)!, other: shortcutLabel('toggleOutlineMode', false)!, command: 'toggleOutlineMode' },
  { group: 'View', label: 'Rulers', mac: '⇧R', other: 'Shift+R' },
  { group: 'View', label: 'Comments', mac: '⇧C', other: 'Shift+C' },
  { group: 'View', label: 'Panels', mac: '⌘\\', other: 'Ctrl+\\' },
  { group: 'View', label: 'Present prototype', mac: '⌥⌘Enter', other: 'Alt+Ctrl+Enter' },
  { group: 'View', label: 'Quick actions', mac: '⌘/', other: 'Ctrl+/' },
  { group: 'View', label: 'Keyboard shortcuts', mac: '⌃⇧?', other: 'Ctrl+Shift+?' },
  ...groups.flatMap(([group, when, commands]) => commands.map((command) => ({ group, label: commandLabels[command], mac: shortcutLabel(command, true)!, other: shortcutLabel(command, false)!, command, ...(when ? { when } : {}) }))),
  ...(['nudgeLeft', 'nudgeRight', 'nudgeUp', 'nudgeDown'] as const).map((command, index) => ({ group: 'Arrange', label: commandLabels[command], mac: '←→↑↓'[index], other: '←→↑↓'[index], command, when: 'with a selection; Shift moves 10' })),
  { group: 'Arrange', label: 'Move a copy', mac: '⌥ drag', other: 'Alt drag', when: 'while dragging layers' },
  { group: 'Edit', label: 'Opacity 10% to 100%', mac: '1 … 0', other: '1 … 0', when: 'with a selection; two digits for exact values' },
  { group: 'Shapes', label: 'Edit points', mac: 'Enter', other: 'Enter', when: 'with one vector' },
  { group: 'Shapes', label: 'Remove point', mac: '⌫', other: 'Delete', when: 'while drawing or editing points' },
  { group: 'Shapes', label: 'Branch off a point', mac: 'P, click it', other: 'P, click it', when: 'while editing points' },
  { group: 'Shapes', label: 'Finish path', mac: 'Enter', other: 'Enter', when: 'while drawing or editing points' },
  { group: 'Text', label: 'Bold', mac: '⌘B', other: 'Ctrl+B', when: 'while editing text' },
  { group: 'Text', label: 'Italic', mac: '⌘I', other: 'Ctrl+I', when: 'while editing text' },
  { group: 'Text', label: 'Underline', mac: '⌘U', other: 'Ctrl+U', when: 'while editing text' },
  { group: 'Text', label: 'Strikethrough', mac: '⇧⌘X', other: 'Shift+Ctrl+X', when: 'while editing text' },
  { group: 'Text', label: 'Finish editing', mac: 'Esc', other: 'Esc', when: 'while editing text' },
];
