'use client';

// Add Design Studio frames from this project as Builder pages, with the shared conversion in from-design.ts.
// Images the frames use are copied into the Flutter project's assets first, so the pages generate Image.asset.
import { useQuery } from '@tanstack/react-query';
import { frameLayoutNotes } from '@/lib/design-layout-notes';
import { FileInput, Loader2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { designRequest, type DesignNode, type DesignView } from '@/features/design/client';
import { builderRequest } from '@/features/flutter-builder/client';
import { convertFrame, importableFrames, isDrawnStatusBar, mappableLayers, routeFor, shareComponents, type ConversionChoices, type ConvertedInstance } from '@/lib/flutter-builder/from-design';
import { applyOperations, type BuilderDocument, type BuilderOperation, type DesignRole } from '@/lib/flutter-builder/model';
import { Select } from './Select';

const roleLabels: Record<DesignRole, string> = { button: 'Button', textField: 'Text field', switch: 'Switch', checkbox: 'Checkbox', lineChart: 'Line chart', divider: 'Divider', omit: 'Leave out' };

type Report = { pages: { name: string; widgets: number }[]; notes: string[]; assets: number; components: string[] };

export function DesignImport({ projectPath, document, busy, newId, apply, onDone }: {
  projectPath: string; document: BuilderDocument; busy: boolean; newId: () => string;
  apply: (operations: BuilderOperation[], after?: () => void) => void;
  onDone: (firstPageId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [designId, setDesignId] = useState<string>();
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState('');
  const [report, setReport] = useState<Report>();
  // Conversion review: how the page body is laid out, and what happens to a drawn status bar.
  const [layout, setLayout] = useState<NonNullable<ConversionChoices['layout']>>('responsive');
  const [statusBar, setStatusBar] = useState<NonNullable<ConversionChoices['statusBar']>>('device');
  const [components, setComponents] = useState<'share' | 'expand'>('share');
  const location = { kind: 'project', path: projectPath } as const;
  const designs = useQuery({
    queryKey: ['builder-design-import', projectPath], enabled: open, retry: false,
    queryFn: () => designRequest<{ id: string; name: string }[]>({ action: 'list', location }),
  });
  const design = useQuery({
    queryKey: ['builder-design-import', projectPath, designId], enabled: open && Boolean(designId), retry: false,
    queryFn: () => designRequest<DesignView>({ action: 'open', location, id: designId! }),
  });
  const frames = useMemo(() => (design.data ? importableFrames(design.data) : []), [design.data]);
  // Frames whose drawn status bar the review applies to, found the same way the conversion finds them.
  const withStatusBar = useMemo(() => {
    const nodes = design.data?.scene.nodes ?? [];
    const kids = (id: string) => nodes.filter((node) => node.parentId === id && node.visible);
    const texts = (node: DesignNode): string[] => [...(node.kind === 'text' ? [node.text ?? ''] : []), ...kids(node.id).flatMap(texts)];
    return frames.filter(({ node }) => chosen.has(node.id) && kids(node.id).some((child) => isDrawnStatusBar(child, node, texts))).map(({ node }) => node.name);
  }, [design.data, frames, chosen]);

  // Layers that could be a working widget: the user chooses, starting from the choices saved for this design.
  const layers = useMemo(() => {
    const merged = new Map<string, ReturnType<typeof mappableLayers>[number]>();
    for (const { node } of frames.filter((entry) => chosen.has(entry.node.id))) {
      for (const layer of mappableLayers(design.data!.scene.nodes, node.id)) {
        const key = `${layer.name}|${layer.options}`;
        const known = merged.get(key);
        merged.set(key, known ? { ...known, ids: [...known.ids, ...layer.ids] } : layer);
      }
    }
    return [...merged.values()];
  }, [design.data, frames, chosen]);
  const [edits, setEdits] = useState<Record<string, DesignRole | null>>({});
  const saved = (designId && document.designMappings?.[designId]) || {};
  const roleFor = (id: string): DesignRole | null => (id in edits ? edits[id] : saved[id] ?? null);
  const setRole = (ids: string[], role: DesignRole | null) => setEdits((current) => ({ ...current, ...Object.fromEntries(ids.map((id) => [id, role])) }));
  const suggestions = layers.filter((layer) => layer.suggested && layer.ids.some((id) => roleFor(id) !== layer.suggested));

  const convert = async () => {
    const view = design.data;
    if (!view || !chosen.size) return;
    setWorking(true);
    setProblem('');
    try {
      const nodes: DesignNode[] = view.scene.nodes;
      const byParent = new Map<string, DesignNode[]>();
      for (const node of nodes) if (node.parentId) byParent.set(node.parentId, [...(byParent.get(node.parentId) ?? []), node]);
      const subtree = (id: string): DesignNode[] => [nodes.find((node) => node.id === id)!, ...(byParent.get(id) ?? []).flatMap((child) => subtree(child.id))];
      const selected = frames.filter((entry) => chosen.has(entry.node.id));
      // Copy each image the chosen frames use into the project's assets.
      const digests = new Set(selected.flatMap((entry) => subtree(entry.node.id)).filter((node) => node.visible && node.assetId).map((node) => node.assetId!));
      const assets = new Map<string, string>();
      for (const sha256 of digests) {
        const image = await designRequest<{ mediaType: string; data: string }>({ action: 'get-image', location, id: view.id, sha256 });
        const stored = await builderRequest<{ path: string }>({ action: 'putAsset', projectPath, mediaType: image.mediaType, data: image.data, sha256 });
        assets.set(sha256, stored.path);
      }
      const routes = new Set(document.pages.map((page) => page.route));
      const roles = Object.fromEntries(layers.flatMap((layer) => layer.ids.flatMap((id) => { const role = roleFor(id); return role ? [[id, role]] : []; })));
      const operations: BuilderOperation[] = [];
      if (Object.keys(edits).length) operations.push({ type: 'setDesignMappings', designId: view.id, mappings: edits });
      const pages: Report['pages'] = [];
      const notes = new Set<string>();
      let first = '';
      const instances: ConvertedInstance[] = [];
      for (const { node } of selected) {
        const route = routeFor(node.name, routes);
        routes.add(route);
        const background = view.document.pages.find((page) => page.id === node.pageId)?.background;
        const result = convertFrame({ nodes, frameId: node.id, pageBackground: background }, { route, assets, newId, choices: { layout, statusBar, roles } });
        operations.push(...result.operations);
        pages.push({ name: node.name, widgets: result.widgetCount });
        result.notes.forEach((note) => notes.add(note));
        // Where the sizing rules of the two sides differ. The conversion reports constraints and filling children itself.
        for (const note of frameLayoutNotes(node.id, nodes)) if (!/^When |hugs its contents while/.test(note.reason)) notes.add(`${note.name}: ${note.reason}`);
        instances.push(...result.instances);
        first ||= result.pageId;
      }
      // Instances of one design component, on any of the chosen frames, become one reusable Builder component.
      const shared = components === 'share' ? shareComponents(applyOperations(document, operations), instances, newId)
        : { operations: [], components: [], notes: instances.length ? [`${instances.length} design instances are converted as editable widgets, as chosen.`] : [] };
      operations.push(...shared.operations);
      shared.notes.forEach((note) => notes.add(note));
      apply(operations, () => {
        setReport({ pages, notes: [...notes], assets: assets.size, components: shared.components });
        setChosen(new Set());
        setEdits({});
        onDone(first);
      });
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The design could not be converted.');
    } finally {
      setWorking(false);
    }
  };

  return (
    <>
      <Button type="button" variant="outline" size="xs" className="mx-1 w-[calc(100%-0.5rem)]" disabled={busy} onClick={() => { setOpen(true); setReport(undefined); setProblem(''); }}>
        <FileInput className="size-3.5" />Add pages from Design Studio…
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Add pages from Design Studio</DialogTitle>
            <DialogDescription>Each chosen frame becomes a page of editable Builder widgets. The design itself is not changed.</DialogDescription>
          </DialogHeader>
          {report ? (
            <section aria-label="Conversion report" className="max-h-80 space-y-2 overflow-y-auto text-[13px]">
              <p role="status">Added {report.pages.map((page) => `${page.name} (${page.widgets} widgets)`).join(', ')}{report.assets ? `, and copied ${report.assets} image${report.assets === 1 ? '' : 's'} to assets/vibeforge` : ''}{report.components.length ? `. Created component${report.components.length === 1 ? '' : 's'} ${report.components.join(', ')}` : ''}.</p>
              {report.notes.length > 0 && <>
                <p className="font-medium">Not carried over exactly</p>
                <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">{report.notes.map((note) => <li key={note}>{note}</li>)}</ul>
              </>}
            </section>
          ) : (
            <div className="max-h-[65vh] min-w-0 space-y-3 overflow-x-hidden overflow-y-auto pl-1 pr-4 text-[13px]">
              <label className="block space-y-1">
                <span className="text-muted-foreground">Design</span>
                <Select aria-label="Design" className="h-8 w-full rounded-md border bg-background px-2" value={designId ?? ''} onChange={(event) => { setDesignId(event.target.value || undefined); setChosen(new Set()); setEdits({}); }}>
                  <option value="">{designs.isLoading ? 'Loading…' : designs.data?.length ? 'Choose a design' : 'This project has no designs'}</option>
                  {designs.data?.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                </Select>
              </label>
              {design.isFetching && <p className="flex items-center gap-2 text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />Opening the design…</p>}
              {frames.length > 0 && (
                <fieldset className="max-h-64 min-w-0 space-y-1 overflow-y-auto">
                  <legend className="mb-1 text-muted-foreground">Frames</legend>
                  {frames.map(({ node, page }) => (
                    <label key={node.id} className="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-muted">
                      <input type="checkbox" aria-label={`Convert ${node.name}`} checked={chosen.has(node.id)}
                        onChange={(event) => setChosen((current) => { const next = new Set(current); if (event.target.checked) next.add(node.id); else next.delete(node.id); return next; })} />
                      <span className="truncate">{node.name}</span>
                      <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{page} · {Math.round(node.width)} × {Math.round(node.height)}</span>
                    </label>
                  ))}
                </fieldset>
              )}
              {chosen.size > 0 && (
                <fieldset aria-label="Conversion choices" className="min-w-0 space-y-2 rounded-md border p-2">
                  <legend className="px-1 text-muted-foreground">Conversion review</legend>
                  <label className="flex items-center justify-between gap-2">
                    <span className="shrink-0">Page layout</span>
                    <Select aria-label="Page layout" className="h-7 w-72 min-w-0 truncate rounded-md border bg-background px-2" value={layout} onChange={(event) => setLayout(event.target.value as typeof layout)}>
                      <option value="responsive">Responsive: follows the screen width</option>
                      <option value="fixed">Keep design positions (Stack)</option>
                    </Select>
                  </label>
                  <label className="flex items-center justify-between gap-2">
                    <span className="shrink-0">Design components</span>
                    <Select aria-label="Design components" className="h-7 w-72 min-w-0 truncate rounded-md border bg-background px-2" value={components} onChange={(event) => setComponents(event.target.value as typeof components)}>
                      <option value="share">Reusable components with parameters</option>
                      <option value="expand">Editable widgets in place</option>
                    </Select>
                  </label>
                  {withStatusBar.length > 0 && (
                    <label className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate" title={`Drawn status bar (${withStatusBar.join(', ')})`}>Drawn status bar ({withStatusBar.join(', ')})</span>
                      <Select aria-label="Drawn status bar" className="h-7 w-72 min-w-0 truncate rounded-md border bg-background px-2" value={statusBar} onChange={(event) => setStatusBar(event.target.value as typeof statusBar)}>
                        <option value="device">Use the device status bar (Safe area)</option>
                        <option value="keep">Keep it as page content</option>
                      </Select>
                    </label>
                  )}
                  {layers.length > 0 && (
                    <div role="group" aria-label="Layer widgets" className="space-y-1.5 border-t pt-2">
                      <div className="flex items-center justify-between gap-2">
                        <p>Layers that could be widgets</p>
                        {suggestions.length > 0 && <Button type="button" variant="outline" size="xs" onClick={() => suggestions.forEach((layer) => setRole(layer.ids, layer.suggested!))}>Use {suggestions.length} suggestion{suggestions.length === 1 ? '' : 's'}</Button>}
                      </div>
                      <p className="text-xs text-muted-foreground">They are converted as drawn unless you choose. Your choices are saved with the app.</p>
                      <ul className="max-h-44 space-y-1 overflow-y-auto pr-1">{layers.map((layer) => {
                        const roles = new Set(layer.ids.map(roleFor));
                        return (
                          <li key={`${layer.name}|${layer.options}`} className="flex items-center justify-between gap-2">
                            <span className="min-w-0 truncate" title={layer.name}>{layer.name}{layer.ids.length > 1 ? ` (${layer.ids.length})` : ''}</span>
                            <Select aria-label={`Widget for ${layer.name}`} className="h-7 w-48 shrink-0 truncate rounded-md border bg-background px-2" value={roles.size > 1 ? 'mixed' : [...roles][0] ?? ''}
                              onChange={(event) => setRole(layer.ids, (event.target.value || null) as DesignRole | null)}>
                              {roles.size > 1 && <option value="mixed" disabled>Mixed</option>}
                              <option value="">As drawn</option>
                              {layer.options.map((role) => <option key={role} value={role}>{roleLabels[role]}{role === layer.suggested ? ' (suggested)' : ''}</option>)}
                            </Select>
                          </li>
                        );
                      })}</ul>
                    </div>
                  )}
                </fieldset>
              )}
              {(designs.error || design.error) && <p role="alert" className="text-destructive">{String((designs.error ?? design.error as Error).message)}</p>}
            </div>
          )}
          {problem && <p role="alert" className="text-[13px] text-destructive">{problem}</p>}
          <DialogFooter>
            {report
              ? <Button type="button" onClick={() => setOpen(false)}>Done</Button>
              : <Button type="button" disabled={!chosen.size || working || busy} onClick={convert}>{working && <Loader2 className="size-3.5 animate-spin" />}Add {chosen.size || ''} page{chosen.size === 1 ? '' : 's'}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
