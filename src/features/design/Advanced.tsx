'use client';

// Inspector sections and panels for booleans, masks, variants, component properties, variables and modes,
// styled text ranges, prototyping and Dev Mode. Every control edits the document through visual-core operations.
import { useMemo, useState, type ReactNode } from 'react';
import { Copy, Play, Plus, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  addCollection, addMode, addVariable, bindableProperties, displayValue, fits, normalize, propertyKinds, propertyLabels, removeCollection, removeMode,
  removeVariable, renameCollection, renameMode, setValue, updateVariable, type VariableSet,
} from '@/lib/design-variables';
import { actionLabels, describe, easingLabels, transitionLabels, triggerLabels } from '@/lib/design-prototype';
import { cssFor, flutterFor, tokensFor } from '@/lib/design-handoff';
import type { LayoutNote } from '@/lib/design-layout-notes';
import { defaultGrid } from '@/lib/design-grids';
import type {
  BooleanOperation, ComponentProperty, Constraint, DesignNode, LayoutGrid, MaskType, TextCase, DesignOperation, DesignPatch, Easing, Flow, PrototypeAction, Reaction, TextRange, Transition,
  Trigger, Variable, VariableKind, Variables, VariableValue,
} from './client';
import { ColorInput, SectionTitle, inputStyle, sectionStyle } from './Inspector';

const selectStyle = `${inputStyle} h-7 w-full text-xs`;
const smallInput = `${inputStyle} h-7 w-full text-xs`;
const newId = () => crypto.randomUUID();

export const booleanLabels: Record<BooleanOperation, string> = { union: 'Union selection', subtract: 'Subtract selection', intersect: 'Intersect selection', exclude: 'Exclude selection' };

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid grid-cols-[5.5rem_1fr] items-center gap-2 text-xs text-muted-foreground">
      <span className="truncate">{label}</span>
      {children}
    </label>
  );
}

/** A text field that commits on blur or Enter and reverts on Escape. */
function TextField({ label, value, onCommit, type = 'text', className = smallInput }: { label: string; value: string | number; onCommit: (value: string) => void; type?: 'text' | 'number'; className?: string }) {
  return (
    <input className={className} aria-label={label} type={type} step="any" defaultValue={value} key={String(value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') { event.currentTarget.value = String(value); event.currentTarget.blur(); }
      }}
      onBlur={(event) => { if (event.currentTarget.value !== String(value)) onCommit(event.currentTarget.value); }} />
  );
}

type Apply = (operations: DesignOperation[]) => void;

/** Where a layer sits relative to components: the component it belongs to, if it is not inside an instance. */
function owningComponent(byId: ReadonlyMap<string, DesignNode>, node: DesignNode): DesignNode | undefined {
  if (node.mainId) return undefined;
  for (let current = node.parentId ? byId.get(node.parentId) : undefined; current; current = current.parentId ? byId.get(current.parentId) : undefined) {
    if (current.kind === 'instance') return undefined;
    if (current.kind === 'component') return current;
  }
  return undefined;
}

/**
 * Sections after the core properties: boolean operation, mask, variants, component properties, variable
 * bindings and modes, and styled text ranges.
 */
export function LayerExtras({ node, allNodes, variables, update, apply }: {
  node: DesignNode; allNodes: DesignNode[]; variables?: Variables; update: (patch: DesignPatch) => void; apply: Apply;
}) {
  const byId = useMemo(() => new Map(allNodes.map((item) => [item.id, item])), [allNodes]);
  const set = useMemo(() => normalize(variables), [variables]);
  const parent = node.parentId ? byId.get(node.parentId) : undefined;
  const main = node.kind === 'instance' ? byId.get(node.componentId ?? '') : undefined;
  const variantSet = main?.parentId ? byId.get(main.parentId) : undefined;
  const owner = owningComponent(byId, node);
  const maskable = !['group', 'section', 'slice', 'componentSet'].includes(node.kind) && !node.mainId;
  return (
    <>
      {node.kind === 'boolean' && (
        <section className={sectionStyle} aria-label="Boolean operation">
          <SectionTitle>Boolean operation</SectionTitle>
          <select className={selectStyle} aria-label="Boolean operation" value={node.booleanOperation ?? 'union'} onChange={(event) => update({ booleanOperation: event.currentTarget.value as BooleanOperation })}>
            {(Object.keys(booleanLabels) as BooleanOperation[]).map((operation) => <option key={operation} value={operation}>{booleanLabels[operation].replace(' selection', '')}</option>)}
          </select>
          <Button type="button" variant="outline" size="xs" onClick={() => apply([{ type: 'flatten', id: node.id }])}>Flatten</Button>
        </section>
      )}
      {(maskable || node.kind === 'vector') && (
        <section className={sectionStyle} aria-label="Mask and fill rule">
          {maskable && (
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={Boolean(node.isMask)} onChange={(event) => update({ isMask: event.currentTarget.checked })} />
              Use as mask
            </label>
          )}
          {node.isMask && (
            <Row label="Mask type">
              <select className={selectStyle} aria-label="Mask type" value={node.maskType ?? 'vector'} onChange={(event) => {
                const value = event.currentTarget.value;
                update({ maskType: value === 'vector' ? null : value as MaskType });
              }}>
                <option value="vector">Vector (outline)</option><option value="alpha">Alpha</option><option value="luminance">Luminance</option>
              </select>
            </Row>
          )}
          {node.kind === 'vector' && Boolean(node.contours?.length) && (
            <Row label="Fill rule">
              <select className={selectStyle} aria-label="Fill rule" value={node.fillRule ?? 'nonzero'} onChange={(event) => update({ fillRule: event.currentTarget.value as 'nonzero' | 'evenodd' })}>
                <option value="nonzero">Non-zero</option><option value="evenodd">Even-odd</option>
              </select>
            </Row>
          )}
        </section>
      )}
      {node.kind === 'component' && parent?.kind === 'componentSet' && <VariantValues node={node} update={update} />}
      {node.kind === 'componentSet' && (
        <section className={sectionStyle} aria-label="Variant set">
          <SectionTitle>Variants</SectionTitle>
          <p className="text-xs text-muted-foreground">{allNodes.filter((item) => item.parentId === node.id).length} variants</p>
          <Button type="button" variant="outline" size="xs" onClick={() => {
            const last = allNodes.findLast((item) => item.parentId === node.id)?.id;
            if (last) apply([{ type: 'duplicateNode', id: last, newId: newId(), offsetX: 0, offsetY: 0 }]);
          }}><Plus className="size-3" />Add variant</Button>
        </section>
      )}
      {main && variantSet?.kind === 'componentSet' && !node.mainId && <VariantPicker node={node} set={variantSet} byId={byId} apply={apply} />}
      {node.kind === 'component' && <ComponentProperties node={node} components={allNodes.filter((item) => item.kind === 'component')} update={update} />}
      {owner && <PropertyLinks node={node} owner={owner} update={update} />}
      {node.kind === 'instance' && !node.mainId && main && <InstanceProperties node={node} main={main} components={allNodes.filter((item) => item.kind === 'component')} update={update} />}
      {parent && ['frame', 'component', 'instance'].includes(parent.kind) && (!parent.layout || node.layoutAbsolute) && <ConstraintsSection node={node} update={update} />}
      {['frame', 'component', 'instance'].includes(node.kind) && <LayoutGrids node={node} update={update} />}
      {node.kind === 'text' && (
        <section className={sectionStyle} aria-label="Letter case">
          <Row label="Letter case">
            <select className={selectStyle} aria-label="Letter case" value={node.textCase ?? 'none'} onChange={(event) => {
              const value = event.currentTarget.value;
              update({ textCase: value === 'none' ? null : value as TextCase });
            }}>
              <option value="none">As typed</option><option value="upper">Uppercase</option><option value="lower">Lowercase</option><option value="title">Title Case</option>
            </select>
          </Row>
        </section>
      )}
      {node.kind === 'text' && <TextRanges node={node} update={update} />}
      <Bindings node={node} set={set} apply={apply} />
      {['frame', 'component', 'instance', 'section', 'group', 'componentSet'].includes(node.kind) && Object.values(set.collections).some((collection) => collection.modes.length > 1) && (
        <ModePicker label="Variable modes" modes={node.variableModes} set={set} onChange={(collectionId, modeId) => apply([{ type: 'setVariableMode', id: node.id, collectionId, modeId }])} />
      )}
    </>
  );
}

