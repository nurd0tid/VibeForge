'use client';

// Release builds: an unsigned app for this computer, an Android app, or the web app. Nothing is installed or published.
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderOpen, Hammer, Loader2, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { builderRequest, type BuildArtifact, type BuildStatus, type BuildTarget } from '@/features/flutter-builder/client';
import type { BuilderDocument } from '@/lib/flutter-builder/model';
import { Select } from '@/features/flutter-builder/Select';
import { cn } from '@/lib/utils';

const size = (bytes: number) => bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`;

const signedBy = ({ state, subject, problem }: NonNullable<BuildArtifact['signing']>) => ({
  debug: 'Signed with the debug key, not for Google Play.',
  own: `Signed by ${subject}.`,
  unsigned: 'Not signed, so a phone does not install it.',
  unknown: `The signature is not known: ${problem ?? 'the tools gave no answer'}.`,
})[state];

function Artifact({ artifact, onShow }: { artifact: BuildArtifact; onShow: () => void }) {
  return (
    <div data-build-artifact={artifact.target} className="space-y-1.5 rounded-md border border-border p-3 text-[13px]">
      <p className="break-all font-mono text-xs">{artifact.path}</p>
      <p className="text-xs text-muted-foreground">
        {size(artifact.bytes)}{artifact.architectures.length ? ` · ${artifact.architectures.join(' and ')}` : ' · any browser'}{artifact.environment ? ` · ${artifact.environment}` : ''}{artifact.signing ? '' : ' · not signed'} · built {new Date(artifact.builtAt).toLocaleString()}
      </p>
      {artifact.app && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs">
          <dt className="text-muted-foreground">Package</dt><dd className="break-all font-mono">{artifact.app.package}</dd>
          <dt className="text-muted-foreground">Version</dt><dd>{artifact.app.versionName} ({artifact.app.versionCode})</dd>
          <dt className="text-muted-foreground">Android API</dt><dd>{artifact.app.minSdk} or newer, made for {artifact.app.targetSdk}</dd>
        </dl>
      )}
      {artifact.signing && (
        <p data-signing={artifact.signing.state} className={cn('break-words text-xs', artifact.signing.state !== 'own' && 'text-amber-700 dark:text-amber-400')}>
          {signedBy(artifact.signing)}{artifact.signing.state !== 'own' && <>{' '}<a className="underline underline-offset-2" href="https://docs.flutter.dev/deployment/android#sign-the-app" target="_blank" rel="noreferrer">How to sign for release</a></>}
        </p>
      )}
      <Button type="button" size="xs" variant="outline" onClick={onShow}><FolderOpen className="size-3" />Show in folder</Button>
    </div>
  );
}

export function ReleaseBuild({ projectPath, document, onClose }: { projectPath: string; document: BuilderDocument; onClose: () => void }) {
  const [environment, setEnvironment] = useState(document.activeEnvironment);
  const queryClient = useQueryClient();
  const statusKey = ['flutter-build', projectPath];
  const targetsKey = ['flutter-build-targets', projectPath];
  const targets = useQuery({ queryKey: targetsKey, retry: false, queryFn: () => builderRequest<BuildTarget[]>({ action: 'buildTargets', projectPath }) });
  const status = useQuery({
    queryKey: statusKey, retry: false, refetchInterval: (query) => (query.state.data?.state === 'building' ? 700 : false),
    queryFn: () => builderRequest<BuildStatus>({ action: 'buildStatus', projectPath }),
  });
  const [chosen, setChosen] = useState<string>();
  const action = useMutation({
    mutationFn: (request: { action: 'startBuild'; target: string; environment?: string } | { action: 'cancelBuild' }) => builderRequest<BuildStatus>({ ...request, projectPath }),
    onSuccess: (data) => queryClient.setQueryData(statusKey, data),
  });
  const show = useMutation({ mutationFn: (target: string) => builderRequest({ action: 'showBuild', projectPath, target }) });
  const build = status.data;
  const building = build?.state === 'building';
  const finishedAt = build?.finishedAt;
  useEffect(() => { if (finishedAt) void queryClient.invalidateQueries({ queryKey: ['flutter-build-targets', projectPath] }); }, [finishedAt, projectPath, queryClient]);
  const output = useRef<HTMLPreElement>(null);
  const lines = build?.logs.length ?? 0;
  useEffect(() => { if (output.current) output.current.scrollTop = output.current.scrollHeight; }, [lines]);
  const target = building ? build.target : chosen ?? build?.target ?? targets.data?.find((item) => item.ready)?.target;
  const current = targets.data?.find((item) => item.target === target);
  const error = action.error || targets.error || status.error || show.error;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Build release</DialogTitle>
          <DialogDescription>Builds the Dart in the project in release mode. Nothing is signed for a store, installed or published. Closing this window does not stop a build.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-3 overflow-y-auto">
          <div role="radiogroup" aria-label="Build target" className="grid grid-cols-2 gap-2">
            {(targets.data ?? []).map((item) => (
              <button key={item.target} type="button" role="radio" aria-checked={item.target === target} disabled={building || !item.ready} onClick={() => setChosen(item.target)}
                className="rounded-md border border-border px-3 py-2 text-left text-[13px] font-medium hover:bg-muted aria-checked:border-primary aria-checked:bg-primary/10 disabled:opacity-60">{item.label}</button>
            ))}
          </div>
          {document.environments && (
            <label className="grid gap-1 text-xs text-muted-foreground">Environment
              <Select aria-label="Environment" className="h-8 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground" value={environment} disabled={building} onChange={(event) => setEnvironment(event.currentTarget.value)}>
                {document.environments.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
              </Select>
            </label>
          )}
          {[...new Set((targets.data ?? []).flatMap((item) => item.reason ?? []))].map((reason) => <p key={reason} className="text-xs text-muted-foreground">{reason}{/Open Setup/.test(reason) && <>{' '}<Link className="text-foreground underline underline-offset-2" href="/setup">Setup</Link></>}</p>)}
          {error && <p role="alert" className="text-[13px] text-destructive">{error.message}</p>}
          {build && build.state !== 'idle' && build.target === target && (
            <p data-build-state={build.state} role={build.state === 'failed' ? 'alert' : 'status'} className={cn('flex items-center gap-2 text-[13px]', build.state === 'failed' && 'text-destructive')}>
              {building ? <><Loader2 className="size-3.5 animate-spin" />Building. A first build can take several minutes.</> : build.state === 'done' ? 'The build finished.' : build.message}
            </p>
          )}
          {current?.artifact && !building && <Artifact artifact={current.artifact} onShow={() => show.mutate(current.target)} />}
          {build && build.logs.length > 0 && build.target === target && (
            <pre ref={output} tabIndex={0} aria-label="Build output" className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-background p-2 font-mono text-[11px] leading-4 text-muted-foreground">{build.logs.join('\n')}</pre>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Close</Button>
          {building
            ? <Button type="button" variant="outline" disabled={action.isPending} onClick={() => action.mutate({ action: 'cancelBuild' })}><Square className="size-3.5" />Cancel build</Button>
            : <Button type="button" disabled={!current?.ready || action.isPending} onClick={() => action.mutate({ action: 'startBuild', target: current!.target, environment })}><Hammer className="size-3.5" />Build {current?.label}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
