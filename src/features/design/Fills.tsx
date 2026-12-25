'use client';

import { useState } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, Link2, Minus, Pencil, Plus, Unlink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { DesignNode, DesignPatch, Gradient, Paint, SharedStyle } from './client';
import { ColorInput, GradientEditor, NumberInput, SectionTitle, sectionStyle } from './Inspector';

/** The fills above a layer's base fill, top first as in the reference: add, reorder, hide, remove and recolor. */
export function FillStack({ node, update }: { node: DesignNode; update: (patch: DesignPatch) => void }) {
  const fills = node.extraFills ?? [];
  const set = (next: Paint[]) => update({ extraFills: next });
  const change = (index: number, patch: Paint) => set(fills.map((paint, at) => at === index ? patch : paint));
  const base: Paint | undefined = node.gradient ? { gradient: node.gradient } : node.fill ? { fill: node.fill } : undefined;
  /** Move a fill one step up or down; the lowest one trades places with the base fill. */
  const move = (index: number, step: 1 | -1) => {
    if (index === 0 && step === -1) {
      const paint = fills[0];
      return update({
        fill: paint.fill ?? null, gradient: paint.gradient ?? null,
        extraFills: base ? [base, ...fills.slice(1)] : fills.slice(1),
      });
    }
    const next = [...fills];
    [next[index], next[index + step]] = [next[index + step], next[index]];
    set(next);
  };
  return (
    <div className="space-y-1.5" role="group" aria-label="More fills">
      <Button type="button" variant="outline" size="xs" className="w-full" disabled={fills.length >= 16}
        onClick={() => set([...fills, { fill: '#85859980' }])}><Plus className="size-3" />Add fill</Button>
      {fills.map((paint, index) => ({ paint, index })).reverse().map(({ paint, index }) => (
        <div key={`${index}:${JSON.stringify(paint)}`} role="group" aria-label={`Fill ${index + 2}`} className="space-y-1 rounded-md border border-border p-1.5">
          <div className="flex items-center gap-0.5">
            <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">Fill {index + 2}{paint.gradient ? ' · gradient' : ''}</span>
            <Button type="button" variant="ghost" size="icon-xs" aria-label={`Move fill ${index + 2} up`} title="Move up" disabled={index === fills.length - 1} onClick={() => move(index, 1)}><ArrowUp className="size-3" /></Button>
            <Button type="button" variant="ghost" size="icon-xs" aria-label={`Move fill ${index + 2} down`} title="Move down"
              disabled={index === 0 && (Boolean(node.assetId) || Boolean(paint.hidden))} onClick={() => move(index, -1)}><ArrowDown className="size-3" /></Button>
            <Button type="button" variant="ghost" size="icon-xs" aria-pressed={Boolean(paint.hidden)} aria-label={`${paint.hidden ? 'Show' : 'Hide'} fill ${index + 2}`} title={paint.hidden ? 'Show' : 'Hide'}
              onClick={() => change(index, { ...paint, hidden: paint.hidden ? undefined : true })}>{paint.hidden ? <EyeOff className="size-3" /> : <Eye className="size-3" />}</Button>
            <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove fill ${index + 2}`} title="Remove" onClick={() => set(fills.filter((_, at) => at !== index))}><Minus className="size-3" /></Button>
          </div>
          {paint.gradient
            ? <GradientEditor gradient={paint.gradient} onChange={(gradient: Gradient) => change(index, { ...paint, gradient })} />
            : <ColorInput label={`Fill ${index + 2} color`} value={paint.fill} fallback="#859aff" onCommit={(fill) => change(index, { ...paint, fill })} />}
        </div>
      ))}
    </div>
  );
}

/** Crop of an image fill: zoom over covering the layer, and which part of the image shows. */
export function ImageCropFields({ node, update }: { node: DesignNode; update: (patch: DesignPatch) => void }) {
  const crop = node.imageCrop ?? { zoom: 1, x: 0.5, y: 0.5 };
  const set = (patch: Partial<typeof crop>) => update({ imageCrop: { ...crop, ...patch } });
  return (
    <div role="group" aria-label="Image crop" className="space-y-1">
      <NumberInput label="Image zoom %" prefix="⤢" suffix="%" value={crop.zoom * 100} min={100} max={10000} onCommit={(value) => set({ zoom: value / 100 })} />
      <div className="grid grid-cols-2 gap-1">
        <NumberInput label="Image position X %" prefix="X" suffix="%" value={crop.x * 100} min={0} max={100} onCommit={(value) => set({ x: value / 100 })} />
        <NumberInput label="Image position Y %" prefix="Y" suffix="%" value={crop.y * 100} min={0} max={100} onCommit={(value) => set({ y: value / 100 })} />
      </div>
      {node.imageCrop && <Button type="button" variant="ghost" size="xs" onClick={() => update({ imageCrop: null })}>Reset crop</Button>}
    </div>
  );
}

export type StyleActions = {
  styles: Record<string, SharedStyle>;
  /** Create a style from the layer's current paint or text properties and link the layer to it. */
  onCreate: (type: 'paint' | 'text', name: string) => void;
  onChange: (id: string, style: SharedStyle | null) => void;
};

/** Link a layer's fill or text properties to a shared style, or make a style from them. */
export function StylePicker({ type, node, actions, update }: { type: 'paint' | 'text'; node: DesignNode; actions: StyleActions; update: (patch: DesignPatch) => void }) {
  const [naming, setNaming] = useState<string>();
  const linked = type === 'paint' ? node.fillStyle : node.textStyle;
  const label = type === 'paint' ? 'Fill style' : 'Text style';
  const options = Object.entries(actions.styles).filter(([, style]) => style.value.type === type && !(node.kind === 'text' && style.value.type === 'paint' && style.value.gradient));
  const link = (id: string | null) => update(type === 'paint' ? { fillStyle: id } : { textStyle: id });
  const current = linked ? actions.styles[linked]?.name ?? 'Missing style' : 'No style';
  if (naming !== undefined) {
    return (
      <form className="flex gap-1" onSubmit={(event) => { event.preventDefault(); if (naming.trim()) { actions.onCreate(type, naming.trim()); setNaming(undefined); } }}>
        <input autoFocus aria-label={`${label} name`} placeholder="Style name" maxLength={128} value={naming} onChange={(event) => setNaming(event.currentTarget.value)}
          onKeyDown={(event) => { if (event.key === 'Escape') setNaming(undefined); }}
          className="h-7 min-w-0 flex-1 rounded-md border border-transparent bg-muted/60 px-1.5 text-xs text-foreground outline-none focus:border-primary" />
        <Button type="submit" variant="outline" size="xs" disabled={!naming.trim()}>Create</Button>
      </form>
    );
  }
  return (
    <div className="flex items-center gap-1">
      <DropdownMenu>
        <DropdownMenuTrigger render={<button type="button" aria-label={`${label}: ${current}`} title={label}
          className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-transparent bg-muted/60 px-1.5 text-xs text-foreground outline-none hover:border-border focus-visible:border-primary" />}>
          <Link2 className="size-3 shrink-0 text-muted-foreground" /><span className="truncate">{current}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-72 min-w-44 overflow-y-auto">
          {options.map(([id, style]) => (
            <DropdownMenuItem key={id} onClick={() => { if (id !== linked) link(id); }}><StyleSwatch style={style} />{style.name}</DropdownMenuItem>
          ))}
          {options.length > 0 && <DropdownMenuSeparator />}
          <DropdownMenuItem disabled={type === 'paint' && !node.fill && !node.gradient} onClick={() => setNaming('')}>Create style…</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {linked && <Button type="button" variant="ghost" size="icon-xs" aria-label={`Detach ${label.toLowerCase()}`} title="Detach style (keeps its values)" onClick={() => link(null)}><Unlink className="size-3.5" /></Button>}
    </div>
  );
}

function StyleSwatch({ style }: { style: SharedStyle }) {
  if (style.value.type === 'text') return <span aria-hidden className="w-4 shrink-0 text-center text-xs" style={{ fontWeight: style.value.fontWeight }}>Ag</span>;
  if (style.value.type === 'stroke') return <span aria-hidden className="h-0.5 w-4 shrink-0 rounded-full" style={{ background: style.value.stroke ?? 'currentColor', opacity: 0.9 }} />;
  if (style.value.type === 'effect') return <span aria-hidden className="size-3.5 shrink-0 rounded-sm border border-border bg-muted shadow-sm" />;
  const { fill, gradient } = style.value;
  return <span aria-hidden className="size-3.5 shrink-0 rounded-sm border border-border" style={{ background: gradient ? `linear-gradient(90deg, ${gradient.stops.map((stop) => `${stop.color} ${stop.position * 100}%`).join(', ')})` : fill }} />;
}

/** The design's shared styles, shown when nothing is selected: edit values (linked layers follow), rename or delete. */
export function StylesPanel({ actions }: { actions: StyleActions }) {
  const [open, setOpen] = useState<string>();
  const entries = Object.entries(actions.styles).sort(([, a], [, b]) => a.name.localeCompare(b.name));
  return (
    <section aria-label="Styles" className={sectionStyle}>
      <SectionTitle>Styles</SectionTitle>
      {!entries.length && <p className="text-xs text-muted-foreground">No styles yet. Select a layer and choose Create style… in Fill or Typography.</p>}
      <ul className="space-y-1">
        {entries.map(([id, style]) => {
          const value = style.value;
          return (
            <li key={id} data-style={style.name} className="rounded-md border border-border p-1.5">
              <div className="flex items-center gap-1.5">
                <StyleSwatch style={style} />
                <span className="min-w-0 flex-1 truncate text-xs" title={style.name}>{style.name}</span>
                <Button type="button" variant="ghost" size="icon-xs" aria-label={`Edit style ${style.name}`} aria-expanded={open === id} title="Edit" onClick={() => setOpen(open === id ? undefined : id)}><Pencil className="size-3" /></Button>
                <Button type="button" variant="ghost" size="icon-xs" aria-label={`Delete style ${style.name}`} title="Delete (layers keep the values)" onClick={() => actions.onChange(id, null)}><Minus className="size-3" /></Button>
              </div>
              {open === id && (
                <div key={JSON.stringify(style)} className="mt-1.5 space-y-1.5">
                  <input aria-label={`Name of style ${style.name}`} defaultValue={style.name} maxLength={128}
                    className="h-7 w-full min-w-0 rounded-md border border-transparent bg-muted/60 px-1.5 text-xs text-foreground outline-none focus:border-primary"
                    onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                    onBlur={(event) => { const name = event.currentTarget.value.trim(); if (name && name !== style.name) actions.onChange(id, { ...style, name }); }} />
                  {value.type === 'paint' && (value.gradient
                    ? <GradientEditor gradient={value.gradient} onChange={(gradient: Gradient) => actions.onChange(id, { ...style, value: { ...value, gradient } })} />
                    : <ColorInput label="Style color" value={value.fill} fallback="#859aff" onCommit={(fill) => actions.onChange(id, { ...style, value: { ...value, fill } })} />)}
                  {value.type === 'text' && (
                    <div className="grid grid-cols-2 gap-1">
                      <NumberInput label="Style font size" prefix="A" value={value.fontSize} min={1} max={1000} onCommit={(fontSize) => actions.onChange(id, { ...style, value: { ...value, fontSize } })} />
                      <NumberInput label="Style font weight" prefix="B" value={value.fontWeight} min={100} max={900} step={100} onCommit={(weight) => actions.onChange(id, { ...style, value: { ...value, fontWeight: Math.round(weight / 100) * 100 } })} />
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