const constraintLabels: Record<'horizontal' | 'vertical', Record<Constraint, string>> = {
  horizontal: { min: 'Left', max: 'Right', center: 'Center', stretch: 'Left & right', scale: 'Scale' },
  vertical: { min: 'Top', max: 'Bottom', center: 'Center', stretch: 'Top & bottom', scale: 'Scale' },
};

/** How the layer follows its frame's resize. */
function ConstraintsSection({ node, update }: { node: DesignNode; update: (patch: DesignPatch) => void }) {
  const current = { horizontal: node.constraints?.horizontal ?? 'min', vertical: node.constraints?.vertical ?? 'min' };
  const change = (axis: 'horizontal' | 'vertical', value: Constraint) => {
    const next = { ...current, [axis]: value };
    update({ constraints: next.horizontal === 'min' && next.vertical === 'min' ? null : next });
  };
  return (
    <section className={sectionStyle} aria-label="Constraints">
      <SectionTitle>Constraints</SectionTitle>
      {(['horizontal', 'vertical'] as const).map((axis) => (
        <Row key={axis} label={axis === 'horizontal' ? 'Horizontal' : 'Vertical'}>
          <select className={selectStyle} aria-label={`${axis === 'horizontal' ? 'Horizontal' : 'Vertical'} constraint`} value={current[axis]} onChange={(event) => change(axis, event.currentTarget.value as Constraint)}>
            {(Object.keys(constraintLabels[axis]) as Constraint[]).map((value) => <option key={value} value={value}>{constraintLabels[axis][value]}</option>)}
          </select>
        </Row>
      ))}
    </section>
  );
}

/** A frame's layout grids: columns, rows and square grids, each shown or hidden. */
function LayoutGrids({ node, update }: { node: DesignNode; update: (patch: DesignPatch) => void }) {
  const grids = node.layoutGrids ?? [];
  const set = (index: number, patch: Partial<LayoutGrid>) => update({ layoutGrids: grids.map((grid, at) => at === index ? { ...grid, ...patch } : grid) });
  const number = (value: string, fallback: number) => (Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : fallback);
  return (
    <section className={sectionStyle} aria-label="Layout grid">
      <div className="flex items-center justify-between">
        <SectionTitle>Layout grid</SectionTitle>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Add layout grid" title="Add layout grid" disabled={grids.length >= 32}
          onClick={() => update({ layoutGrids: [...grids, defaultGrid('grid')] })}><Plus className="size-3.5" /></Button>
      </div>
      {grids.map((grid, index) => (
        <div key={index} role="group" aria-label={`Layout grid ${index + 1}`} className="space-y-1.5 rounded-md border border-border p-1.5">
          <div className="flex items-center gap-1">
            <select className={selectStyle} aria-label={`Grid ${index + 1} type`} value={grid.pattern} onChange={(event) => {
              const pattern = event.currentTarget.value as LayoutGrid['pattern'];
              update({ layoutGrids: grids.map((entry, at) => at === index ? { ...defaultGrid(pattern), color: entry.color, visible: entry.visible } : entry) });
            }}>
              <option value="grid">Grid</option><option value="columns">Columns</option><option value="rows">Rows</option>
            </select>
            <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <input type="checkbox" aria-label={`Show grid ${index + 1}`} checked={grid.visible !== false} onChange={(event) => set(index, { visible: event.currentTarget.checked ? undefined : false })} />Show
            </label>
            <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove layout grid ${index + 1}`} title="Remove layout grid"
              onClick={() => update({ layoutGrids: grids.filter((_, at) => at !== index) })}><Trash2 className="size-3" /></Button>
          </div>
          {grid.pattern === 'grid' ? (
            <Row label="Size"><TextField label={`Grid ${index + 1} size`} type="number" value={grid.size} onCommit={(value) => set(index, { size: Math.max(1, number(value, grid.size)) })} /></Row>
          ) : (
            <>
              <Row label="Count"><TextField label={`Grid ${index + 1} count`} type="number" value={grid.count ?? ''} onCommit={(value) => set(index, { count: value.trim() ? Math.min(1000, Math.max(1, Math.round(number(value, 1)))) : undefined })} /></Row>
              <Row label="Type">
                <select className={selectStyle} aria-label={`Grid ${index + 1} alignment`} value={grid.align} onChange={(event) => set(index, { align: event.currentTarget.value as LayoutGrid['align'] })}>
                  <option value="stretch">Stretch</option>
                  <option value="min">{grid.pattern === 'columns' ? 'Left' : 'Top'}</option>
                  <option value="center">Center</option>
                  <option value="max">{grid.pattern === 'columns' ? 'Right' : 'Bottom'}</option>
                </select>
              </Row>
              {grid.align !== 'stretch' && <Row label={grid.pattern === 'columns' ? 'Width' : 'Height'}><TextField label={`Grid ${index + 1} band size`} type="number" value={grid.size} onCommit={(value) => set(index, { size: number(value, grid.size) })} /></Row>}
              <Row label={grid.align === 'stretch' ? 'Margin' : 'Offset'}><TextField label={`Grid ${index + 1} ${grid.align === 'stretch' ? 'margin' : 'offset'}`} type="number" value={grid.offset} onCommit={(value) => set(index, { offset: number(value, grid.offset) })} /></Row>
              <Row label="Gutter"><TextField label={`Grid ${index + 1} gutter`} type="number" value={grid.gutter} onCommit={(value) => set(index, { gutter: number(value, grid.gutter) })} /></Row>
            </>
          )}
          <ColorInput label={`Grid ${index + 1} color`} value={grid.color} fallback="#ff0000" onCommit={(color) => set(index, { color })} />
        </div>
      ))}
    </section>
  );
}

function VariantValues({ node, update }: { node: DesignNode; update: (patch: DesignPatch) => void }) {
  const [adding, setAdding] = useState('');
  const variant = node.variant ?? {};
  return (
    <section className={sectionStyle} aria-label="Variant properties">
      <SectionTitle>Variant properties</SectionTitle>
      {Object.entries(variant).map(([property, value]) => (
        <Row key={property} label={property}>
          <TextField label={`${property} value`} value={value} onCommit={(next) => { if (next.trim()) update({ variant: { ...variant, [property]: next.trim() } }); }} />
        </Row>
      ))}
      <form className="flex gap-1" onSubmit={(event) => { event.preventDefault(); if (adding.trim() && !(adding.trim() in variant)) { update({ variant: { ...variant, [adding.trim()]: 'Default' } }); setAdding(''); } }}>
        <input className={smallInput} aria-label="New variant property" placeholder="New property" value={adding} onChange={(event) => setAdding(event.currentTarget.value)} maxLength={64} />
        <Button type="submit" variant="outline" size="icon-xs" aria-label="Add variant property" disabled={!adding.trim()}><Plus className="size-3" /></Button>
      </form>
      <p className="text-[11px] text-muted-foreground">Every variant in the set has the same properties; adding one here needs the same property on the others.</p>
    </section>
  );
}

function VariantPicker({ node, set, byId, apply }: { node: DesignNode; set: DesignNode; byId: ReadonlyMap<string, DesignNode>; apply: Apply }) {
  const variants = [...byId.values()].filter((item) => item.parentId === set.id);
  const current = byId.get(node.componentId ?? '')?.variant ?? {};
  return (
    <section className={sectionStyle} aria-label="Variant">
      <SectionTitle>{set.name}</SectionTitle>
      {Object.keys(current).map((property) => {
        const values = [...new Set(variants.map((variant) => variant.variant?.[property]).filter((value): value is string => Boolean(value)))];
        return (
          <Row key={property} label={property}>
            <select className={selectStyle} aria-label={`Variant ${property}`} value={current[property]} onChange={(event) => apply([{ type: 'setVariant', id: node.id, property, value: event.currentTarget.value }])}>
              {values.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </Row>
        );
      })}
    </section>
  );
}

const propertyKindLabels: Record<ComponentProperty['kind'], string> = { boolean: 'Boolean', text: 'Text', instanceSwap: 'Instance swap' };

function ComponentProperties({ node, components, update }: { node: DesignNode; components: DesignNode[]; update: (patch: DesignPatch) => void }) {
  const properties = node.componentProperties ?? {};
  const [name, setName] = useState('');
  const [kind, setKind] = useState<ComponentProperty['kind']>('boolean');
  const others = components.filter((item) => item.id !== node.id);
  const add = () => {
    const label = name.trim();
    if (!label || label in properties) return;
    const defaultValue = kind === 'boolean' ? true : kind === 'text' ? 'Text' : others[0]?.id;
    if (defaultValue === undefined) return;
    update({ componentProperties: { ...properties, [label]: { kind, defaultValue } } });
    setName('');
  };
  return (
    <section className={sectionStyle} aria-label="Component properties">
      <SectionTitle>Properties</SectionTitle>
      {Object.entries(properties).map(([property, definition]) => (
        <div key={property} className="space-y-1 rounded-md bg-muted/40 p-1.5">
          <div className="flex items-center gap-1 text-xs">
            <span className="min-w-0 flex-1 truncate font-medium">{property}</span>
            <span className="text-muted-foreground">{propertyKindLabels[definition.kind]}</span>
            <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove property ${property}`} onClick={() => {
              const next = { ...properties };
              delete next[property];
              update({ componentProperties: next });
            }}><X className="size-3" /></Button>
          </div>
          <PropertyValueInput label={`${property} default`} definition={definition} value={definition.defaultValue} components={others}
            onChange={(defaultValue) => update({ componentProperties: { ...properties, [property]: { ...definition, defaultValue } } })} />
        </div>
      ))}
      <div className="flex gap-1">
        <input className={smallInput} aria-label="New component property name" data-unsaved={name.trim() ? 'a property name' : undefined} placeholder="Property name" value={name} maxLength={64} onChange={(event) => setName(event.currentTarget.value)} />
        <select className={`${inputStyle} h-7 text-xs`} aria-label="New component property type" value={kind} onChange={(event) => setKind(event.currentTarget.value as ComponentProperty['kind'])}>
          {(Object.keys(propertyKindLabels) as ComponentProperty['kind'][]).map((option) => <option key={option} value={option} disabled={option === 'instanceSwap' && !others.length}>{propertyKindLabels[option]}</option>)}
        </select>
        <Button type="button" variant="outline" size="icon-xs" aria-label="Add component property" disabled={!name.trim() || name.trim() in properties} onClick={add}><Plus className="size-3" /></Button>
      </div>
    </section>
  );
}

