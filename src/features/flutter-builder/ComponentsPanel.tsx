'use client';

import { useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { BuilderDocument, BuilderOperation, Component, Page } from '@/lib/flutter-builder/model';
import { type ComponentCallback, type VarType } from '@/lib/flutter-builder/logic';
import { Select } from './Select';
import { TypeOptions } from './TypesPanel';

const inputStyle = 'h-8 w-full min-w-0 rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary';
const namePattern = /^[A-Z][A-Za-z0-9]{0,63}$/;
/** A typed name becomes a component name: words joined in PascalCase, like the reference. */
export const componentName = (raw: string) => raw.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean)
  .map((word) => word[0].toUpperCase() + word.slice(1)).join('');
const instanceCount = (document: BuilderDocument, id: string) => Object.values(document.widgets).filter((widget) => widget.type === 'ComponentInstance' && widget.props.component === id).length;

/** The app's components, opened for editing like pages, and a field to create one. */
export function ComponentsPanel({ document, current, busy, apply, onOpen }: {
  document: BuilderDocument; current?: string; busy: boolean;
  apply: (operations: BuilderOperation[], after?: () => void) => void; onOpen: (id: string) => void;
}) {
  const [name, setName] = useState('');
  const components = document.components ?? [];
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next = componentName(name);
    if (!next) return;
    const id = crypto.randomUUID();
    apply([{ type: 'addComponent', id, rootId: crypto.randomUUID(), name: next, widgetType: 'Container' }], () => { setName(''); onOpen(id); });
  };
  return (
    <section aria-label="Components" className="space-y-1">
      <h2 className="px-1 text-xs font-semibold">Components</h2>
      {components.length > 0 && (
        <ul className="space-y-0.5">{components.map((component) => (
          <li key={component.id}>
            <button type="button" aria-pressed={component.id === current} aria-label={`Open component ${component.name}`}
              className="flex w-full items-center gap-1 truncate rounded px-2 py-1 text-left text-sm hover:bg-muted aria-pressed:bg-muted" onClick={() => onOpen(component.id)}>
              <span className="truncate">{component.name}</span>
              <span className="ml-auto text-[10px] text-muted-foreground">{instanceCount(document, component.id)} used</span>
            </button>
          </li>
        ))}</ul>
      )}
      <form className="flex gap-1" onSubmit={submit}>
        <input className={inputStyle} placeholder="New component" aria-label="New component name" value={name} maxLength={64} onChange={(event) => setName(event.target.value)} />
        <Button type="submit" variant="outline" size="icon-sm" aria-label="Add component" disabled={busy || !componentName(name)}><Plus className="size-4" /></Button>
      </form>
    </section>
  );
}

/** Name and delete the component being edited. */
export function ComponentProperties({ document, component, busy, apply, onDeleted }: {
  document: BuilderDocument; component: Page; busy: boolean;
  apply: (operations: BuilderOperation[], after?: () => void) => void; onDeleted: () => void;
}) {
  const uses = instanceCount(document, component.id);
  return (
    <form className="space-y-2 border-b border-border p-3" onSubmit={(event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const name = componentName(String(new FormData(event.currentTarget).get('name')));
      if (name && name !== component.name) apply([{ type: 'updateComponent', id: component.id, name }]);
    }}>
      <label className="grid gap-1 text-xs text-muted-foreground">Component name<input name="name" className={`${inputStyle} font-mono`} defaultValue={component.name} maxLength={64} /></label>
      <p className="text-[11px] text-muted-foreground">Placed {uses} time{uses === 1 ? '' : 's'}. Generated as {component.name}Widget in lib/vibeforge/components.</p>
      <div className="flex flex-wrap gap-1">
        <Button type="submit" size="xs" variant="outline" disabled={busy}>Save component</Button>
        <Button type="button" size="xs" variant="ghost" disabled={busy || uses > 0} aria-label="Delete component" title={uses ? 'Delete its instances first' : undefined}
          onClick={() => apply([{ type: 'removeComponent', id: component.id }], onDeleted)}><Trash2 className="size-3" />Delete</Button>
      </div>
    </form>
  );
}

