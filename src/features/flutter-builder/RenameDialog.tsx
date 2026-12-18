'use client';

// Rename a page, component, variable, type or API call with every reference, after showing the generated Dart it changes
// and the developer's own files that still use the old name.
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { planRename, renameTargets } from '@/lib/flutter-builder/rename';
import type { BuilderDocument, BuilderOperation } from '@/lib/flutter-builder/model';
import { cn } from '@/lib/utils';
import { builderRequest, type SymbolUse } from './client';
import { FormDialog } from './FormDialog';
import { Select } from './Select';

const inputStyle = 'h-8 w-full min-w-0 rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary';

export function RenameDialog({ projectPath, document, busy, onRename, onClose }: {
  projectPath: string; document: BuilderDocument; busy: boolean; onClose: () => void;
  onRename: (operations: BuilderOperation[], next: BuilderDocument, write: boolean) => void;
}) {
  const targets = useMemo(() => renameTargets(document), [document]);
  const [key, setKey] = useState(targets[0].key);
  const [name, setName] = useState('');
  const [write, setWrite] = useState(true);
  const target = targets.find((entry) => entry.key === key) ?? targets[0];
  const wanted = name.trim();
  const { plan, problem } = useMemo(() => {
    if (!wanted || wanted === target.name) return {};
    try { return { plan: planRename(document, target, wanted) }; } catch (error) { return { problem: error instanceof Error ? error.message : 'That name cannot be used.' }; }
  }, [document, target, wanted]);
  const old = plan?.symbols.map((entry) => entry.from) ?? [];
  const uses = useQuery({
    queryKey: ['flutter-builder-symbols', projectPath, old], enabled: old.length > 0, retry: false, staleTime: 5_000,
    queryFn: async () => (await builderRequest<{ uses: SymbolUse[] }>({ action: 'findSymbols', projectPath, names: old })).uses,
  });
  const own = old.length ? uses.data ?? [] : [];
  const kinds = [...new Set(targets.map((entry) => entry.kind))];
  return (
    <FormDialog title="Rename with references" error="" clearError={() => {}} onClose={onClose} description="Every place in the app that uses it follows. Your own Dart files are never changed."
      footer={<>
        <label className="mr-auto flex items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={write} onChange={(event) => setWrite(event.currentTarget.checked)} />Also write the Dart files now</label>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="button" disabled={busy || !plan || (old.length > 0 && uses.isPending)} onClick={() => onRename(plan!.operations, plan!.next, write)}>Rename</Button>
      </>}>
      <div className="space-y-3 text-sm">
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="grid gap-1 text-xs text-muted-foreground">What to rename
            <Select aria-label="What to rename" className={inputStyle} value={target.key} onChange={(event) => { setKey(event.currentTarget.value); setName(''); }}>
              {kinds.map((kind) => <optgroup key={kind} label={kind}>{targets.filter((entry) => entry.kind === kind).map((entry) => <option key={entry.key} value={entry.key}>{entry.name}{entry.owner ? ` (${entry.owner})` : ''}</option>)}</optgroup>)}
            </Select>
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">New name<input aria-label="New name" className={inputStyle} value={name} placeholder={target.name} maxLength={128} autoComplete="off" onChange={(event) => setName(event.target.value)} /></label>
        </div>
        {problem && <p role="alert" className="text-destructive">{problem}</p>}
        {plan && (
          <section aria-label="What changes" className="space-y-2">
            <p className="text-xs text-muted-foreground" role="status">{plan.files.length ? `${plan.files.length} generated file${plan.files.length === 1 ? '' : 's'} change${plan.files.length === 1 ? 's' : ''}.` : 'No generated Dart changes.'}
              {plan.symbols.length > 0 && <> In Dart: {plan.symbols.map((entry) => `${entry.from} → ${entry.to}`).join(', ')}.</>}</p>
            {own.length > 0 && (
              <div className="rounded-md border border-amber-500/50 p-2 text-xs">
                <p className="font-medium">Your own files use the old name in {own.length} line{own.length === 1 ? '' : 's'}. They stay as they are, so update them yourself after the rename:</p>
                <ul className="mt-1 max-h-32 space-y-0.5 overflow-y-auto font-mono text-[11px]">{own.map((use) => <li key={`${use.path}:${use.line}`} className="break-all"><span className="text-muted-foreground">{use.path}:{use.line}</span> {use.text}</li>)}</ul>
              </div>
            )}
            {uses.error && <p role="alert" className="text-xs text-destructive">Your own files could not be searched. {uses.error.message}</p>}
            {plan.files.map((file) => (
              <details key={file.path} className="rounded-md border border-border" open={plan.files.length <= 3}>
                <summary className="cursor-pointer break-all px-2 py-1.5 font-mono text-xs">{file.from ? `${file.from} → ${file.path.split('/').pop()}` : file.path} <span className="text-muted-foreground">+{file.diff.added} −{file.diff.removed}</span></summary>
                <pre tabIndex={0} aria-label={`Changes in ${file.path}`} className="max-h-56 overflow-auto border-t border-border font-mono text-[11px] leading-5">
                  {file.diff.hunks.map((hunk, index) => <span key={index} className="block border-t border-border first:border-t-0">{hunk.map((line, row) => (
                    <span key={row} className={cn('block px-2', line.type === 'add' && 'bg-emerald-500/15', line.type === 'remove' && 'bg-red-500/15')}>{line.type === 'add' ? '+' : line.type === 'remove' ? '−' : ' '} {line.text}</span>
                  ))}</span>)}
                </pre>
              </details>
            ))}
          </section>
        )}
      </div>
    </FormDialog>
  );
}