function PropertyValueInput({ label, definition, value, components, onChange }: {
  label: string; definition: ComponentProperty; value: string | boolean; components: DesignNode[]; onChange: (value: string | boolean) => void;
}) {
  if (definition.kind === 'boolean') {
    return <label className="flex items-center gap-2 text-xs"><input type="checkbox" aria-label={label} checked={value === true} onChange={(event) => onChange(event.currentTarget.checked)} />{value === true ? 'True' : 'False'}</label>;
  }
  if (definition.kind === 'text') return <TextField label={label} value={String(value)} onCommit={onChange} />;
  return (
    <select className={selectStyle} aria-label={label} value={String(value)} onChange={(event) => onChange(event.currentTarget.value)}>
      {components.map((component) => <option key={component.id} value={component.id}>{component.name}</option>)}
    </select>
  );
}

/** Link a layer inside a main component to one of its properties. */
function PropertyLinks({ node, owner, update }: { node: DesignNode; owner: DesignNode; update: (patch: DesignPatch) => void }) {
  const properties = Object.entries(owner.componentProperties ?? {});
  if (!properties.length) return null;
  const refs = node.propertyRefs ?? {};
  const link = (key: 'visible' | 'text' | 'componentId', kind: ComponentProperty['kind'], label: string) => (
    <Row label={label}>
      <select className={selectStyle} aria-label={`${label} property`} value={refs[key] ?? ''} onChange={(event) => {
        const next = { ...refs };
        if (event.currentTarget.value) next[key] = event.currentTarget.value; else delete next[key];
        update({ propertyRefs: next });
      }}>
        <option value="">Not linked</option>
        {properties.filter(([, definition]) => definition.kind === kind).map(([name]) => <option key={name} value={name}>{name}</option>)}
      </select>
    </Row>
  );
  return (
    <section className={sectionStyle} aria-label="Component property links">
      <SectionTitle>Linked to {owner.name}</SectionTitle>
      {link('visible', 'boolean', 'Visibility')}
      {node.kind === 'text' && link('text', 'text', 'Text')}
      {node.kind === 'instance' && link('componentId', 'instanceSwap', 'Instance')}
    </section>
  );
}

function InstanceProperties({ node, main, components, update }: { node: DesignNode; main: DesignNode; components: DesignNode[]; update: (patch: DesignPatch) => void }) {
  const properties = Object.entries(main.componentProperties ?? {});
  if (!properties.length) return null;
  const values = node.propertyValues ?? {};
  return (
    <section className={sectionStyle} aria-label="Instance properties">
      <SectionTitle>Properties</SectionTitle>
      {properties.map(([name, definition]) => (
        <Row key={name} label={name}>
          <PropertyValueInput label={name} definition={definition} value={values[name] ?? definition.defaultValue} components={components.filter((item) => item.id !== main.id)}
            onChange={(value) => update({ propertyValues: { ...values, [name]: value } })} />
        </Row>
      ))}
    </section>
  );
}

const weights = [100, 200, 300, 400, 500, 600, 700, 800, 900];