/** Ask for a name, then turn the selected widget into a component (Convert to component). */
export function ExtractComponentDialog({ label, busy, onSubmit, onClose }: {
  label: string; busy: boolean; onSubmit: (name: string) => void; onClose: () => void;
}) {
  const [name, setName] = useState('');
  const next = componentName(name);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Convert to component</DialogTitle>
          <DialogDescription>
            {label} and its children become a reusable component, and an instance of it takes their place. Add parameters to the component to vary each instance.
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); if (next && namePattern.test(next)) onSubmit(next); }}>
          <label className="grid gap-1 text-sm">Component name
            <input autoFocus className={inputStyle} aria-label="Component name" value={name} maxLength={64} placeholder="ProfileCard" onChange={(event) => setName(event.target.value)} />
          </label>
          {name && next !== name && <p className="text-xs text-muted-foreground">Saved as {next || '…'}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy || !namePattern.test(next)}>Create component</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type Callbacks = ComponentCallback[];
const lowerName = /^[a-z][A-Za-z0-9]{0,63}$/;

/**
 * Action parameters (callbacks) of a component, like the reference's Action parameter type: each instance
 * defines what happens, and Execute callback inside the component runs it with typed values.
 */
export function ComponentCallbacks({ document, component, busy, apply, kind = 'callback' }: {
  document: BuilderDocument; component: Component; busy: boolean; apply: (operations: BuilderOperation[]) => void;
  /** Widget builders share the shape of callbacks: a name and typed values. */
  kind?: 'callback' | 'builder';
}) {
  const builders = kind === 'builder';
  const noun = builders ? 'widget builder' : 'callback';
  const Noun = builders ? 'Widget builder' : 'Callback';
  const callbacks: Callbacks = (builders ? component.builders : component.callbacks) ?? [];
  const [name, setName] = useState('');
  const save = (next: Callbacks, renames?: { callbacks?: Record<string, string>; values?: Record<string, Record<string, string>> }) =>
    apply([builders
      ? { type: 'setComponentBuilders', id: component.id, builders: next, ...(renames ? { renames: { builders: renames.callbacks, values: renames.values } } : {}) }
      : { type: 'setComponentCallbacks', id: component.id, callbacks: next, ...(renames ? { renames } : {}) }]);
  const text = (label: string, value: string, commit: (next: string) => void) => (
    <input aria-label={label} className={`${inputStyle} h-7 font-mono text-xs`} defaultValue={value} maxLength={64}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
      onBlur={(event) => { const next = event.currentTarget.value.trim(); if (next !== value && lowerName.test(next)) commit(next); else event.currentTarget.value = value; }} />
  );
  return (
    <section aria-label={builders ? 'Widget builders' : 'Callbacks'} className="space-y-2 border-b border-border p-3">
      <h3 className="text-xs font-semibold">{builders ? 'Widget builders' : 'Callbacks'}</h3>
      <p className="text-[11px] text-muted-foreground">{builders
        ? 'Each instance chooses a component to build. Place the widget builder from the palette and pass its values there; the chosen component takes them as parameters.'
        : 'Each instance chooses the actions a callback runs. Run it inside the component with Execute callback.'}</p>
      {callbacks.map((callback, index) => {
        const replace = (next: ComponentCallback) => callbacks.map((entry, at) => (at === index ? next : entry));
        const params = callback.params ?? [];
        return (
          <div key={`${callback.name}:${JSON.stringify(params)}`} role="group" aria-label={`${Noun} ${callback.name}`} className="space-y-1 rounded-md border border-border p-2">
            <div className="flex items-center gap-1">
              {text(`${Noun} ${callback.name} name`, callback.name, (next) => save(replace({ ...callback, name: next }), { callbacks: { [callback.name]: next } }))}
              <Button type="button" variant="ghost" size="icon-xs" aria-label={`Delete ${noun} ${callback.name}`} disabled={busy} onClick={() => save(callbacks.filter((_, at) => at !== index))}><Trash2 /></Button>
            </div>
            {params.map((param, at) => (
              <div key={param.name} className="grid grid-cols-[1fr_auto_auto] items-center gap-1 pl-2">
                {text(`${Noun} ${callback.name} value ${param.name} name`, param.name, (next) => save(replace({ ...callback, params: params.map((entry, i) => (i === at ? { ...entry, name: next } : entry)) }), { values: { [callback.name]: { [param.name]: next } } }))}
                <Select aria-label={`${Noun} ${callback.name} value ${param.name} type`} className={`${inputStyle} h-7 w-auto text-xs`} value={param.type} disabled={busy}
                  onChange={(event) => save(replace({ ...callback, params: params.map((entry, i) => (i === at ? { ...entry, type: event.currentTarget.value as VarType } : entry)) }))}>
                  <TypeOptions document={document} />
                </Select>
                <Button type="button" variant="ghost" size="icon-xs" aria-label={`Delete ${noun} ${callback.name} value ${param.name}`} disabled={busy}
                  onClick={() => save(replace({ ...callback, params: params.filter((_, i) => i !== at) }))}><Trash2 /></Button>
              </div>
            ))}
            <Button type="button" variant="ghost" size="xs" disabled={busy} aria-label={`Add a value to ${noun} ${callback.name}`}
              onClick={() => {
                let next = 'value';
                for (let n = 2; params.some((param) => param.name === next); n += 1) next = `value${n}`;
                save(replace({ ...callback, params: [...params, { name: next, type: 'String' }] }));
              }}><Plus className="size-3" />Value</Button>
          </div>
        );
      })}
      <form className="flex gap-1" onSubmit={(event) => {
        event.preventDefault();
        const next = name.trim();
        if (!lowerName.test(next)) return;
        save([...callbacks, { name: next }]);
        setName('');
      }}>
        <input className={`${inputStyle} font-mono`} placeholder={builders ? 'fieldBuilder' : 'onSelected'} aria-label={`New ${noun} name`} value={name} maxLength={64} onChange={(event) => setName(event.target.value)} />
        <Button type="submit" variant="outline" size="icon-sm" aria-label={`Add ${noun}`} disabled={busy || !lowerName.test(name.trim())}><Plus className="size-4" /></Button>
      </form>
    </section>
  );
}

