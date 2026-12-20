'use client';

import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalSpaceAround, AlignStartHorizontal,
  AlignJustify, AlignStartVertical, AlignVerticalSpaceAround, Blend, CaseSensitive, ChevronDown, Eye, EyeOff, FlipHorizontal2, FlipVertical2, Lock, Minus,
  ArrowDown, ArrowRight, Component, Grid3x3, Diamond, Plus, RotateCw, Scan, SquareRoundCorner, Star, TextAlignCenter, TextAlignEnd, TextAlignStart, Unlink, Undo2, Unlock,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { AlignCommand } from '@/lib/design-commands';
import { cornersOf } from '@/lib/design-corners';
import { followEdit } from '@/lib/design-text-ranges';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { FillStack, ImageCropFields, StylePicker, type StyleActions } from './Fills';
import { blendModes, type AutoLayout, type BlendMode, type DesignNode, type DesignPatch, type Gradient, type GradientKind, type Shadow, type Sizing, type StrokeAlign, type StrokeCap, type StrokeJoin, type TextAlign } from './client';

export const inputStyle = 'h-8 min-w-0 rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary';
export const sectionStyle = 'space-y-2 border-b border-border px-3 py-3';
const fieldStyle = 'flex h-7 min-w-0 items-center gap-1.5 rounded-md border border-transparent bg-muted/60 px-1.5 text-xs text-muted-foreground hover:border-border focus-within:border-primary';

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="text-[11px] font-semibold text-foreground">{children}</h3>;
}

/**
 * A compact numeric field with a short prefix, as in the reference inspector. It commits on blur or Enter,
 * reverts on Escape, and reverts invalid input.
 */
export function NumberInput({ label, prefix, value, min, max, step = 'any', suffix, onCommit }: {
  label: string; prefix: ReactNode; value: number; min?: number; max?: number; step?: number | 'any'; suffix?: string; onCommit: (value: number) => void;
}) {
  const shown = Math.round(value * 100) / 100;
  return (
    <label className={fieldStyle} title={label}>
      <span aria-hidden className="flex w-3.5 shrink-0 justify-center text-[11px]">{prefix}</span>
      <input className="h-full min-w-0 flex-1 bg-transparent text-xs tabular-nums text-foreground outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" aria-label={label} type="number" step={step} min={min} max={max} defaultValue={shown}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') { event.currentTarget.value = String(shown); event.currentTarget.blur(); }
        }}
        onBlur={(event) => {
          const next = event.currentTarget.valueAsNumber;
          const valid = Number.isFinite(next) && (min === undefined || next >= min) && (max === undefined || next <= max);
          if (valid && next !== shown) onCommit(next);
          else if (!valid) event.currentTarget.value = String(shown);
        }} />
      {suffix && <span aria-hidden className="shrink-0 text-[11px]">{suffix}</span>}
    </label>
  );
}

/** A numeric field that may be empty: clearing it removes the value (such as a minimum width). */
function OptionalNumberInput({ label, prefix, value, min, max, onCommit }: {
  label: string; prefix: ReactNode; value?: number; min?: number; max?: number; onCommit: (value: number | null) => void;
}) {
  const shown = value === undefined ? '' : String(Math.round(value * 100) / 100);
  return (
    <label className={fieldStyle} title={label}>
      <span aria-hidden className="flex shrink-0 justify-center text-[11px]">{prefix}</span>
      <input key={shown} className="h-full min-w-0 flex-1 bg-transparent text-xs tabular-nums text-foreground outline-none placeholder:text-muted-foreground [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
        aria-label={label} type="number" step="any" min={min} max={max} defaultValue={shown} placeholder="–"
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') { event.currentTarget.value = shown; event.currentTarget.blur(); }
        }}
        onBlur={(event) => {
          const raw = event.currentTarget.value.trim();
          if (!raw) { if (value !== undefined) onCommit(null); return; }
          const next = event.currentTarget.valueAsNumber;
          const valid = Number.isFinite(next) && (min === undefined || next >= min) && (max === undefined || next <= max);
          if (valid && next !== value) onCommit(next);
          else if (!valid) event.currentTarget.value = shown;
        }} />
    </label>
  );
}

/** A compact menu of named choices, as the reference inspector's dropdowns. */
function ChoiceMenu<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void }) {
  const current = options.find(([option]) => option === value)?.[1] ?? value;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<button type="button" aria-label={`${label}: ${current}`} title={label}
        className="flex h-7 min-w-0 items-center justify-between gap-1 rounded-md border border-transparent bg-muted/60 px-1.5 text-xs text-foreground outline-none hover:border-border focus-visible:border-primary" />}>
        <span className="truncate">{current}</span><ChevronDown className="size-3 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-72 min-w-36 overflow-y-auto">
        {options.map(([option, name]) => <DropdownMenuItem key={option} onClick={() => { if (option !== value) onChange(option); }}>{name}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const blendNames: Record<BlendMode, string> = {
  normal: 'Normal', darken: 'Darken', multiply: 'Multiply', colorBurn: 'Color burn', lighten: 'Lighten', screen: 'Screen', colorDodge: 'Color dodge',
  overlay: 'Overlay', softLight: 'Soft light', hardLight: 'Hard light', difference: 'Difference', exclusion: 'Exclusion', hue: 'Hue',
  saturation: 'Saturation', color: 'Color', luminosity: 'Luminosity',
};
const gradientNames: Record<GradientKind, string> = { linear: 'Linear gradient', radial: 'Radial gradient', angular: 'Angular gradient', diamond: 'Diamond gradient' };

export function ColorInput({ label, value, fallback, emptyLabel = 'None', onAlpha, onCommit, onClear }: {
  label: string; value?: string | null; fallback: string; emptyLabel?: string; onCommit: (value: string) => void; onClear?: () => void;
  /** False hides the opacity field, for colors without alpha such as the page background. */
  onAlpha?: false;
}) {
  const color = value?.slice(0, 7) || fallback;
  // #RRGGBBAA keeps its alpha when the color changes; the percentage edits the alpha alone.
  const alphaHex = value && value.length === 9 ? value.slice(7) : '';
  const alpha = alphaHex ? Math.round((parseInt(alphaHex, 16) / 255) * 100) : 100;
  const withAlpha = (base: string, percent: number) => percent >= 100 ? base : base + Math.round((percent / 100) * 255).toString(16).padStart(2, '0');
  return (
    <div className="flex items-center gap-1">
      <div className={`${fieldStyle} flex-1`}>
        <input type="color" aria-label={label} className="size-4 shrink-0 cursor-pointer rounded-sm border-0 bg-transparent p-0" defaultValue={color}
          onBlur={(event) => { if (event.currentTarget.value !== (value?.slice(0, 7) ?? '')) onCommit(event.currentTarget.value + alphaHex); }} />
        {/* The hex value is editable as in the reference: six hex digits, with or without #. */}
        <input key={value ?? ''} aria-label={`${label} hex`} spellCheck={false} maxLength={7} placeholder={emptyLabel}
          className="h-full min-w-0 flex-1 bg-transparent font-mono text-xs uppercase text-foreground outline-none placeholder:normal-case placeholder:text-foreground"
          defaultValue={value ? value.slice(1, 7).toUpperCase() : ''}
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.currentTarget.value = value ? value.slice(1, 7).toUpperCase() : ''; event.currentTarget.blur(); } }}
          onBlur={(event) => {
            const typed = event.currentTarget.value.trim().replace(/^#/, '');
            const hex = /^[\da-f]{3}$/i.test(typed) ? [...typed].map((digit) => digit + digit).join('') : typed;
            if (/^[\da-f]{6}$/i.test(hex) && `#${hex.toLowerCase()}` !== value?.slice(0, 7).toLowerCase()) onCommit(`#${hex.toLowerCase()}${alphaHex}`);
            else event.currentTarget.value = value ? value.slice(1, 7).toUpperCase() : '';
          }} />
      </div>
      {value && onAlpha !== false && (
        <label className={`${fieldStyle} w-16 shrink-0`} title={`${label} opacity`}>
          <input key={value} className="h-full min-w-0 flex-1 bg-transparent text-xs tabular-nums text-foreground outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
            aria-label={`${label} opacity %`} type="number" min={0} max={100} step={1} defaultValue={alpha}
            onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
            onBlur={(event) => {
              const next = event.currentTarget.valueAsNumber;
              if (Number.isFinite(next) && next >= 0 && next <= 100 && Math.round(next) !== alpha) onCommit(withAlpha(value.slice(0, 7), Math.round(next)));
              else event.currentTarget.value = String(alpha);
            }} />
          <span aria-hidden className="text-[11px]">%</span>
        </label>
      )}
      {value && onClear && <Button type="button" variant="ghost" size="icon-xs" onClick={onClear} aria-label={`Remove ${label.toLowerCase()}`} title={`Remove ${label.toLowerCase()}`}><Minus className="size-3.5" /></Button>}
    </div>
  );
}