/** Styled ranges of a text layer: each overrides the layer's style for a run of characters. */
function TextRanges({ node, update }: { node: DesignNode; update: (patch: DesignPatch) => void }) {
  const ranges = node.textRanges ?? [];
  const length = Array.from(node.text ?? '').length;
  const change = (index: number, patch: Partial<TextRange> | null) => update({
    textRanges: patch === null ? ranges.filter((_, at) => at !== index) : ranges.map((range, at) => at === index ? clean({ ...range, ...patch }) : range),
  });
  // A new range takes the first run of characters without a style of its own.
  const add = () => {
    let start = 0;
    for (const range of [...ranges].sort((left, right) => left.start - right.start)) if (range.start <= start) start = Math.max(start, range.end);
    const end = Math.min(length, ...ranges.filter((range) => range.start >= start).map((range) => range.start));
    if (end <= start) return;
    update({ textRanges: [...ranges, { start, end, fontWeight: 700 }].sort((left, right) => left.start - right.start) });
  };
  return (
    <section className={sectionStyle} aria-label="Text styles in ranges">
      <div className="flex items-center justify-between"><SectionTitle>Mixed styles</SectionTitle>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Add styled range" disabled={!length || ranges.reduce((sum, range) => sum + range.end - range.start, 0) >= length} onClick={add}><Plus className="size-3" /></Button>
      </div>
      {ranges.map((range, index) => (
        <div key={`${range.start}-${range.end}-${index}`} className="space-y-1 rounded-md bg-muted/40 p-1.5" aria-label={`Range ${index + 1}`} role="group">
          <div className="flex items-center gap-1 text-xs">
            <span className="min-w-0 flex-1 truncate" title={Array.from(node.text ?? '').slice(range.start, range.end).join('')}>“{Array.from(node.text ?? '').slice(range.start, range.end).join('')}”</span>
            <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove range ${index + 1}`} onClick={() => change(index, null)}><X className="size-3" /></Button>
          </div>
          <div className="grid grid-cols-2 gap-1">
            <TextField label={`Range ${index + 1} start`} type="number" value={range.start} onCommit={(value) => change(index, { start: Math.max(0, Math.round(Number(value))) })} />
            <TextField label={`Range ${index + 1} end`} type="number" value={range.end} onCommit={(value) => change(index, { end: Math.min(length, Math.round(Number(value))) })} />
            <select className={selectStyle} aria-label={`Range ${index + 1} weight`} value={range.fontWeight ?? ''} onChange={(event) => change(index, { fontWeight: event.currentTarget.value ? Number(event.currentTarget.value) : undefined })}>
              <option value="">Layer weight</option>
              {weights.map((weight) => <option key={weight} value={weight}>{weight}</option>)}
            </select>
            <TextField label={`Range ${index + 1} size`} type="number" value={range.fontSize ?? ''} onCommit={(value) => change(index, { fontSize: value ? Number(value) : undefined })} />
            <select className={selectStyle} aria-label={`Range ${index + 1} decoration`} value={range.decoration ?? 'none'} onChange={(event) => change(index, { decoration: event.currentTarget.value as TextRange['decoration'] })}>
              <option value="none">No decoration</option><option value="underline">Underline</option><option value="strikethrough">Strikethrough</option>
            </select>
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" aria-label={`Range ${index + 1} italic`} checked={Boolean(range.italic)} onChange={(event) => change(index, { italic: event.currentTarget.checked })} />Italic</label>
          </div>
          <ColorInput label={`Range ${index + 1} color`} value={range.fill} fallback={node.fill ?? '#e8eaf2'} emptyLabel="Layer color" onCommit={(fill) => change(index, { fill })} onClear={() => change(index, { fill: undefined })} />
          <TextField label={`Range ${index + 1} font`} value={range.fontFamily ?? ''} onCommit={(value) => change(index, { fontFamily: value.trim() || undefined })} />
        </div>
      ))}
    </section>
  );
}

function clean(range: TextRange): TextRange {
  return Object.fromEntries(Object.entries(range).filter(([, value]) => value !== undefined && value !== '' && !(typeof value === 'number' && Number.isNaN(value)))) as TextRange;
}

function Bindings({ node, set, apply }: { node: DesignNode; set: VariableSet; apply: Apply }) {
  const properties = bindableProperties(node);
  const variables = Object.entries(set.variables);
  const [property, setProperty] = useState(properties[0] ?? 'fill');
  const candidates = variables.filter(([, variable]) => fits(variable, property));
  const [variableId, setVariableId] = useState('');
  if (!variables.length) return null;
  const chosen = candidates.some(([id]) => id === variableId) ? variableId : candidates[0]?.[0] ?? '';
  const bound = Object.entries(node.bindings ?? {});
  return (
    <section className={sectionStyle} aria-label="Variables">
      <SectionTitle>Variables</SectionTitle>
      {bound.map(([key, id]) => (
        <div key={key} className="flex items-center gap-1 text-xs">
          <span className="w-20 shrink-0 truncate text-muted-foreground">{propertyLabels[key] ?? key}</span>
          <span className="min-w-0 flex-1 truncate rounded bg-violet-500/15 px-1.5 py-0.5 text-violet-700 dark:text-violet-200">{set.variables[id]?.name ?? id}</span>
          <Button type="button" variant="ghost" size="icon-xs" aria-label={`Detach variable from ${propertyLabels[key] ?? key}`} title="Detach variable"
            onClick={() => apply([{ type: 'bindVariable', id: node.id, property: key, variableId: null }])}><X className="size-3" /></Button>
        </div>
      ))}
      <div className="grid grid-cols-[1fr_1fr_auto] gap-1">
        <select className={selectStyle} aria-label="Property to bind" value={property} onChange={(event) => setProperty(event.currentTarget.value)}>
          {properties.map((option) => <option key={option} value={option}>{propertyLabels[option]}</option>)}
        </select>
        <select className={selectStyle} aria-label="Variable to bind" value={chosen} onChange={(event) => setVariableId(event.currentTarget.value)} disabled={!candidates.length}>
          {!candidates.length && <option value="">No {propertyKinds[property]} variables</option>}
          {candidates.map(([id, variable]) => <option key={id} value={id}>{variable.name}</option>)}
        </select>
        <Button type="button" variant="outline" size="xs" disabled={!chosen} onClick={() => apply([{ type: 'bindVariable', id: node.id, property, variableId: chosen }])}>Bind</Button>
      </div>
    </section>
  );
}

function ModePicker({ label, modes = {}, set, onChange }: { label: string; modes?: Record<string, string>; set: VariableSet; onChange: (collectionId: string, modeId: string | null) => void }) {
  return (
    <section className={sectionStyle} aria-label={label}>
      <SectionTitle>{label}</SectionTitle>
      {Object.entries(set.collections).filter(([, collection]) => collection.modes.length > 1).map(([id, collection]) => (
        <Row key={id} label={collection.name}>
          <select className={selectStyle} aria-label={`${collection.name} mode`} value={modes[id] ?? ''} onChange={(event) => onChange(id, event.currentTarget.value || null)}>
            <option value="">Auto ({collection.modes[0].name})</option>
            {collection.modes.map((mode) => <option key={mode.id} value={mode.id}>{mode.name}</option>)}
          </select>
        </Row>
      ))}
    </section>
  );
}

const kindLabels: Record<VariableKind, string> = { color: 'Color', number: 'Number', string: 'String', boolean: 'Boolean' };

/** The local variables panel: collections, modes and variables with a value per mode, and the page's modes. */
export function VariablesPanel({ variables, pageId, pageModes, busy, apply }: {
  variables?: Variables; pageId: string; pageModes?: Record<string, string>; busy: boolean; apply: Apply;
}) {
  const set = useMemo(() => normalize(variables), [variables]);
  const collectionIds = Object.keys(set.collections);
  const [chosen, setChosen] = useState('');
  const collectionId = collectionIds.includes(chosen) ? chosen : collectionIds[0];
  const collection = collectionId ? set.collections[collectionId] : undefined;
  const [kind, setKind] = useState<VariableKind>('color');
  const save = (next: VariableSet) => apply([{ type: 'setVariables', variables: next }]);
  const rows = Object.entries(set.variables).filter(([, variable]) => variable.collectionId === collectionId);
  return (
    <section aria-label="Local variables" className="space-y-2 text-xs">
      <div className="flex items-center gap-1">
        <select className={selectStyle} aria-label="Variable collection" value={collectionId ?? ''} onChange={(event) => setChosen(event.currentTarget.value)} disabled={!collectionIds.length}>
          {!collectionIds.length && <option value="">No collections</option>}
          {collectionIds.map((id) => <option key={id} value={id}>{set.collections[id].name}</option>)}
        </select>
        <Button type="button" variant="outline" size="icon-xs" aria-label="Create variable collection" title="Create collection" disabled={busy}
          onClick={() => { const id = newId(); setChosen(id); save(addCollection(set, id, `Collection ${collectionIds.length + 1}`, newId())); }}><Plus className="size-3" /></Button>
      </div>
      {collection && collectionId && (
        <>
          <div className="flex items-center gap-1">
            <TextField label="Collection name" value={collection.name} onCommit={(name) => name.trim() && save(renameCollection(set, collectionId, name.trim()))} />
            <Button type="button" variant="ghost" size="icon-xs" aria-label="Delete variable collection" title="Delete collection" disabled={busy} onClick={() => save(removeCollection(set, collectionId))}><Trash2 className="size-3" /></Button>
          </div>
          <div className="space-y-1" role="group" aria-label="Modes">
            <div className="flex items-center justify-between"><span className="font-semibold">Modes</span>
              <Button type="button" variant="ghost" size="icon-xs" aria-label="Add mode" title="Add mode" disabled={busy || collection.modes.length >= 40}
                onClick={() => save(addMode(set, collectionId, newId(), `Mode ${collection.modes.length + 1}`))}><Plus className="size-3" /></Button>
            </div>
            {collection.modes.map((mode) => (
              <div key={mode.id} className="flex items-center gap-1">
                <TextField label={`Mode ${mode.name} name`} value={mode.name} onCommit={(name) => name.trim() && save(renameMode(set, collectionId, mode.id, name.trim()))} />
                <Button type="button" variant="ghost" size="icon-xs" aria-label={`Delete mode ${mode.name}`} disabled={busy || collection.modes.length < 2} onClick={() => save(removeMode(set, collectionId, mode.id))}><X className="size-3" /></Button>
              </div>
            ))}
            {collection.modes.length > 1 && (
              <Row label="This page">
                <select className={selectStyle} aria-label={`Page mode for ${collection.name}`} value={pageModes?.[collectionId] ?? ''} disabled={busy}
                  onChange={(event) => apply([{ type: 'setVariableMode', pageId, collectionId, modeId: event.currentTarget.value || null }])}>
                  <option value="">Auto ({collection.modes[0].name})</option>
                  {collection.modes.map((mode) => <option key={mode.id} value={mode.id}>{mode.name}</option>)}
                </select>
              </Row>
            )}
          </div>
          <div className="space-y-1" role="group" aria-label="Variables in collection">
            <div className="flex items-center gap-1">
              <span className="flex-1 font-semibold">Variables</span>
              <select className={`${inputStyle} h-7 text-xs`} aria-label="New variable type" value={kind} onChange={(event) => setKind(event.currentTarget.value as VariableKind)}>
                {(Object.keys(kindLabels) as VariableKind[]).map((option) => <option key={option} value={option}>{kindLabels[option]}</option>)}
              </select>
              <Button type="button" variant="outline" size="icon-xs" aria-label="Create variable" title="Create variable" disabled={busy}
                onClick={() => save(addVariable(set, newId(), collectionId, kind, `${kind}-${rows.length + 1}`))}><Plus className="size-3" /></Button>
            </div>
            {!rows.length && <p className="text-muted-foreground">No variables yet.</p>}
            {rows.map(([id, variable]) => (
              <VariableRow key={id} id={id} variable={variable} set={set} modes={collection.modes} busy={busy} save={save} />
            ))}
          </div>
        </>
      )}
      {!collection && <p className="text-muted-foreground">Variables hold colors, numbers, strings and booleans that layers bind to. Modes switch their values, for example Light and Dark.</p>}
    </section>
  );
}

function VariableRow({ id, variable, set, modes, busy, save }: { id: string; variable: Variable; set: VariableSet; modes: { id: string; name: string }[]; busy: boolean; save: (next: VariableSet) => void }) {
  const aliases = Object.entries(set.variables).filter(([other, candidate]) => other !== id && candidate.kind === variable.kind);
  return (
    <div className="space-y-1 rounded-md bg-muted/40 p-1.5" role="group" aria-label={`Variable ${variable.name}`}>
      <div className="flex items-center gap-1">
        <TextField label={`Variable ${variable.name} name`} value={variable.name} onCommit={(name) => name.trim() && save(updateVariable(set, id, { name: name.trim() }))} />
        <span className="shrink-0 text-muted-foreground">{kindLabels[variable.kind]}</span>
        <Button type="button" variant="ghost" size="icon-xs" aria-label={`Delete variable ${variable.name}`} disabled={busy} onClick={() => save(removeVariable(set, id))}><Trash2 className="size-3" /></Button>
      </div>
      {modes.map((mode) => {
        const value = variable.values[mode.id];
        const alias = typeof value === 'object' ? value.alias : '';
        const label = `${variable.name} in ${mode.name}`;
        return (
          <div key={mode.id} className="grid grid-cols-[4rem_1fr] items-center gap-1">
            <span className="truncate text-muted-foreground">{mode.name}</span>
            <div className="flex min-w-0 items-center gap-1">
              {alias ? <span className="min-w-0 flex-1 truncate rounded bg-violet-500/15 px-1.5 py-0.5 text-violet-700 dark:text-violet-200">{displayValue(set, value)}</span>
                : <ValueInput label={label} kind={variable.kind} value={value} onChange={(next) => save(setValue(set, id, mode.id, next))} />}
              <select className={`${inputStyle} h-7 w-8 shrink-0 px-0 text-xs`} aria-label={`${label} alias`} title="Use another variable" value={alias}
                onChange={(event) => save(setValue(set, id, mode.id, event.currentTarget.value ? { alias: event.currentTarget.value } : displayLiteral(set, value, variable.kind)))}>
                <option value="">Value</option>
                {aliases.map(([other, candidate]) => <option key={other} value={other}>{candidate.name}</option>)}
              </select>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function displayLiteral(set: VariableSet, value: VariableValue | undefined, kind: VariableKind): VariableValue {
  if (value !== undefined && typeof value !== 'object') return value;
  const resolved = value && typeof value === 'object' ? resolveFirst(set, value.alias) : undefined;
  return resolved ?? (kind === 'color' ? '#000000' : kind === 'number' ? 0 : kind === 'boolean' ? true : '');
}

function resolveFirst(set: VariableSet, id: string): VariableValue | undefined {
  const variable = set.variables[id];
  const mode = variable && set.collections[variable.collectionId]?.modes[0]?.id;
  const value = mode ? variable.values[mode] : undefined;
  return value && typeof value === 'object' ? resolveFirst(set, value.alias) : value;
}

function ValueInput({ label, kind, value, onChange }: { label: string; kind: VariableKind; value: VariableValue | undefined; onChange: (value: VariableValue) => void }) {
  if (kind === 'color') return <div className="min-w-0 flex-1"><ColorInput label={label} value={typeof value === 'string' ? value : undefined} fallback="#000000" onCommit={onChange} /></div>;
  if (kind === 'boolean') return <input type="checkbox" aria-label={label} checked={value === true} onChange={(event) => onChange(event.currentTarget.checked)} />;
  if (kind === 'number') return <TextField label={label} type="number" value={typeof value === 'number' ? value : 0} onCommit={(next) => { const number = Number(next); if (Number.isFinite(number)) onChange(number); }} />;
  return <TextField label={label} value={typeof value === 'string' ? value : ''} onCommit={onChange} />;
}

// ---- Prototype ----------------------------------------------------------------------------------------------

const defaultTransition: Transition = { kind: 'dissolve', duration: 300, easing: 'easeOut' };

/** The Prototype tab: interactions of the selected layer, scrolling of a frame, and the page's flows. */
export function PrototypePanel({ node, nodes, variables, flows, pageId, busy, apply, onPresent }: {
  node?: DesignNode; nodes: DesignNode[]; variables?: Variables; flows: Flow[]; pageId: string; busy: boolean; apply: Apply; onPresent: (start?: string) => void;
}) {
  const screens = nodes.filter((item) => !item.parentId && ['frame', 'component', 'instance', 'section'].includes(item.kind));
  const nameOf = (id: string) => nodes.find((item) => item.id === id)?.name ?? 'Missing layer';
  const reactions = node?.reactions ?? [];
  const setReactions = (next: Reaction[]) => node && apply([{ type: 'updateNode', id: node.id, patch: { reactions: next } }]);
  const topFrame = node && !node.parentId && ['frame', 'component', 'instance'].includes(node.kind) ? node : undefined;
  const set = normalize(variables);
  return (
    <div className="text-xs">
      <section className={sectionStyle} aria-label="Flows">
        <div className="flex items-center justify-between">
          <SectionTitle>Flows</SectionTitle>
          <Button type="button" variant="ghost" size="icon-xs" aria-label="Add flow starting point" title="Add flow starting point" disabled={busy || !screens.length}
            onClick={() => apply([{ type: 'setFlows', pageId, flows: [...flows, { id: newId(), name: `Flow ${flows.length + 1}`, startId: topFrame?.id ?? screens[0].id }] }])}><Plus className="size-3" /></Button>
        </div>
        {!flows.length && <p className="text-muted-foreground">{screens.length ? 'Add a starting point to present a flow.' : 'Add a frame to the page to prototype.'}</p>}
        {flows.map((flow, index) => (
          <div key={flow.id} className="flex items-center gap-1" role="group" aria-label={`Flow ${flow.name}`}>
            <TextField label={`Flow ${index + 1} name`} value={flow.name} onCommit={(name) => name.trim() && apply([{ type: 'setFlows', pageId, flows: flows.map((item) => item.id === flow.id ? { ...item, name: name.trim() } : item) }])} />
            <select className={selectStyle} aria-label={`Flow ${index + 1} start`} value={flow.startId} onChange={(event) => apply([{ type: 'setFlows', pageId, flows: flows.map((item) => item.id === flow.id ? { ...item, startId: event.currentTarget.value } : item) }])}>
              {screens.map((screen) => <option key={screen.id} value={screen.id}>{screen.name}</option>)}
            </select>
            <Button type="button" variant="ghost" size="icon-xs" aria-label={`Present ${flow.name}`} title="Present" onClick={() => onPresent(flow.startId)}><Play className="size-3" /></Button>
            <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove flow ${flow.name}`} disabled={busy} onClick={() => apply([{ type: 'setFlows', pageId, flows: flows.filter((item) => item.id !== flow.id) }])}><X className="size-3" /></Button>
          </div>
        ))}
        <Button type="button" variant="outline" size="xs" disabled={!screens.length} onClick={() => onPresent(topFrame?.id)}><Play className="size-3" />Present</Button>
      </section>
      {!node && <p className="p-3 text-muted-foreground">Select a layer to add interactions.</p>}
      {node && (
        <section className={sectionStyle} aria-label="Interactions">
          <div className="flex items-center justify-between">
            <SectionTitle>Interactions</SectionTitle>
            <Button type="button" variant="ghost" size="icon-xs" aria-label="Add interaction" title="Add interaction" disabled={busy || reactions.length >= 32}
              onClick={() => {
                const destination = screens.find((screen) => screen.id !== (topFrame?.id ?? rootOf(nodes, node)))?.id;
                const action: PrototypeAction = destination ? { type: 'navigate', destination, transition: defaultTransition } : { type: 'back' };
                setReactions([...reactions, { trigger: { type: 'click' }, actions: [action] }]);
              }}><Plus className="size-3" /></Button>
          </div>
          {!reactions.length && <p className="text-muted-foreground">No interactions.</p>}
          {reactions.map((reaction, index) => (
            <ReactionEditor key={index} index={index} reaction={reaction} screens={screens} nodes={nodes} set={set} nameOf={nameOf}
              onChange={(next) => setReactions(reactions.map((item, at) => at === index ? next : item))}
              onRemove={() => setReactions(reactions.filter((_, at) => at !== index))} />
          ))}
        </section>
      )}
      {topFrame && (
        <section className={sectionStyle} aria-label="Scroll behavior">
          <SectionTitle>Scroll behavior</SectionTitle>
          <Row label="Overflow">
            <select className={selectStyle} aria-label="Overflow scrolling" value={topFrame.overflow ?? ''} onChange={(event) => apply([{ type: 'updateNode', id: topFrame.id, patch: { overflow: (event.currentTarget.value || null) as DesignPatch['overflow'] } }])}>
              <option value="">No scrolling</option><option value="vertical">Vertical</option><option value="horizontal">Horizontal</option><option value="both">Both directions</option>
            </select>
          </Row>
        </section>
      )}
    </div>
  );
}