/**
 * A component's child widgets: named slots its placeholders show and each instance fills with its own widget,
 * like the reference's Child Widget parameter type.
 */
export function ComponentSlots({ component, busy, apply }: {
  component: Component; busy: boolean; apply: (operations: BuilderOperation[]) => void;
}) {
  const slots = component.slots ?? [];
  const [name, setName] = useState('');
  const save = (next: string[], renames?: Record<string, string>) =>
    apply([{ type: 'setComponentSlots', id: component.id, slots: next, ...(renames ? { renames } : {}) }]);
  return (
    <section aria-label="Child widgets" className="space-y-2 border-b border-border p-3">
      <h3 className="text-xs font-semibold">Child widgets</h3>
      <p className="text-[11px] text-muted-foreground">Place a child widget from the palette inside the component. Each instance drops its own widget into it.</p>
      {slots.map((slot, index) => (
        <div key={slot} className="flex items-center gap-1">
          <input aria-label={`Child widget ${slot} name`} className={`${inputStyle} h-7 font-mono text-xs`} defaultValue={slot} maxLength={64}
            onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
            onBlur={(event) => {
              const next = event.currentTarget.value.trim();
              if (next !== slot && lowerName.test(next)) save(slots.map((entry, at) => (at === index ? next : entry)), { [slot]: next });
              else event.currentTarget.value = slot;
            }} />
          <Button type="button" variant="ghost" size="icon-xs" aria-label={`Delete child widget ${slot}`} disabled={busy} onClick={() => save(slots.filter((_, at) => at !== index))}><Trash2 /></Button>
        </div>
      ))}
      <form className="flex gap-1" onSubmit={(event) => {
        event.preventDefault();
        const next = name.trim();
        if (!lowerName.test(next)) return;
        save([...slots, next]);
        setName('');
      }}>
        <input className={`${inputStyle} font-mono`} placeholder="content" aria-label="New child widget name" value={name} maxLength={64} onChange={(event) => setName(event.target.value)} />
        <Button type="submit" variant="outline" size="icon-sm" aria-label="Add child widget" disabled={busy || !lowerName.test(name.trim())}><Plus className="size-4" /></Button>
      </form>
    </section>
  );
}
