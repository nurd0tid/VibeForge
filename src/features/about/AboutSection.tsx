'use client';

// Track H — Settings > About: product, version, creator credit, license and third-party notices.
import { useState } from 'react';
import { Info, ExternalLink, FileText, Scale } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { ABOUT, filterPackages, type ThirdPartyList, type ThirdPartyTexts } from './about-info';
import { PROJECT_LICENSE_TEXT } from './license-text.generated';

type NoticesState =
  | { status: 'idle' | 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; list: ThirdPartyList; texts: ThirdPartyTexts };

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-sm text-muted-foreground">{label}</span>
      <div className="flex items-center gap-2 text-sm font-medium">{children}</div>
    </div>
  );
}

function ThirdPartyNotices() {
  const [state, setState] = useState<NoticesState>({ status: 'idle' });
  const [query, setQuery] = useState('');

  const load = async () => {
    if (state.status === 'ready' || state.status === 'loading') return;
    setState({ status: 'loading' });
    try {
      // Loaded only when the dialog opens, so Settings does not carry ~550 KB of notices.
      const [list, texts] = await Promise.all([
        import('./third-party.generated.json').then((m) => m.default as ThirdPartyList),
        import('./third-party-texts.generated.json').then((m) => m.default as ThirdPartyTexts),
      ]);
      setState({ status: 'ready', list, texts });
    } catch (err) {
      setState({ status: 'error', message: err instanceof Error ? err.message : 'The notices could not be loaded.' });
    }
  };

  const shown = state.status === 'ready' ? filterPackages(state.list.packages, query) : [];

  return (
    <Dialog onOpenChange={(open) => { if (open) void load(); }}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        <FileText className="size-3.5" /> Third-party notices
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl max-h-[85vh] grid-rows-[auto_auto_minmax(0,1fr)]" data-testid="about-third-party-dialog">
        <DialogHeader>
          <DialogTitle>Third-party notices</DialogTitle>
          <DialogDescription>
            VibeForge includes open-source software from other authors. Each package keeps its own license, shown below.
            The same list, with full texts, is in THIRD_PARTY_NOTICES.md in the source repository.
          </DialogDescription>
        </DialogHeader>
        {state.status === 'ready' && (
          <div className="flex items-center gap-3">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by package or license"
              aria-label="Filter third-party packages by name or license"
              className="h-8"
            />
            <span className="shrink-0 text-xs text-muted-foreground" aria-live="polite">
              {shown.length} of {state.list.packages.length} packages, {state.list.crates.length} Rust crates
            </span>
          </div>
        )}
        <div className="min-h-0 overflow-y-auto rounded-md border" role="region" aria-label="Third-party packages">
          {(state.status === 'idle' || state.status === 'loading') && <p className="p-4 text-sm text-muted-foreground">Loading notices…</p>}
          {state.status === 'error' && (
            <div className="space-y-2 p-4 text-sm">
              <p className="text-destructive">Could not load the notices: {state.message}</p>
              <Button size="sm" variant="outline" onClick={() => { setState({ status: 'idle' }); void load(); }}>Try again</Button>
            </div>
          )}
          {state.status === 'ready' && shown.length === 0 && <p className="p-4 text-sm text-muted-foreground">No package matches “{query}”.</p>}
          {state.status === 'ready' && shown.map((p) => {
            const textId = state.texts.index[`${p.name}@${p.version}`];
            return (
              <details key={`${p.name}@${p.version}`} className="border-b last:border-b-0">
                <summary className="flex cursor-pointer items-center justify-between gap-3 px-3 py-1.5 text-xs hover:bg-muted/50">
                  <span className="truncate font-mono">{p.name} <span className="text-muted-foreground">{p.version}</span></span>
                  <span className={p.classification === 'permissive' ? 'shrink-0 text-muted-foreground' : 'shrink-0 text-amber-700 dark:text-amber-400'}>{p.license}</span>
                </summary>
                <div className="space-y-2 px-3 pb-3 text-xs">
                  {p.repository && <p className="break-all text-muted-foreground">Source: {p.repository}</p>}
                  {p.note && <p className="text-muted-foreground">{p.note}</p>}
                  {textId === undefined
                    ? <p className="text-muted-foreground">This package ships no license file; its package metadata declares {p.license}.</p>
                    : <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-muted/50 p-2 font-mono text-[11px]">{state.texts.texts[textId]}</pre>}
                </div>
              </details>
            );
          })}
          {state.status === 'ready' && !query && state.list.crates.length > 0 && (
            <div className="border-t px-3 py-2 text-xs text-muted-foreground">
              Rust crates in the visual core: {state.list.crates.map((c) => `${c.name} ${c.version} (${c.license === 'UNVERIFIED-OFFLINE' ? 'license not yet verified' : c.license})`).join(', ')}.
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function AboutSection() {
  return (
    <Card data-testid="settings-about">
      <CardHeader>
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Info className="size-5" />
          </div>
          <div>
            <CardTitle>About</CardTitle>
            <CardDescription>Version, creator and license information.</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <Row label="Product">{ABOUT.productName}</Row>
        <Row label="Version"><span data-testid="about-version">{ABOUT.version}</span></Row>
        <Row label="Created by">{ABOUT.creator} ({ABOUT.creatorHandle})</Row>
        <Row label="License">
          {ABOUT.licenseName}
          <Dialog>
            <DialogTrigger render={<Button variant="outline" size="sm" />}>
              <Scale className="size-3.5" /> View license
            </DialogTrigger>
            <DialogContent className="sm:max-w-2xl" data-testid="about-license-dialog">
              <DialogHeader>
                <DialogTitle>{ABOUT.licenseName}</DialogTitle>
                <DialogDescription>The full license text that ships with VibeForge.</DialogDescription>
              </DialogHeader>
              <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-md border bg-muted/40 p-3 font-mono text-xs">{PROJECT_LICENSE_TEXT}</pre>
            </DialogContent>
          </Dialog>
        </Row>
        <Row label="Third-party software"><ThirdPartyNotices /></Row>
        <Row label="Official repository">
          <a
            href={ABOUT.repositoryUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
          >
            github.com/nurd0tid/VibeForge <ExternalLink className="size-3.5" aria-hidden="true" />
            <span className="sr-only">(opens in your browser)</span>
          </a>
        </Row>
        <Separator />
        <p className="text-xs text-muted-foreground">
          The official VibeForge distribution is free. Copies and forks published by others are not official releases
          unless they come from the official repository.
        </p>
      </CardContent>
    </Card>
  );
}