function rootOf(nodes: DesignNode[], node: DesignNode): string {
  const byId = new Map(nodes.map((item) => [item.id, item]));
  let current = node;
  while (current.parentId && byId.get(current.parentId)) current = byId.get(current.parentId)!;
  return current.id;
}

function ReactionEditor({ index, reaction, screens, nodes, set, nameOf, onChange, onRemove }: {
  index: number; reaction: Reaction; screens: DesignNode[]; nodes: DesignNode[]; set: VariableSet; nameOf: (id: string) => string;
  onChange: (reaction: Reaction) => void; onRemove: () => void;
}) {
  const label = `Interaction ${index + 1}`;
  const setTrigger = (type: Trigger['type']) => onChange({ ...reaction, trigger: type === 'afterDelay' ? { type, delay: 800 } : type === 'key' ? { type, key: 'Enter' } : { type } as Trigger });
  return (
    <div className="space-y-1 rounded-md bg-muted/40 p-1.5" role="group" aria-label={label}>
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate" title={describe(reaction, nameOf)}>{describe(reaction, nameOf)}</span>
        <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove ${label}`} onClick={onRemove}><Trash2 className="size-3" /></Button>
      </div>
      <select className={selectStyle} aria-label={`${label} trigger`} value={reaction.trigger.type} onChange={(event) => setTrigger(event.currentTarget.value as Trigger['type'])}>
        {(Object.keys(triggerLabels) as Trigger['type'][]).map((type) => <option key={type} value={type}>{triggerLabels[type]}</option>)}
      </select>
      {reaction.trigger.type === 'afterDelay' && <Row label="Delay (ms)"><TextField label={`${label} delay`} type="number" value={reaction.trigger.delay} onCommit={(value) => onChange({ ...reaction, trigger: { type: 'afterDelay', delay: Math.max(0, Math.min(600000, Math.round(Number(value) || 0))) } })} /></Row>}
      {reaction.trigger.type === 'key' && <Row label="Key"><TextField label={`${label} key`} value={reaction.trigger.key} onCommit={(value) => value && onChange({ ...reaction, trigger: { type: 'key', key: value.slice(0, 32) } })} /></Row>}
      {reaction.actions.map((action, at) => (
        <ActionEditor key={at} label={`${label} action ${at + 1}`} action={action} screens={screens} nodes={nodes} set={set}
          onChange={(next) => onChange({ ...reaction, actions: reaction.actions.map((item, position) => position === at ? next : item) })}
          onRemove={reaction.actions.length > 1 ? () => onChange({ ...reaction, actions: reaction.actions.filter((_, position) => position !== at) }) : undefined} />
      ))}
      <Button type="button" variant="ghost" size="xs" disabled={reaction.actions.length >= 16} onClick={() => onChange({ ...reaction, actions: [...reaction.actions, { type: 'back' }] })}><Plus className="size-3" />Add action</Button>
    </div>
  );
}

/** The actions a condition runs when it holds (then) or not (otherwise): each editable, nested conditions included. */
function ActionList({ label, title, actions, screens, nodes, set, depth, allowEmpty, onChange }: {
  label: string; title: string; actions: PrototypeAction[]; screens: DesignNode[]; nodes: DesignNode[]; set: VariableSet; depth: number; allowEmpty: boolean;
  onChange: (actions: PrototypeAction[]) => void;
}) {
  return (
    <div className="space-y-1" role="group" aria-label={label}>
      <span className="font-semibold text-muted-foreground">{title}</span>
      {actions.map((item, at) => (
        <ActionEditor key={at} label={`${label} action ${at + 1}`} action={item} screens={screens} nodes={nodes} set={set} depth={depth}
          onChange={(next) => onChange(actions.map((existing, position) => position === at ? next : existing))}
          onRemove={allowEmpty || actions.length > 1 ? () => onChange(actions.filter((_, position) => position !== at)) : undefined} />
      ))}
      {!actions.length && <p className="text-muted-foreground">Nothing happens.</p>}
      <Button type="button" variant="ghost" size="xs" aria-label={`Add ${label} action`} disabled={actions.length >= 16} onClick={() => onChange([...actions, { type: 'back' }])}><Plus className="size-3" />Add action</Button>
    </div>
  );
}

function ActionEditor({ label, action, screens, nodes, set, depth = 0, onChange, onRemove }: {
  label: string; action: PrototypeAction; screens: DesignNode[]; nodes: DesignNode[]; set: VariableSet; depth?: number; onChange: (action: PrototypeAction) => void; onRemove?: () => void;
}) {
  const variables = Object.entries(set.variables);
  // Change to leads to a variant: a main component inside a component set.
  const variants = nodes.filter((item) => item.kind === 'component' && nodes.some((parent) => parent.id === item.parentId && parent.kind === 'componentSet'));
  const setType = (type: PrototypeAction['type']) => {
    const destination = 'destination' in action && action.type !== 'changeTo' ? action.destination : screens[0]?.id ?? '';
    const variableId = variables[0]?.[0] ?? '';
    const next: PrototypeAction | undefined = {
      navigate: destination ? { type: 'navigate', destination, transition: defaultTransition } as PrototypeAction : undefined,
      back: { type: 'back' } as PrototypeAction,
      openOverlay: destination ? { type: 'openOverlay', destination, transition: { kind: 'dissolve', duration: 300, easing: 'easeOut' }, closeOnOutside: true } as PrototypeAction : undefined,
      closeOverlay: { type: 'closeOverlay' } as PrototypeAction,
      scrollTo: destination ? { type: 'scrollTo', destination } as PrototypeAction : undefined,
      openUrl: { type: 'openUrl', url: 'https://' } as PrototypeAction,
      setVariable: variableId ? { type: 'setVariable', variableId, value: defaultFor(set, variableId) } as PrototypeAction : undefined,
      conditional: variableId ? { type: 'conditional', variableId, equals: defaultFor(set, variableId), then: [{ type: 'back' }], otherwise: [] } as PrototypeAction : undefined,
      changeTo: variants[0] ? { type: 'changeTo', destination: variants[0].id, transition: { kind: 'smartAnimate', duration: 300, easing: 'easeOut' } } as PrototypeAction : undefined,
    }[type];
    if (next) onChange(next);
  };
  const destinations = action.type === 'scrollTo' ? nodes.filter((item) => item.parentId) : action.type === 'changeTo' ? variants : screens;
  return (
    <div className="space-y-1 border-l-2 border-violet-500/40 pl-1.5" role="group" aria-label={label}>
      <div className="flex items-center gap-1">
        <select className={selectStyle} aria-label={`${label} type`} value={action.type} onChange={(event) => setType(event.currentTarget.value as PrototypeAction['type'])}>
          {(Object.keys(actionLabels) as PrototypeAction['type'][]).map((type) => (
            <option key={type} value={type} disabled={((type === 'setVariable' || type === 'conditional') && !variables.length) || (type === 'conditional' && depth >= 4) || (type === 'changeTo' && !variants.length) || (['navigate', 'openOverlay', 'scrollTo'].includes(type) && !screens.length)}>{actionLabels[type]}</option>
          ))}
        </select>
        {onRemove && <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove ${label}`} onClick={onRemove}><X className="size-3" /></Button>}
      </div>
      {'destination' in action && (
        <select className={selectStyle} aria-label={`${label} destination`} value={action.destination} onChange={(event) => onChange({ ...action, destination: event.currentTarget.value })}>
          {destinations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      )}
      {action.type === 'openUrl' && <TextField label={`${label} URL`} value={action.url} onCommit={(url) => onChange({ ...action, url: url.trim() })} />}
      {action.type === 'openOverlay' && (
        <label className="flex items-center gap-1"><input type="checkbox" aria-label={`${label} close when clicking outside`} checked={action.closeOnOutside ?? true} onChange={(event) => onChange({ ...action, closeOnOutside: event.currentTarget.checked })} />Close when clicking outside</label>
      )}
      {(action.type === 'setVariable' || action.type === 'conditional') && (
        <>
          <select className={selectStyle} aria-label={`${label} variable`} value={action.variableId} onChange={(event) => {
            const variableId = event.currentTarget.value;
            onChange(action.type === 'setVariable' ? { ...action, variableId, value: defaultFor(set, variableId) } : { ...action, variableId, equals: defaultFor(set, variableId) });
          }}>
            {variables.map(([id, variable]) => <option key={id} value={id}>{variable.name}</option>)}
          </select>
          {set.variables[action.variableId] && (
            <ValueInput label={`${label} ${action.type === 'setVariable' ? 'value' : 'equals'}`} kind={set.variables[action.variableId].kind}
              value={action.type === 'setVariable' ? action.value : action.equals}
              onChange={(value) => onChange(action.type === 'setVariable' ? { ...action, value } : { ...action, equals: value })} />
          )}
          {action.type === 'conditional' && (
            <>
              <ActionList label={`${label} then`} title="Then" actions={action.then} screens={screens} nodes={nodes} set={set} depth={depth + 1} allowEmpty={false}
                onChange={(then) => onChange({ ...action, then })} />
              <ActionList label={`${label} otherwise`} title="Otherwise" actions={action.otherwise ?? []} screens={screens} nodes={nodes} set={set} depth={depth + 1} allowEmpty
                onChange={(otherwise) => onChange({ ...action, otherwise })} />
            </>
          )}
        </>
      )}
      {(action.type === 'navigate' || action.type === 'openOverlay' || action.type === 'changeTo') && (
        <TransitionEditor label={label} transition={action.transition ?? { kind: 'instant', duration: 0, easing: 'linear' }} onChange={(transition) => onChange({ ...action, transition })} />
      )}
    </div>
  );
}