/** The fill's paint type, chosen from a menu as in the reference's fill picker. */
function FillTypeMenu({ node, onSolid, onGradient, onPickImage }: { node: DesignNode; onSolid: () => void; onGradient: (kind: GradientKind) => void; onPickImage?: () => void }) {
  const current = node.assetId ? 'Image' : node.gradient ? gradientNames[node.gradient.kind ?? 'linear'] : 'Solid';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<button type="button" aria-label={`Fill type: ${current}`} title="Fill type"
        className="flex h-6 items-center gap-0.5 rounded px-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground" />}>
        {current}<ChevronDown className="size-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        <DropdownMenuItem onClick={onSolid}>Solid</DropdownMenuItem>
        {(Object.keys(gradientNames) as GradientKind[]).map((kind) => <DropdownMenuItem key={kind} onClick={() => onGradient(kind)}>{gradientNames[kind]}</DropdownMenuItem>)}
        {onPickImage && <DropdownMenuItem onClick={onPickImage}>Image…</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Linear gradient: its angle and ordered color stops, each with an opacity and a position. */
export function GradientEditor({ gradient, onChange }: { gradient: Gradient; onChange: (gradient: Gradient) => void }) {
  const setStop = (index: number, patch: Partial<Gradient['stops'][number]>) => {
    const stops = gradient.stops.map((stop, at) => at === index ? { ...stop, ...patch } : stop).sort((left, right) => left.position - right.position);
    onChange({ ...gradient, stops });
  };
  return (
    <div className="space-y-1.5" role="group" aria-label={gradientNames[gradient.kind ?? 'linear']}>
      <div className="flex items-center gap-1">
        <NumberInput label="Gradient angle" prefix={<RotateCw className="size-3" />} suffix="°" value={gradient.angle} min={-360} max={360} onCommit={(angle) => onChange({ ...gradient, angle })} />
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Add gradient stop" title="Add gradient stop" disabled={gradient.stops.length >= 16}
          onClick={() => {
            const last = gradient.stops.at(-1)!;
            onChange({ ...gradient, stops: [...gradient.stops.map((stop) => ({ ...stop })), { color: last.color, position: 1 }].sort((a, b) => a.position - b.position) });
          }}><Plus className="size-3.5" /></Button>
      </div>
      {gradient.kind && gradient.kind !== 'linear' && (
        <div className="grid grid-cols-2 gap-1">
          {(['X', 'Y'] as const).map((axis, at) => (
            <NumberInput key={axis} label={`Gradient center ${axis} %`} prefix={`C${axis.toLowerCase()}`} suffix="%" value={(gradient.center ?? [0.5, 0.5])[at] * 100} min={-1000} max={1000}
              onCommit={(value) => onChange({ ...gradient, center: (gradient.center ?? [0.5, 0.5]).map((entry, index) => index === at ? Math.round(value * 10) / 1000 : entry) as [number, number] })} />
          ))}
          {gradient.kind !== 'angular' && (['width', 'height'] as const).map((axis, at) => (
            <NumberInput key={axis} label={`Gradient radius ${axis} %`} prefix={`R${axis[0]}`} suffix="%" value={(gradient.radius ?? [0.5, 0.5])[at] * 100} min={0.1} max={10000}
              onCommit={(value) => onChange({ ...gradient, radius: (gradient.radius ?? [0.5, 0.5]).map((entry, index) => index === at ? Math.round(value * 10) / 1000 : entry) as [number, number] })} />
          ))}
        </div>
      )}
      {gradient.stops.map((stop, index) => (
        <div key={index} className="flex items-center gap-1">
          <div className="w-16 shrink-0">
            <NumberInput label={`Stop ${index + 1} position %`} prefix="@" value={stop.position * 100} min={0} max={100} step={1} onCommit={(value) => setStop(index, { position: Math.round(value) / 100 })} />
          </div>
          <div className="min-w-0 flex-1">
            <ColorInput label={`Stop ${index + 1} color`} value={stop.color} fallback="#000000" onCommit={(color) => setStop(index, { color })}
              onClear={gradient.stops.length > 2 ? () => onChange({ ...gradient, stops: gradient.stops.filter((_, at) => at !== index) }) : undefined} />
          </div>
        </div>
      ))}
    </div>
  );
}

const weightNames = new Map([[100, 'Thin'], [200, 'Extra Light'], [300, 'Light'], [400, 'Regular'], [500, 'Medium'], [600, 'Semi Bold'], [700, 'Bold'], [800, 'Extra Bold'], [900, 'Black']]);

const kindLabels: Record<DesignNode['kind'], string> = {
  frame: 'Frame', section: 'Section', slice: 'Slice', group: 'Group', rectangle: 'Rectangle', line: 'Line', ellipse: 'Ellipse', polygon: 'Polygon', star: 'Star', vector: 'Vector', text: 'Text',
  component: 'Main component', instance: 'Instance', boolean: 'Boolean group', componentSet: 'Variant set',
};

/** Font families offered in the font menu, shown when installed on this computer. */
const fontCandidates = [
  'Inter', 'Roboto', 'Open Sans', 'Lato', 'Montserrat', 'Poppins', 'Noto Sans', 'SF Pro Display', 'SF Pro Text', 'Helvetica Neue', 'Helvetica', 'Arial',
  'Avenir Next', 'Avenir', 'Futura', 'Gill Sans', 'Segoe UI', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Ubuntu', 'DejaVu Sans', 'Georgia', 'Palatino',
  'Times New Roman', 'Courier New', 'Menlo', 'Monaco', 'Consolas',
];
let installedFonts: Set<string> | undefined;
/** Whether a font family renders differently from the generic fallbacks, which means it is installed. */
export function fontInstalled(family: string): boolean {
  if (typeof document === 'undefined') return false;
  if (!installedFonts) installedFonts = new Set();
  if (installedFonts.has(family)) return true;
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return false;
  const sample = 'mmmmmmmmmmlliWW@#0123';
  const widths = (font: string) => ['monospace', 'serif', 'sans-serif'].map((fallback) => {
    context.font = `72px ${font ? `"${font}", ` : ''}${fallback}`;
    return context.measureText(sample).width;
  });
  const base = widths('');
  const found = widths(family).some((width, index) => width !== base[index]);
  if (found) installedFonts.add(family);
  return found;
}

/** Instance and component actions, shown above the layer's properties. */
export type ComponentActions = {
  /** The main component of an instance, or of the instance containing this layer. */
  mainName?: string;
  onGoToMain?: () => void;
  onReset?: () => void;
  onDetach?: () => void;
  onCreateComponent?: () => void;
};

export function Inspector({ node, parent, live, update, onPickImage, onRestoreImage, component, exportSlot, styles }: {
  styles?: StyleActions;
  node: DesignNode; parent?: DesignNode; live: boolean; update: (patch: DesignPatch) => void;
  /** The Export section, shown last. */
  exportSlot?: ReactNode;
  /** Choose an image file and set it as this layer's image fill. */
  onPickImage?: () => void;
  /** The image file of this layer's fill is missing or damaged: choose the same file to put it back. */
  onRestoreImage?: () => void;
  component?: ComponentActions;
}) {
  const rounded = ['frame', 'rectangle', 'component', 'instance', 'polygon', 'star'].includes(node.kind);
  const frameLike = node.kind === 'frame' || node.kind === 'component' || node.kind === 'instance';
  const inLayout = Boolean(parent?.layout);
  // A group's bounds follow its children; it has no paint, rotation or flip of its own.
  const group = node.kind === 'group';
  const line = node.kind === 'line';
  // A slice marks an export area: it has a place and a size, and no paint.
  const slice = node.kind === 'slice';
  const kindLabel = line && node.endArrow ? 'Arrow' : kindLabels[node.kind];
  return (
    <fieldset disabled={!live} className="min-w-0">
      <legend className="sr-only">Layer properties</legend>
      <div className={sectionStyle}>
        <div className="flex items-center justify-between gap-2">
          <SectionTitle>{kindLabel}</SectionTitle>
          <div className="flex gap-0.5" role="group" aria-label="Layer state">
            <Button type="button" variant="ghost" size="icon-xs" aria-pressed={!node.visible} aria-label={node.visible ? 'Hide layer' : 'Show layer'} title={node.visible ? 'Hide layer' : 'Show layer'} onClick={() => update({ visible: !node.visible })}>
              {node.visible ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
            </Button>
            <Button type="button" variant="ghost" size="icon-xs" aria-pressed={node.locked} aria-label={node.locked ? 'Unlock layer' : 'Lock layer'} title={node.locked ? 'Unlock layer' : 'Lock layer'} onClick={() => update({ locked: !node.locked })}>
              {node.locked ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
            </Button>
          </div>
        </div>
        <input className="h-7 w-full min-w-0 rounded-md border border-transparent bg-muted/60 px-1.5 text-xs text-foreground outline-none hover:border-border focus:border-primary" aria-label="Layer name" defaultValue={node.name} maxLength={128} onBlur={(event) => {
          const name = event.currentTarget.value.trim();
          if (name && name !== node.name) update({ name });
          else event.currentTarget.value = node.name;
        }} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
      </div>
      {component && (component.mainName || component.onCreateComponent) && (
        <div className={sectionStyle} aria-label="Component">
          {component.mainName ? (
            <>
              <div className="flex items-center gap-1.5 text-xs">
                {node.kind === 'component' ? <Component className="size-3.5 text-violet-600 dark:text-violet-400" aria-hidden /> : <Diamond className="size-3.5 text-violet-600 dark:text-violet-400" aria-hidden />}
                <span className="min-w-0 flex-1 truncate text-violet-700 dark:text-violet-300">{node.kind === 'component' ? 'Main component' : component.mainName}</span>
                {node.overrides?.length ? <span className="text-[11px] text-muted-foreground" title={node.overrides.join(', ')}>{node.overrides.length} override{node.overrides.length > 1 ? 's' : ''}</span> : null}
              </div>
              <div className="flex flex-wrap gap-1">
                {component.onGoToMain && <Button type="button" variant="outline" size="xs" onClick={component.onGoToMain}>Go to main component</Button>}
                {component.onReset && <Button type="button" variant="outline" size="xs" onClick={component.onReset}><Undo2 className="size-3" />Reset all changes</Button>}
                {component.onDetach && <Button type="button" variant="outline" size="xs" onClick={component.onDetach}><Unlink className="size-3" />Detach instance</Button>}
              </div>
            </>
          ) : component.onCreateComponent && (
            <Button type="button" variant="outline" size="xs" onClick={component.onCreateComponent}><Component className="size-3" />Create component</Button>
          )}
        </div>
      )}
      <fieldset disabled={!live || node.locked} className="min-w-0">
        <legend className="sr-only">Geometry</legend>
        <div className={sectionStyle}>
          <SectionTitle>Position</SectionTitle>
          <div className="grid grid-cols-2 gap-1.5">
            <NumberInput label="X" prefix="X" value={node.x - (parent?.x ?? 0)} onCommit={(x) => update({ x })} />
            <NumberInput label="Y" prefix="Y" value={node.y - (parent?.y ?? 0)} onCommit={(y) => update({ y })} />
            {!group && <NumberInput label="Rotation" prefix={<RotateCw className="size-3" />} suffix="°" value={node.rotation} min={-360} max={360} onCommit={(rotation) => update({ rotation })} />}
            {!group && (
              <div className="flex items-center gap-0.5">
                <Button type="button" variant="ghost" size="icon-xs" aria-pressed={node.flipX} aria-label="Flip horizontal" title="Flip horizontal" onClick={() => update({ flipX: !node.flipX })}><FlipHorizontal2 className="size-3.5" /></Button>
                <Button type="button" variant="ghost" size="icon-xs" aria-pressed={node.flipY} aria-label="Flip vertical" title="Flip vertical" onClick={() => update({ flipY: !node.flipY })}><FlipVertical2 className="size-3.5" /></Button>
              </div>
            )}
          </div>
        </div>
        <div className={sectionStyle}>
          <SectionTitle>Layout</SectionTitle>
          {group ? (
            <p className="text-xs text-muted-foreground">{Math.round(node.width * 100) / 100} × {Math.round(node.height * 100) / 100} · size follows the grouped layers</p>
          ) : line ? (
            <NumberInput label="Length" prefix="L" value={node.width} min={0.01} onCommit={(width) => update({ width })} />
          ) : (
            <div className="grid grid-cols-2 gap-1.5">
              <NumberInput label="Width" prefix="W" value={node.width} min={0.01} onCommit={(width) => update({ width, ...(node.lockAspectRatio && node.width ? { height: Math.round(node.height * width / node.width * 100) / 100 } : {}) })} />
              <NumberInput label="Height" prefix="H" value={node.height} min={0.01} onCommit={(height) => update({ height, ...(node.lockAspectRatio && node.height ? { width: Math.round(node.width * height / node.height * 100) / 100 } : {}) })} />
              <label className="col-span-2 flex items-center gap-2 text-xs text-muted-foreground">
                <input type="checkbox" aria-label="Lock aspect ratio" checked={Boolean(node.lockAspectRatio)} onChange={(event) => update({ lockAspectRatio: event.currentTarget.checked })} />
                Lock aspect ratio
              </label>
              {(node.layout || inLayout) && node.kind !== 'vector' && node.kind !== 'section' && (['horizontal', 'vertical'] as const).map((axis) => (
                <SizingMenu key={axis} axis={axis} value={axis === 'horizontal' ? node.horizontalSizing : node.verticalSizing}
                  hug={Boolean(node.layout)} fill={inLayout} onChange={(sizing) => update(axis === 'horizontal' ? { horizontalSizing: sizing } : { verticalSizing: sizing })} />
              ))}
            </div>
          )}
          {(node.layout || inLayout) && !['vector', 'line', 'group', 'section'].includes(node.kind) && (
            <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Size limits">
              <OptionalNumberInput label="Min width" prefix="W≥" value={node.minWidth} min={0.01} onCommit={(minWidth) => update({ minWidth })} />
              <OptionalNumberInput label="Max width" prefix="W≤" value={node.maxWidth} min={0.01} onCommit={(maxWidth) => update({ maxWidth })} />
              <OptionalNumberInput label="Min height" prefix="H≥" value={node.minHeight} min={0.01} onCommit={(minHeight) => update({ minHeight })} />
              <OptionalNumberInput label="Max height" prefix="H≤" value={node.maxHeight} min={0.01} onCommit={(maxHeight) => update({ maxHeight })} />
            </div>
          )}
          {inLayout && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" aria-label="Absolute position" checked={node.layoutAbsolute}
                onChange={(event) => update({ layoutAbsolute: event.currentTarget.checked, ...(event.currentTarget.checked ? { horizontalSizing: node.horizontalSizing === 'fill' ? 'fixed' : node.horizontalSizing, verticalSizing: node.verticalSizing === 'fill' ? 'fixed' : node.verticalSizing } : {}) })} />
              Absolute position (ignore auto layout)
            </label>
          )}
          {frameLike && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" aria-label="Clip content" checked={node.clipsContent} onChange={(event) => update({ clipsContent: event.currentTarget.checked })} />
              Clip content
            </label>
          )}
        </div>
        {frameLike && <AutoLayoutSection node={node} update={update} />}
      </fieldset>
      {slice && <p className="border-b border-border px-3 py-3 text-xs text-muted-foreground">A slice exports what lies inside it. It is not part of the design.</p>}
      {!slice && <div className={sectionStyle}>
        <SectionTitle>Appearance</SectionTitle>
        <div className="grid grid-cols-2 gap-1.5">
          <NumberInput label="Opacity %" prefix={<Blend className="size-3" />} suffix="%" value={node.opacity * 100} min={0} max={100} step={1} onCommit={(value) => update({ opacity: value / 100 })} />
          {!group && <ChoiceMenu label="Blend mode" value={node.blendMode ?? 'normal'} options={blendModes.map((mode) => [mode, blendNames[mode]] as const)} onChange={(blendMode) => update({ blendMode })} />}
          {rounded && !node.cornerRadii && (
            <div className="flex min-w-0 items-center gap-0.5">
              <div className="min-w-0 flex-1"><NumberInput label="Corner radius" prefix={<SquareRoundCorner className="size-3" />} value={node.cornerRadius} min={0} onCommit={(cornerRadius) => update({ cornerRadius })} /></div>
              <Button type="button" variant="ghost" size="icon-xs" aria-label="Independent corners" title="Independent corners" onClick={() => update({ cornerRadii: cornersOf(node) })}><Scan className="size-3.5" /></Button>
            </div>
          )}
          {(node.kind === 'polygon' || node.kind === 'star') && (
            <NumberInput label="Point count" prefix="#" value={node.pointCount ?? (node.kind === 'star' ? 5 : 3)} min={3} max={60} step={1}
              onCommit={(pointCount) => update({ pointCount: Math.round(pointCount) })} />
          )}
          {node.kind === 'star' && (
            <NumberInput label="Star ratio %" prefix={<Star className="size-3" />} suffix="%" value={(node.innerRadius ?? 0.382) * 100} min={1} max={100} step={0.1}
              onCommit={(value) => update({ innerRadius: Math.round(value * 10) / 1000 })} />
          )}
        </div>
        {rounded && node.cornerRadii && (
          <div role="group" aria-label="Independent corners" className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              Corner radius
              <Button type="button" variant="ghost" size="icon-xs" aria-pressed aria-label="One radius for all corners" title="One radius for all corners" onClick={() => update({ cornerRadius: Math.max(...node.cornerRadii!) })}><Scan className="size-3.5" /></Button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {([0, 1, 3, 2] as const).map((corner) => (
                <NumberInput key={corner} label={`${['Top left', 'Top right', 'Bottom right', 'Bottom left'][corner]} radius`} prefix={['↖', '↗', '↘', '↙'][corner]} value={node.cornerRadii![corner]} min={0}
                  onCommit={(radius) => update({ cornerRadii: node.cornerRadii!.map((value, index) => (index === corner ? radius : value)) as [number, number, number, number] })} />
              ))}
            </div>
          </div>
        )}
      </div>}
      {!group && !line && !slice && <div className={sectionStyle}>
        <div className="flex items-center justify-between">
          <SectionTitle>Fill</SectionTitle>
          {node.kind !== 'text' && (
            <FillTypeMenu node={node} onPickImage={onPickImage && (node.kind !== 'vector' || node.closed) ? onPickImage : undefined}
              onSolid={() => update({ assetId: null, gradient: null })}
              onGradient={(kind) => update({ assetId: null, gradient: node.gradient
                ? { ...node.gradient, kind: kind === 'linear' ? undefined : kind }
                : { ...(kind === 'linear' ? {} : { kind }), angle: kind === 'linear' ? 90 : 0, stops: [{ color: (node.fill ?? '#859aff').slice(0, 7), position: 0 }, { color: `${(node.fill ?? '#859aff').slice(0, 7)}00`, position: 1 }] } })} />
          )}
        </div>
        {node.kind !== 'text' && <FillStack node={node} update={update} />}
        {node.assetId && (
          <div className="flex flex-wrap items-center gap-1 text-xs">
            <span className={`truncate ${onRestoreImage ? 'w-full' : 'flex-1'} ${onRestoreImage ? 'text-destructive' : 'text-muted-foreground'}`} title={node.assetId}>{onRestoreImage ? 'Image missing' : 'Image · fill'}</span>
            {onRestoreImage && <Button type="button" variant="outline" size="xs" title="Choose the original file to bring this image back wherever it is used" onClick={onRestoreImage}>Restore…</Button>}
            <Button type="button" variant="outline" size="xs" onClick={onPickImage}>Replace…</Button>
            <Button type="button" variant="ghost" size="icon-xs" aria-label="Remove image fill" title="Remove image fill" onClick={() => update({ assetId: null })}><Minus className="size-3.5" /></Button>
          </div>
        )}
        {node.assetId && <ImageCropFields node={node} update={update} />}
        {node.gradient
          ? <GradientEditor key={JSON.stringify(node.gradient)} gradient={node.gradient} onChange={(gradient) => update({ gradient })} />
          : <ColorInput label="Fill" value={node.fill} fallback="#e8eaf2" onCommit={(fill) => update({ fill })} onClear={() => update({ fill: null })} />}
        {styles && <StylePicker type="paint" node={node} actions={styles} update={update} />}
        {node.kind === 'vector' && (
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" aria-label="Closed path" checked={node.closed} onChange={(event) => update({ closed: event.currentTarget.checked })} />
            Closed path (fills inside)
          </label>
        )}
      </div>}
      {node.kind !== 'text' && !group && !slice && (
        <div className={sectionStyle}>
          <SectionTitle>Stroke</SectionTitle>
          <ColorInput label="Stroke" value={node.stroke} fallback="#ffffff"
            onCommit={(stroke) => update(node.strokeWidth > 0 ? { stroke } : { stroke, strokeWidth: 1 })}
            onClear={() => update({ stroke: null, strokeWidth: 0 })} />
          {node.stroke && <NumberInput label="Stroke width" prefix={<AlignJustify className="size-3" />} value={node.strokeWidth} min={0} max={1000} onCommit={(strokeWidth) => update({ strokeWidth })} />}
          {node.stroke && (
            <div className="grid grid-cols-2 gap-1.5">
              {!line && (node.kind !== 'vector' || node.closed) && (
                <ChoiceMenu<StrokeAlign> label="Stroke position" value={node.strokeAlign ?? 'center'} options={[['inside', 'Inside'], ['center', 'Center'], ['outside', 'Outside']]}
                  onChange={(strokeAlign) => update({ strokeAlign })} />
              )}
              {node.kind !== 'ellipse' && (
                <ChoiceMenu<StrokeJoin> label="Stroke join" value={node.strokeJoin ?? (line ? 'miter' : 'round')} options={[['miter', 'Miter join'], ['round', 'Round join'], ['bevel', 'Bevel join']]}
                  onChange={(strokeJoin) => update({ strokeJoin })} />
              )}
              {(line || (node.kind === 'vector' && !node.closed) || Boolean(node.dash?.length)) && (
                <ChoiceMenu<StrokeCap> label="Stroke cap" value={node.strokeCap ?? (line || node.dash?.length ? 'none' : 'round')} options={[['none', 'No cap'], ['round', 'Round cap'], ['square', 'Square cap']]}
                  onChange={(strokeCap) => update({ strokeCap })} />
              )}
            </div>
          )}
          {node.stroke && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" aria-label="Dashed stroke" checked={Boolean(node.dash?.length)}
                onChange={(event) => update({ dash: event.currentTarget.checked ? [Math.max(2, node.strokeWidth * 2), Math.max(2, node.strokeWidth * 2)] : [] })} />
              Dashed
            </label>
          )}
          {node.stroke && node.dash?.length ? (
            <div className="grid grid-cols-2 gap-1.5">
              <NumberInput label="Dash length" prefix="D" value={node.dash[0]} min={0.01} max={1000} onCommit={(dash) => update({ dash: [dash, node.dash?.[1] ?? dash] })} />
              <NumberInput label="Dash gap" prefix="G" value={node.dash[1] ?? node.dash[0]} min={0.01} max={1000} onCommit={(gap) => update({ dash: [node.dash?.[0] ?? gap, gap] })} />
            </div>
          ) : null}
          {line && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" aria-label="End arrow" checked={node.endArrow} onChange={(event) => update({ endArrow: event.currentTarget.checked })} />
              Arrow at end
            </label>
          )}
        </div>
      )}
      {!group && !slice && node.kind !== 'text' && (
        <div className={sectionStyle}>
          <div className="flex items-center justify-between">
            <SectionTitle>Effects</SectionTitle>
            {/* As in the reference, + adds a drop shadow; its type menu turns it into an inner shadow or a layer blur. */}
            <Button type="button" variant="ghost" size="icon-xs" aria-label="Add drop shadow" title="Add effect" disabled={(node.shadows?.length ?? 0) >= 8}
              onClick={() => update({ shadows: [...(node.shadows ?? []), { x: 0, y: 4, blur: 4, color: '#00000040' }] })}><Plus className="size-3.5" /></Button>
          </div>
          {(node.blur ?? 0) > 0 && (
            <div role="group" aria-label="Layer blur" className="flex items-center gap-1 rounded-md border border-border p-1.5">
              <span className="flex-1 text-[11px] text-muted-foreground">Layer blur</span>
              <div className="w-20"><NumberInput label="Layer blur radius" prefix="B" value={node.blur} min={0} max={1000} onCommit={(blur) => update({ blur })} /></div>
              <Button type="button" variant="ghost" size="icon-xs" aria-label="Remove layer blur" title="Remove layer blur" onClick={() => update({ blur: 0 })}><Minus className="size-3.5" /></Button>
            </div>
          )}
          {(node.backgroundBlur ?? 0) > 0 && (
            <div role="group" aria-label="Background blur" className="flex items-center gap-1 rounded-md border border-border p-1.5">
              <span className="flex-1 text-[11px] text-muted-foreground">Background blur</span>
              <div className="w-20"><NumberInput label="Background blur radius" prefix="B" value={node.backgroundBlur ?? 0} min={0} max={1000} onCommit={(backgroundBlur) => update({ backgroundBlur })} /></div>
              <Button type="button" variant="ghost" size="icon-xs" aria-label="Remove background blur" title="Remove background blur" onClick={() => update({ backgroundBlur: 0 })}><Minus className="size-3.5" /></Button>
            </div>
          )}
          {(node.shadows ?? []).map((shadow, index) => {
            const set = (patch: Partial<Shadow>) => update({ shadows: (node.shadows ?? []).map((entry, at) => at === index ? { ...entry, ...patch } : entry) });
            return (
              <div key={`${index}:${JSON.stringify(shadow)}`} role="group" aria-label={`${shadow.inner ? 'Inner' : 'Drop'} shadow ${index + 1}`} className="space-y-1.5 rounded-md border border-border p-1.5">
                <div className="flex items-center justify-between gap-1 text-[11px] text-muted-foreground">
                  <ChoiceMenu label={`Shadow ${index + 1} type`} value={shadow.inner ? 'inner' : 'drop'}
                    options={[['drop', 'Drop shadow'], ...(line ? [] : [['inner', 'Inner shadow'] as const]), ...((node.blur ?? 0) > 0 ? [] : [['blur', 'Layer blur'] as const]),
                      ...(line || (node.backgroundBlur ?? 0) > 0 ? [] : [['background', 'Background blur'] as const])]}
                    onChange={(type) => type === 'blur'
                      ? update({ shadows: (node.shadows ?? []).filter((_, at) => at !== index), blur: Math.max(1, shadow.blur) })
                      : type === 'background'
                        ? update({ shadows: (node.shadows ?? []).filter((_, at) => at !== index), backgroundBlur: Math.max(1, shadow.blur) })
                        : set({ inner: type === 'inner' ? true : undefined })} />
                  <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove ${shadow.inner ? 'inner' : 'drop'} shadow ${index + 1}`} title="Remove effect"
                    onClick={() => update({ shadows: (node.shadows ?? []).filter((_, at) => at !== index) })}><Minus className="size-3.5" /></Button>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <NumberInput label={`Shadow ${index + 1} X`} prefix="X" value={shadow.x} onCommit={(x) => set({ x })} />
                  <NumberInput label={`Shadow ${index + 1} Y`} prefix="Y" value={shadow.y} onCommit={(y) => set({ y })} />
                  <NumberInput label={`Shadow ${index + 1} blur`} prefix="B" value={shadow.blur} min={0} max={1000} onCommit={(blur) => set({ blur })} />
                  <NumberInput label={`Shadow ${index + 1} spread`} prefix="S" value={shadow.spread ?? 0} min={-1000} max={1000} onCommit={(spread) => set({ spread: spread || undefined })} />
                </div>
                <ColorInput label={`Shadow ${index + 1} color`} value={shadow.color} fallback="#000000" onCommit={(color) => set({ color })} />
              </div>
            );
          })}
        </div>
      )}
      {node.kind === 'text' && (
        <div className={sectionStyle}>
          <SectionTitle>Typography</SectionTitle>
          {styles && <StylePicker type="text" node={node} actions={styles} update={update} />}
          <textarea aria-label="Layer text" className="min-h-16 w-full rounded-md border border-transparent bg-muted/60 p-1.5 text-xs text-foreground outline-none hover:border-border focus:border-primary" defaultValue={node.text ?? ''} maxLength={65_536}
            onBlur={(event) => {
              const text = event.currentTarget.value;
              // Styled ranges follow the edit, so a run stays on the characters it styled.
              if (text !== (node.text ?? '')) update(node.textRanges?.length ? { text, textRanges: followEdit(node.textRanges, node.text ?? '', text) } : { text });
            }} />
          <FontFamilyMenu value={node.fontFamily} onChange={(fontFamily) => update({ fontFamily })} />
          <div className="grid grid-cols-2 gap-1.5">
            <DropdownMenu>
              <DropdownMenuTrigger render={<button type="button" aria-label={`Font weight: ${weightNames.get(node.fontWeight ?? 400)}`} title="Font weight"
                className="flex h-7 min-w-0 items-center justify-between gap-1 rounded-md border border-transparent bg-muted/60 px-1.5 text-xs text-foreground outline-none hover:border-border focus-visible:border-primary" />}>
                <span className="truncate">{weightNames.get(node.fontWeight ?? 400)}</span><ChevronDown className="size-3 shrink-0 text-muted-foreground" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-36">
                {[...weightNames].map(([weight, name]) => (
                  <DropdownMenuItem key={weight} onClick={() => { if (weight !== (node.fontWeight ?? 400)) update({ fontWeight: weight }); }}
                    style={{ fontWeight: weight }}>{name}</DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <NumberInput label="Font size" prefix={<CaseSensitive className="size-3" />} value={node.fontSize ?? 16} min={1} max={1000} onCommit={(fontSize) => update({ fontSize })} />
            <NumberInput key={node.lineHeight ?? 'auto'} label="Line height" prefix={<AlignJustify className="size-3" />} value={node.lineHeight ?? (node.fontSize ?? 16) * 1.2} min={0.01} max={1000}
              onCommit={(lineHeight) => update({ lineHeight })} />
            <Button type="button" variant={node.lineHeight ? 'ghost' : 'secondary'} size="xs" aria-pressed={!node.lineHeight} aria-label="Automatic line height"
              title="Automatic line height (1.2 × size)" onClick={() => { if (node.lineHeight) update({ lineHeight: null }); }}>Auto</Button>
          </div>
          <div className="flex gap-0.5 rounded-md bg-muted/60 p-0.5" role="radiogroup" aria-label="Text alignment">
            {([['left', TextAlignStart], ['center', TextAlignCenter], ['right', TextAlignEnd]] as const).map(([align, Icon]) => (
              <Button key={align} type="button" size="icon-xs" variant={(node.textAlign ?? 'left') === align ? 'secondary' : 'ghost'} className="flex-1"
                role="radio" aria-checked={(node.textAlign ?? 'left') === align} aria-label={`Align text ${align}`} title={`Align text ${align}`} onClick={() => update({ textAlign: align as TextAlign })}>
                <Icon className="size-3.5" />
              </Button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <NumberInput label="Letter spacing" prefix="|A|" value={node.letterSpacing ?? 0} min={-1000} max={1000} onCommit={(letterSpacing) => update({ letterSpacing })} />
            <NumberInput label="Paragraph spacing" prefix="¶" value={node.paragraphSpacing ?? 0} min={0} max={1000} onCommit={(paragraphSpacing) => update({ paragraphSpacing })} />
          </div>
          {node.textPath ? (
            <div className="grid grid-cols-2 gap-1.5">
              <NumberInput label="Path start" prefix="↦" suffix="%" value={Math.round(node.textPath.start * 10000) / 100} min={0} max={100} onCommit={(start) => update({ textPath: { ...node.textPath!, start: start / 100 } })} />
              <Button type="button" size="xs" variant={node.textPath.flip ? 'secondary' : 'ghost'} aria-pressed={Boolean(node.textPath.flip)} title="Run the text the other way, on the other side of the path"
                onClick={() => update({ textPath: { start: node.textPath!.start, ...(node.textPath!.flip ? {} : { flip: true }) } })}>Flip side</Button>
              <Button type="button" size="xs" variant="outline" className="col-span-2" onClick={() => update({ textPath: null })}>Remove from path</Button>
            </div>
          ) : (<>
          <ChoiceMenu<'fixed' | 'autoWidth' | 'autoHeight'> label="Text resize" value={node.textResize ?? 'fixed'}
            options={[['autoWidth', 'Auto width'], ['autoHeight', 'Auto height'], ['fixed', 'Fixed size']]}
            onChange={(mode) => update({ textResize: mode === 'fixed' ? null : mode })} />
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <label className="flex flex-1 items-center gap-2">
              <input type="checkbox" aria-label="Truncate text" checked={node.maxLines !== undefined} onChange={(event) => update({ maxLines: event.currentTarget.checked ? 1 : null })} />
              Truncate text
            </label>
            {node.maxLines !== undefined && <div className="w-20"><NumberInput label="Max lines" prefix="≡" value={node.maxLines} min={1} max={1000} step={1} onCommit={(maxLines) => update({ maxLines: Math.round(maxLines) })} /></div>}
          </div>
          </>)}
        </div>
      )}
      {exportSlot}
    </fieldset>
  );
}

function SizingMenu({ axis, value, hug, fill, onChange }: { axis: 'horizontal' | 'vertical'; value: Sizing; hug: boolean; fill: boolean; onChange: (value: Sizing) => void }) {
  const names: Record<Sizing, string> = { fixed: 'Fixed', hug: 'Hug contents', fill: 'Fill container' };
  const label = `${axis === 'horizontal' ? 'Width' : 'Height'} sizing`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<button type="button" aria-label={`${label}: ${names[value]}`} title={label}
        className="flex h-7 min-w-0 items-center justify-between gap-1 rounded-md border border-transparent bg-muted/60 px-1.5 text-xs text-foreground outline-none hover:border-border focus-visible:border-primary" />}>
        <span className="truncate">{names[value]}</span><ChevronDown className="size-3 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-36">
        {(['fixed', ...(hug ? ['hug'] : []), ...(fill ? ['fill'] : [])] as Sizing[]).map((option) => (
          <DropdownMenuItem key={option} onClick={() => { if (option !== value) onChange(option); }}>{names[option]}</DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function FontFamilyMenu({ value, onChange }: { value?: string; onChange: (family: string | null) => void }) {
  const shown = value ?? 'System UI';
  const missing = Boolean(value) && !fontInstalled(value!);
  const families = fontCandidates.filter(fontInstalled);
  return (
    <div className="space-y-1">
      <DropdownMenu>
        <DropdownMenuTrigger render={<button type="button" aria-label={`Font family: ${shown}`} title="Font family"
          className="flex h-7 w-full min-w-0 items-center justify-between gap-1 rounded-md border border-transparent bg-muted/60 px-1.5 text-xs text-foreground outline-none hover:border-border focus-visible:border-primary" />}>
          <span className="truncate" style={value && !missing ? { fontFamily: `"${value}"` } : undefined}>{shown}</span><ChevronDown className="size-3 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-72 min-w-44 overflow-y-auto">
          <DropdownMenuItem onClick={() => { if (value) onChange(null); }}>System UI</DropdownMenuItem>
          {families.map((family) => (
            <DropdownMenuItem key={family} style={{ fontFamily: `"${family}"` }} onClick={() => { if (family !== value) onChange(family); }}>{family}</DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {missing && <p role="status" className="text-[11px] text-amber-600 dark:text-amber-400">Missing font: {value}. Shown with the system font until it is installed.</p>}
    </div>
  );
}

const defaultLayout: AutoLayout = { direction: 'vertical', gap: 10, padding: [10, 10, 10, 10], primaryAlign: 'start', counterAlign: 'start' };

/** Auto layout of a frame, component or instance: direction, gap, padding and alignment. */
function AutoLayoutSection({ node, update }: { node: DesignNode; update: (patch: DesignPatch) => void }) {
  const layout = node.layout;
  const set = (patch: Partial<AutoLayout>) => update({ layout: { ...layout!, ...patch } });
  const positions = ['start', 'center', 'end'] as const;
  const grid = layout?.columns !== undefined;
  const horizontal = layout?.direction === 'horizontal' && !grid;
  return (
    <div className={sectionStyle}>
      <div className="flex items-center justify-between">
        <SectionTitle>Auto layout</SectionTitle>
        {layout
          ? <Button type="button" variant="ghost" size="icon-xs" aria-label="Remove auto layout" title="Remove auto layout" onClick={() => update({ layout: null, horizontalSizing: 'fixed', verticalSizing: 'fixed' })}><Minus className="size-3.5" /></Button>
          : <Button type="button" variant="ghost" size="icon-xs" aria-label="Add auto layout" title="Add auto layout (Shift+A)" onClick={() => update({ layout: defaultLayout })}><Plus className="size-3.5" /></Button>}
      </div>
      {layout && (
        <>
          <div className="flex gap-0.5 rounded-md bg-muted/60 p-0.5" role="radiogroup" aria-label="Layout direction">
            {([['vertical', ArrowDown, 'Vertical layout'], ['horizontal', ArrowRight, 'Horizontal layout']] as const).map(([direction, Icon, label]) => (
              <Button key={direction} type="button" size="icon-xs" variant={layout.direction === direction && !grid ? 'secondary' : 'ghost'} className="flex-1"
                role="radio" aria-checked={layout.direction === direction && !grid} aria-label={label} title={label} onClick={() => { if (grid || layout.direction !== direction) set({ direction, columns: undefined, ...(direction === 'vertical' ? { wrap: undefined, counterGap: undefined, ...(layout.counterAlign === 'baseline' ? { counterAlign: 'start' as const } : {}) } : {}) }); }}>
                <Icon className="size-3.5" />
              </Button>
            ))}
            <Button type="button" size="icon-xs" variant={grid ? 'secondary' : 'ghost'} className="flex-1" role="radio" aria-checked={grid} aria-label="Grid layout" title="Grid layout"
              onClick={() => { if (!grid) set({ direction: 'horizontal', wrap: undefined, columns: 2, counterGap: layout.gap, ...(layout.primaryAlign === 'spaceBetween' ? { primaryAlign: 'start' as const } : {}), ...(layout.counterAlign === 'baseline' ? { counterAlign: 'start' as const } : {}) }); }}>
              <Grid3x3 className="size-3.5" />
            </Button>
          </div>
          <div className="grid grid-cols-[auto_1fr] items-start gap-2">
            <div role="grid" aria-label="Alignment" className="grid grid-cols-3 gap-0.5 rounded-md bg-muted/60 p-1">
              {positions.map((row) => positions.map((column) => {
                const primary = horizontal || grid ? column : row;
                const counter = horizontal || grid ? row : column;
                const active = (layout.primaryAlign === primary || (layout.primaryAlign === 'spaceBetween')) && layout.counterAlign === counter;
                const name = `${row === 'start' ? 'top' : row === 'center' ? 'middle' : 'bottom'} ${column === 'start' ? 'left' : column === 'center' ? 'center' : 'right'}`;
                return (
                  <button key={`${row}${column}`} type="button" role="gridcell" aria-label={`Align ${name}`} aria-selected={active} title={`Align ${name}`}
                    className="grid size-4 place-items-center rounded-sm hover:bg-background"
                    onClick={() => set(layout.primaryAlign === 'spaceBetween' ? { counterAlign: counter } : { primaryAlign: primary, counterAlign: counter })}>
                    <span className={`block rounded-full ${active ? 'size-2 bg-primary' : 'size-1 bg-muted-foreground'}`} />
                  </button>
                );
              }))}
            </div>
            <div className="space-y-1.5">
              <NumberInput key={`gap${layout.gap}`} label={grid ? 'Gap between columns' : 'Gap between items'} prefix={horizontal || grid ? '↔' : '↕'} value={layout.gap} min={-100000} max={100000} onCommit={(gap) => set({ gap })} />
              {horizontal && (
                <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <input type="checkbox" aria-label="Wrap" checked={Boolean(layout.wrap)} disabled={node.horizontalSizing === 'hug'}
                    title={node.horizontalSizing === 'hug' ? 'Set a fixed width to wrap' : undefined}
                    onChange={(event) => set(event.currentTarget.checked ? { wrap: true } : { wrap: undefined, counterGap: undefined })} />
                  Wrap
                </label>
              )}
              {grid && <NumberInput key={`columns${layout.columns}`} label="Grid columns" prefix="#" value={layout.columns ?? 1} min={1} max={100} step={1} onCommit={(columns) => set({ columns: Math.round(columns) })} />}
              {(grid || (horizontal && layout.wrap)) && (
                <NumberInput key={`rowgap${layout.counterGap ?? 0}`} label="Gap between rows" prefix="↕" value={layout.counterGap ?? 0} min={-100000} max={100000} onCommit={(counterGap) => set({ counterGap })} />
              )}
              {!grid && <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <input type="checkbox" aria-label="Space between" checked={layout.primaryAlign === 'spaceBetween'}
                  onChange={(event) => set({ primaryAlign: event.currentTarget.checked ? 'spaceBetween' : 'start' })} />
                Space between
              </label>}
              {horizontal && (
                <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <input type="checkbox" aria-label="Align text baselines" checked={layout.counterAlign === 'baseline'}
                    onChange={(event) => set({ counterAlign: event.currentTarget.checked ? 'baseline' : 'start' })} />
                  Text baselines
                </label>
              )}
            </div>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {(['top', 'right', 'bottom', 'left'] as const).map((side, index) => (
              <NumberInput key={`${side}${layout.padding[index]}`} label={`Padding ${side}`} prefix={side[0].toUpperCase()} value={layout.padding[index]} min={0} max={100000}
                onCommit={(value) => set({ padding: layout.padding.map((entry, at) => at === index ? value : entry) as AutoLayout['padding'] })} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** Export settings of the selected layer and the export action, as in the reference's Export section. */
export type ExportFormat = 'png' | 'jpg' | 'svg' | 'pdf';

export function ExportSection({ name, onExport }: {
  name: string;
  /** `suffix` goes after the layer's name in the file name; empty uses the scale, as @2x. */
  onExport: (scale: number, format: ExportFormat, suffix: string) => Promise<string | void>;
}) {
  const [suffix, setSuffix] = useState('');
  const [scale, setScale] = useState(2);
  const [format, setFormat] = useState<ExportFormat>('png');
  const vector = format === 'svg' || format === 'pdf';
  const [state, setState] = useState<{ busy?: boolean; error?: string; done?: string; fonts?: boolean }>({});
  // Read the installed fonts in the background when the export settings appear: a PDF embeds them.
  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((callback: () => void) => window.setTimeout(callback, 500));
    const cancel = window.cancelIdleCallback ?? window.clearTimeout;
    const handle = idle(() => { void import('./vector-export').then((module) => module.warmInstalledFonts()); });
    return () => cancel(handle);
  }, []);
  const trigger = 'flex h-7 min-w-0 items-center justify-between gap-1 rounded-md border border-transparent bg-muted/60 px-1.5 text-xs text-foreground outline-none hover:border-border focus-visible:border-primary';
  return (
    <section aria-label="Export" className={sectionStyle}>
      <SectionTitle>Export</SectionTitle>
      <div className="grid grid-cols-2 gap-1.5">
        <DropdownMenu>
          <DropdownMenuTrigger disabled={vector} render={<button type="button" aria-label={`Export scale: ${vector ? '1x (vector)' : `${scale}x`}`} title={vector ? 'Vector formats keep the layer size' : 'Export scale'} className={trigger} />}>{vector ? 1 : scale}x<ChevronDown className="size-3 text-muted-foreground" /></DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-24">
            {[0.5, 1, 1.5, 2, 3, 4].map((value) => <DropdownMenuItem key={value} onClick={() => setScale(value)}>{value}x</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger render={<button type="button" aria-label={`Export format: ${format.toUpperCase()}`} title="Export format" className={trigger} />}>{format.toUpperCase()}<ChevronDown className="size-3 text-muted-foreground" /></DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-24">
            {(['png', 'jpg', 'svg', 'pdf'] as const).map((value) => <DropdownMenuItem key={value} onClick={() => setFormat(value)}>{value.toUpperCase()}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <input aria-label="Export file name suffix" title="Added after the layer name" maxLength={40} value={suffix} onChange={(event) => setSuffix(event.currentTarget.value.replace(/[\\/:*?"<>|]/g, ''))}
        placeholder={vector || scale === 1 ? 'Suffix' : `Suffix (@${scale}x)`}
        className="h-7 w-full min-w-0 rounded-md border border-transparent bg-muted/60 px-1.5 text-xs text-foreground outline-none hover:border-border focus:border-primary" />
      <Button type="button" variant="outline" size="xs" className="w-full" disabled={state.busy}
        onClick={() => {
          setState({ busy: true });
          if (format === 'pdf') void import('./vector-export').then((module) => setState((current) => current.busy ? { ...current, fonts: !module.installedFontsReady() } : current));
          onExport(vector ? 1 : scale, format, suffix.trim()).then((note) => setState({ done: `Exported ${name} as ${format.toUpperCase()}${vector ? '' : ` at ${scale}x`}.${note ? ` ${note}` : ''}` }), (reason: unknown) => setState({ error: reason instanceof Error ? reason.message : 'The export failed.' }));
        }}>Export {name}</Button>
      {state.busy && state.fonts && <p role="status" className="text-[11px] text-muted-foreground">Reading installed fonts…</p>}
      {state.error && <p role="alert" className="text-[11px] text-destructive">{state.error}</p>}
      {state.done && <p role="status" className="text-[11px] text-muted-foreground">{state.done}</p>}
    </section>
  );
}

const alignButtons = [
  ['alignLeft', AlignStartVertical], ['alignHorizontalCenter', AlignCenterVertical], ['alignRight', AlignEndVertical],
  ['alignTop', AlignStartHorizontal], ['alignVerticalCenter', AlignCenterHorizontal], ['alignBottom', AlignEndHorizontal],
  ['distributeHorizontal', AlignHorizontalSpaceAround], ['distributeVertical', AlignVerticalSpaceAround],
] as const;

/**
 * Alignment and distribution. Several layers align to their combined bounds; one layer aligns
 * inside its parent frame. Distribution needs three or more layers.
 */
export function AlignBar({ count, hasParent, disabled, label, shortcut, onAlign }: {
  count: number; hasParent: boolean; disabled: boolean;
  label: (command: AlignCommand) => string; shortcut: (command: AlignCommand) => string | undefined;
  onAlign: (command: AlignCommand) => void;
}) {
  return (
    <div role="toolbar" aria-label="Align layers" className="flex flex-wrap gap-0.5 border-b border-border px-2 py-2">
      {alignButtons.map(([command, Icon]) => {
        const distribute = command.startsWith('distribute');
        const off = disabled || (distribute ? count < 3 : count < 2 && !hasParent);
        const hint = shortcut(command);
        return (
          <Button key={command} type="button" variant="ghost" size="icon-xs" aria-label={label(command)} title={hint ? `${label(command)} (${hint})` : label(command)}
            disabled={off} onClick={() => onAlign(command)}><Icon className="size-3.5" /></Button>
        );
      })}
    </div>
  );
}
