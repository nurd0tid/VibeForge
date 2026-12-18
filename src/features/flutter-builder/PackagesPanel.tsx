'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Package, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { generate } from '@/lib/flutter-builder/dart';
import type { BuilderDocument } from '@/lib/flutter-builder/model';
import { builderRequest, type PackageChange, type PackageDependency, type PackagePreview } from './client';

const inputStyle = 'h-8 w-full min-w-0 rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary';
const namePattern = /^[a-z][a-z0-9_]{0,63}$/;
const versionPattern = /^(?:any|\^?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?|[<>]=?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?(?: [<>]=?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)?)$/;
const core = new Set(['flutter', 'flutter_test']);

/** Packages the generated Dart imports, which removing would break. */
function generatedImports(document: BuilderDocument): Set<string> {
  const names = new Set<string>();
  for (const file of generate(document)) {
    for (const [, name] of file.content.matchAll(/^import 'package:([a-z_][a-z0-9_]*)\//gm)) if (name !== 'flutter') names.add(name);
  }
  return names;
}

const describe = (change: PackageChange) => change.op === 'remove' ? `Remove ${change.name}`
  : `Add ${change.name}${change.constraint ? ` ${change.constraint}` : ''}${change.dev ? ' as a development dependency' : ''}`;

/**
 * The project's pub packages: the direct dependencies in pubspec.yaml, and adding or removing one with flutter pub.
 * Every change is previewed first with --dry-run; pubspec.yaml and pubspec.lock are backed up before it is applied.
 */
export function PackagesPanel({ projectPath, document, busy }: { projectPath: string; document: BuilderDocument; busy: boolean }) {
  const queryClient = useQueryClient();
  const list = useQuery({
    queryKey: ['flutter-builder-packages', projectPath],
    queryFn: () => builderRequest<{ dependencies: PackageDependency[] }>({ action: 'packages', projectPath }),
  });
  const [name, setName] = useState('');
  const [version, setVersion] = useState('');
  const [dev, setDev] = useState(false);
  const [pending, setPending] = useState<{ change: PackageChange; preview: PackagePreview } | null>(null);
  const [message, setMessage] = useState<{ error?: boolean; text: string } | null>(null);

  const preview = useMutation({
    mutationFn: (change: PackageChange) => builderRequest<PackagePreview>({ action: 'previewPackage', projectPath, change }),
    onMutate: () => { setPending(null); setMessage(null); },
    onSuccess: (result, change) => setPending({ change, preview: result }),
    onError: (error) => setMessage({ error: true, text: error instanceof Error ? error.message : 'The preview failed.' }),
  });
  const apply = useMutation({
    mutationFn: (change: PackageChange) => builderRequest<{ dependencies: PackageDependency[]; backup: string }>({ action: 'changePackage', projectPath, change }),
    onSuccess: (result, change) => {
      queryClient.setQueryData(['flutter-builder-packages', projectPath], { dependencies: result.dependencies });
      setPending(null);
      if (change.op === 'add') { setName(''); setVersion(''); setDev(false); }
      setMessage({ text: `${describe(change)}: done. The previous pubspec.yaml is in ${result.backup}.` });
    },
    onError: (error) => setMessage({ error: true, text: error instanceof Error ? error.message : 'The change failed.' }),
  });

  const working = busy || preview.isPending || apply.isPending;
  const trimmedName = name.trim();
  const trimmedVersion = version.trim();
  const nameOk = namePattern.test(trimmedName);
  const versionOk = !trimmedVersion || versionPattern.test(trimmedVersion);
  const dependencies = list.data?.dependencies ?? [];
  const already = dependencies.some((entry) => entry.name === trimmedName);
  const addChange: PackageChange = { op: 'add', name: trimmedName, ...(trimmedVersion && { constraint: trimmedVersion }), ...(dev && { dev: true }) };

  return (
    <section aria-label="Packages" className="space-y-2">
      <p className="font-medium text-foreground">Packages</p>
      <p>Pub packages in pubspec.yaml. Each change is previewed with <code className="font-mono">--dry-run</code> before it is applied, and pubspec.yaml is backed up first.</p>
      {list.isLoading && <p role="status">Reading pubspec.yaml…</p>}
      {list.error && <p role="alert" className="text-destructive">{list.error instanceof Error ? list.error.message : 'pubspec.yaml could not be read.'}</p>}
      {list.data && (
        <ul aria-label="Dependencies" className="space-y-0.5">
          {dependencies.map((entry) => {
            const reason = core.has(entry.name) ? 'Every Flutter project needs it.' : undefined;
            return (
              <li key={`${entry.section}:${entry.name}`} data-package={entry.name} className="flex items-center gap-1.5 rounded px-1 py-0.5 hover:bg-muted/50">
                <Package className="size-3 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground">{entry.name}</span>
                <span className="shrink-0 truncate font-mono text-[10px]">{entry.source}</span>
                {entry.section === 'dev_dependencies' && <span className="shrink-0 rounded bg-muted px-1 text-[9px] uppercase">dev</span>}
                <Button type="button" size="icon-xs" variant="ghost" aria-label={`Remove package ${entry.name}`} title={reason ?? `Preview removing ${entry.name}`}
                  disabled={working || Boolean(reason)} onClick={() => {
                    // The generated code is checked when asked rather than on every edit.
                    if (generatedImports(document).has(entry.name)) setMessage({ error: true, text: `The generated code imports ${entry.name}, so it stays. Remove the widgets or API calls that use it first.` });
                    else preview.mutate({ op: 'remove', name: entry.name });
                  }}><Trash2 /></Button>
              </li>
            );
          })}
        </ul>
      )}
      <form className="space-y-1.5 rounded-md bg-muted/30 p-2" onSubmit={(event) => { event.preventDefault(); if (nameOk && versionOk && !already) preview.mutate(addChange); }}>
        <div className="grid grid-cols-[1fr_7rem] gap-1.5">
          <input aria-label="Package name" className={`${inputStyle} font-mono`} placeholder="intl" value={name} maxLength={64} spellCheck={false} onChange={(event) => setName(event.target.value)} />
          <input aria-label="Package version" className={`${inputStyle} font-mono`} placeholder="latest" value={version} maxLength={64} spellCheck={false} onChange={(event) => setVersion(event.target.value)} />
        </div>
        <label className="flex items-center gap-1.5"><input type="checkbox" aria-label="Development dependency" checked={dev} onChange={(event) => setDev(event.target.checked)} />Development dependency</label>
        {trimmedName && !nameOk && <p className="text-destructive">A package name is lowercase letters, digits and underscores, starting with a letter.</p>}
        {!versionOk && <p className="text-destructive">Write the version as 1.2.3, ^1.2.3, &gt;=1.0.0 &lt;2.0.0 or any, or leave it empty for the latest compatible version.</p>}
        {already && <p className="text-destructive">{trimmedName} is already a dependency.</p>}
        <Button type="submit" size="xs" variant="outline" disabled={working || !nameOk || !versionOk || already}><Eye className="size-3" />Preview add</Button>
      </form>
      {preview.isPending && <p role="status">Running flutter pub with --dry-run…</p>}
      {pending && (
        <div aria-label="Package change preview" className="space-y-1.5 rounded-md border border-border p-2">
          <p className="font-medium text-foreground">{describe(pending.change)}</p>
          <p className="font-mono text-[10px]">{pending.preview.command}</p>
          <pre aria-label="Dry run output" className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-muted p-1.5 font-mono text-[10px]">{pending.preview.output || 'No output.'}</pre>
          <div className="flex gap-1.5">
            <Button type="button" size="xs" variant={pending.change.op === 'remove' ? 'destructive' : 'default'} disabled={working} onClick={() => apply.mutate(pending.change)}>
              {pending.change.op === 'remove' ? <Trash2 className="size-3" /> : <Plus className="size-3" />}{pending.change.op === 'remove' ? 'Remove package' : 'Add package'}
            </Button>
            <Button type="button" size="xs" variant="ghost" disabled={apply.isPending} onClick={() => setPending(null)}>Cancel</Button>
          </div>
        </div>
      )}
      {apply.isPending && <p role="status">Running flutter pub…</p>}
      {message && <p role={message.error ? 'alert' : 'status'} className={message.error ? 'text-destructive' : undefined}>{message.text}</p>}
    </section>
  );
}