function defaultFor(set: VariableSet, id: string): VariableValue {
  const kind = set.variables[id]?.kind ?? 'boolean';
  return kind === 'color' ? '#000000' : kind === 'number' ? 0 : kind === 'boolean' ? true : '';
}

function TransitionEditor({ label, transition, onChange }: { label: string; transition: Transition; onChange: (transition: Transition) => void }) {
  const directional = ['moveIn', 'moveOut', 'push', 'slideIn', 'slideOut'].includes(transition.kind);
  return (
    <div className="grid grid-cols-2 gap-1">
      <select className={selectStyle} aria-label={`${label} animation`} value={transition.kind} onChange={(event) => onChange({ ...transition, kind: event.currentTarget.value as Transition['kind'], duration: event.currentTarget.value === 'instant' ? 0 : transition.duration || 300 })}>
        {(Object.keys(transitionLabels) as Transition['kind'][]).map((kind) => <option key={kind} value={kind}>{transitionLabels[kind]}</option>)}
      </select>
      {directional ? (
        <select className={selectStyle} aria-label={`${label} direction`} value={transition.direction ?? 'left'} onChange={(event) => onChange({ ...transition, direction: event.currentTarget.value as Transition['direction'] })}>
          <option value="left">Left</option><option value="right">Right</option><option value="up">Up</option><option value="down">Down</option>
        </select>
      ) : <span />}
      {transition.kind !== 'instant' && (
        <>
          <select className={selectStyle} aria-label={`${label} easing`} value={transition.easing} onChange={(event) => onChange({ ...transition, easing: event.currentTarget.value as Easing })}>
            {(Object.keys(easingLabels) as Easing[]).map((easing) => <option key={easing} value={easing}>{easingLabels[easing]}</option>)}
          </select>
          <TextField label={`${label} duration`} type="number" value={transition.duration} onCommit={(value) => onChange({ ...transition, duration: Math.max(0, Math.min(10000, Math.round(Number(value) || 0))) })} />
        </>
      )}
    </div>
  );
}

