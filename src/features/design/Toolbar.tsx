'use client';

import { ArrowUpRight, PenTool, ChevronDown, Circle, Hand, Hash, ImageIcon, MessageCircle, Minus, MousePointer2, Pencil, Scaling, Scissors, Square, SquareDashedTopSolid, Star, Triangle, Type, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { DesignTool } from './client';

export type ToolEntry = { name: string; value: DesignTool; key?: string; Icon: LucideIcon };
export type ToolFamilyDef = { label: string; tools: ToolEntry[] };

/**
 * Tool families of the floating toolbar, in the reference editor's order. Only tools VibeForge implements are listed. Polygon and star have no default shortcut in the reference editor.
 */
export const toolFamilies: ToolFamilyDef[] = [
  { label: 'Move tools', tools: [{ name: 'Move', value: 'select', key: 'V', Icon: MousePointer2 }, { name: 'Hand', value: 'pan', key: 'H', Icon: Hand }, { name: 'Scale', value: 'scale', key: 'K', Icon: Scaling }] },
  { label: 'Region tools', tools: [{ name: 'Frame', value: 'frame', key: 'F', Icon: Hash }, { name: 'Section', value: 'section', key: 'Shift+S', Icon: SquareDashedTopSolid }, { name: 'Slice', value: 'slice', key: 'S', Icon: Scissors }] },
  {
    label: 'Shape tools', tools: [
      { name: 'Rectangle', value: 'rectangle', key: 'R', Icon: Square }, { name: 'Line', value: 'line', key: 'L', Icon: Minus },
      { name: 'Arrow', value: 'arrow', key: 'Shift+L', Icon: ArrowUpRight }, { name: 'Ellipse', value: 'ellipse', key: 'O', Icon: Circle },
      { name: 'Polygon', value: 'polygon', Icon: Triangle }, { name: 'Star', value: 'star', Icon: Star },
      { name: 'Image', value: 'image', key: 'Shift+Mod+K', Icon: ImageIcon },
    ],
  },
  { label: 'Creation tools', tools: [{ name: 'Pen', value: 'pen', key: 'P', Icon: PenTool }, { name: 'Pencil', value: 'pencil', key: 'Shift+P', Icon: Pencil }] },
  { label: 'Text', tools: [{ name: 'Text', value: 'text', key: 'T', Icon: Type }] },
  { label: 'Comments', tools: [{ name: 'Comment', value: 'comment', key: 'C', Icon: MessageCircle }] },
];
/** `Mod` is Cmd on macOS and Ctrl elsewhere. */
const shownKey = (key?: string) => key?.replace('Mod', /Mac/.test(globalThis.navigator?.platform ?? '') ? 'Cmd' : 'Ctrl');

export const allTools = toolFamilies.flatMap((family) => family.tools);

/**
 * One toolbar slot: the family's current tool as a button, plus a menu of the family when it has more than one tool.
 * As in the reference editor, the slot shows the family's active tool, or the one used last.
 */
export function ToolFamily({ family, tool, onTool }: { family: ToolFamilyDef; tool: DesignTool; onTool: (tool: DesignTool) => void }) {
  const current = family.tools.find((entry) => entry.value === tool);
  const [last, setLast] = useState(family.tools[0]);
  if (current && current !== last) setLast(current);
  // Placing an image starts with choosing a file, so it stays in the menu; returning to Move is always one click.
  const shown = current ?? (last.value === 'image' || family.tools[0].value === 'select' ? family.tools[0] : last);
  const active = Boolean(current);
  return (
    <div className={`flex items-center rounded-lg ${active ? 'bg-primary text-primary-foreground' : ''}`}>
      <Button variant="ghost" size="icon-sm" type="button" title={shown.key ? `${shown.name} (${shown.key})` : shown.name} aria-label={shown.name}
        aria-keyshortcuts={shown.key} aria-pressed={tool === shown.value} onClick={() => onTool(shown.value)}
        className={active ? 'text-primary-foreground hover:bg-primary/80 hover:text-primary-foreground' : ''}><shown.Icon className="size-4" /></Button>
      {family.tools.length > 1 && (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" type="button" aria-label={family.label} title={family.label}
            className={`w-4 ${active ? 'text-primary-foreground hover:bg-primary/80 hover:text-primary-foreground' : ''}`} />}>
            <ChevronDown className="size-3" />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="min-w-44">
            {family.tools.map((entry) => (
              <DropdownMenuItem key={entry.value} onClick={() => onTool(entry.value)} aria-checked={tool === entry.value}>
                <entry.Icon className="size-4" />{entry.name}{entry.key && <DropdownMenuShortcut>{shownKey(entry.key)}</DropdownMenuShortcut>}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