// ---- Dev Mode -----------------------------------------------------------------------------------------------

/** Handoff: mark a frame, section or component ready for development (or completed), and keep notes for developers. */
function HandoffSection({ node, onUpdate }: { node: DesignNode; onUpdate: (patch: DesignPatch) => void }) {
  const [note, setNote] = useState('');
  const notes = node.annotations ?? [];
  const statusable = ['frame', 'section', 'component', 'componentSet'].includes(node.kind);
  return (
    <section className={sectionStyle} aria-label="Handoff">
      <SectionTitle>Handoff</SectionTitle>
      {statusable && (
        <label className="flex items-center justify-between gap-2 text-muted-foreground">Status
          <select aria-label="Development status" className="h-7 rounded-md bg-muted/60 px-1.5 text-xs text-foreground" value={node.devStatus ?? ''}
            onChange={(event) => onUpdate({ devStatus: (event.currentTarget.value || null) as DesignNode['devStatus'] | null })}>
            <option value="">In design</option>
            <option value="ready">Ready for development</option>
            <option value="completed">Completed</option>
          </select>
        </label>
      )}
      {node.devStatus && <p role="status" className="rounded bg-emerald-500/15 px-2 py-1 text-emerald-700 dark:text-emerald-300">{node.devStatus === 'ready' ? 'Ready for development' : 'Completed'}</p>}
      <ul aria-label="Annotations" className="space-y-1">
        {notes.map((text, index) => (
          <li key={`${index}-${text}`} className="flex items-start gap-1 rounded bg-muted/50 p-1.5">
            <p className="min-w-0 flex-1 whitespace-pre-wrap text-foreground">{text}</p>
            <button type="button" aria-label={`Remove annotation ${index + 1}`} className="text-muted-foreground hover:text-foreground"
              onClick={() => onUpdate({ annotations: notes.filter((_, at) => at !== index) })}>×</button>
          </li>
        ))}
      </ul>
      {notes.length < 20 && (
        <form className="flex gap-1" onSubmit={(event) => { event.preventDefault(); if (note.trim()) { onUpdate({ annotations: [...notes, note.trim()] }); setNote(''); } }}>
          <input aria-label="New annotation" placeholder="Add a note for developers" className="h-7 min-w-0 flex-1 rounded-md bg-muted/60 px-1.5 text-xs text-foreground" value={note} maxLength={2000} onChange={(event) => setNote(event.currentTarget.value)} />
          <button type="submit" className="rounded-md border border-border px-2 text-xs" disabled={!note.trim()}>Add</button>
        </form>
      )}
    </section>
  );
}

function CodeBlock({ label, code }: { label: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <span className="font-semibold">{label}</span>
        <Button type="button" variant="ghost" size="icon-xs" aria-label={`Copy ${label}`} title="Copy" onClick={() => {
          void navigator.clipboard?.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
        }}><Copy className="size-3" /></Button>
      </div>
      <pre aria-label={`${label} code`} className="max-h-60 overflow-auto rounded-md bg-muted/60 p-2 font-mono text-[11px] leading-4 whitespace-pre">{code}</pre>
      {copied && <p role="status" className="text-muted-foreground">Copied.</p>}
    </div>
  );
}

/** Dev Mode: the selected layer's measurements, CSS and Flutter code, tokens and colors, then export. */
export function DevPanel({ node, parent, variables, layoutNotes = [], exportSlot, onUpdate }: { layoutNotes?: LayoutNote[]; node?: DesignNode; parent?: DesignNode; variables?: Variables; exportSlot?: ReactNode; onUpdate?: (patch: DesignPatch) => void }) {
  if (!node) return <p className="p-3 text-xs text-muted-foreground">Select a layer to inspect its measurements and code. Hold Alt (Option) over another layer on the canvas to measure distances.</p>;
  const tokens = tokensFor(node, variables);
  const colors = [...new Set([node.fill, node.stroke, ...(node.gradient?.stops.map((stop) => stop.color) ?? []), ...(node.shadows?.map((shadow) => shadow.color) ?? [])].filter((value): value is string => Boolean(value)))];
  const round = (value: number) => Math.round(value * 100) / 100;
  return (
    <div className="text-xs">
      <section className={sectionStyle} aria-label="Inspect">
        <SectionTitle>{node.name}</SectionTitle>
        <dl className="grid grid-cols-[4.5rem_1fr] gap-x-2 gap-y-1">
          <dt className="text-muted-foreground">Width</dt><dd>{round(node.width)}</dd>
          <dt className="text-muted-foreground">Height</dt><dd>{round(node.height)}</dd>
          <dt className="text-muted-foreground">Left</dt><dd>{round(node.x - (parent?.x ?? 0))}</dd>
          <dt className="text-muted-foreground">Top</dt><dd>{round(node.y - (parent?.y ?? 0))}</dd>
          {node.rotation ? <><dt className="text-muted-foreground">Rotation</dt><dd>{round(node.rotation)}°</dd></> : null}
          {node.cornerRadii || node.cornerRadius ? <><dt className="text-muted-foreground">Radius</dt><dd>{node.cornerRadii ? node.cornerRadii.map(round).join(' ') : round(node.cornerRadius)}</dd></> : null}
          {node.opacity < 1 ? <><dt className="text-muted-foreground">Opacity</dt><dd>{round(node.opacity * 100)}%</dd></> : null}
        </dl>
      </section>
      {onUpdate && <HandoffSection node={node} onUpdate={onUpdate} />}
      {tokens.length > 0 && (
        <section className={sectionStyle} aria-label="Tokens">
          <SectionTitle>Variables</SectionTitle>
          <ul className="space-y-1">
            {tokens.map((token) => <li key={token.property} className="flex gap-1"><span className="w-20 shrink-0 text-muted-foreground">{propertyLabels[token.property] ?? token.property}</span><span className="min-w-0 flex-1 truncate">{token.name}</span><span className="truncate text-muted-foreground">{token.value}</span></li>)}
          </ul>
        </section>
      )}
      {colors.length > 0 && (
        <section className={sectionStyle} aria-label="Colors">
          <SectionTitle>Colors</SectionTitle>
          <ul className="space-y-1">
            {colors.map((color) => <li key={color} className="flex items-center gap-2"><span aria-hidden className="size-3.5 rounded-sm border border-border" style={{ background: color }} />{color}</li>)}
          </ul>
        </section>
      )}
      <section className={`${sectionStyle} space-y-3`} aria-label="Code">
        <CodeBlock label="CSS" code={cssFor(node, variables)} />
        <CodeBlock label="Flutter" code={flutterFor(node, variables)} />
      </section>
      {layoutNotes.length > 0 && (
        <section className={sectionStyle} aria-label="Different in Flutter">
          <SectionTitle>Different in Flutter</SectionTitle>
          <ul className="space-y-2 leading-4 text-muted-foreground">
            {layoutNotes.map((note) => <li key={note.id + note.reason}>{note.id !== node.id && <span className="font-medium text-foreground">{note.name}: </span>}{note.reason}</li>)}
          </ul>
        </section>
      )}
      {exportSlot}
    </div>
  );
}
