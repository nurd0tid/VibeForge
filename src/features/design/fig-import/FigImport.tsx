'use client';

// Track A — Import .fig file: file choice, progress with cancel, errors, and the import report.
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { AlertTriangle, CheckCircle2, Download, ExternalLink, FileWarning, Info, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { type DesignLocation, type DesignRef, type DesignView } from '@/features/design/client';
import { fontInstalled, formatBytes, groupIssues, phaseProgress, severityTotals, type FigImportReport } from '@/lib/fig-import-report';

type Bridge = {
  figImport?: (file: File, request: { jobId: string; location: DesignLocation }) => Promise<{ data: { cancelled?: boolean; view?: DesignView; report?: FigImportReport } } | { error: string }>;
  figImportCancel?: (jobId: string) => Promise<unknown>;
  onFigImportProgress?: (callback: (progress: { jobId?: string; phase?: string }) => void) => () => void;
};
const bridge = () => (typeof window === 'undefined' ? undefined : (window as Window & { vibeforgeDesktop?: Bridge }).vibeforgeDesktop);

type State =
  | { status: 'idle' }
  | { status: 'running'; jobId: string; fileName: string; size: number; phase?: string; cancelling?: boolean }
  | { status: 'error'; fileName: string; message: string }
  | { status: 'cancelled'; fileName: string }
  | { status: 'report'; report: FigImportReport; fresh: boolean };

/**
 * Import .fig: `start()` opens the file chooser; `showReport(ref)` reopens the import record of an imported design.
 * Render `element` once in the page. `onOpened` receives the saved, editable design.
 */
export function useFigImport({ target, current, onOpened, onSelectLayer }: {
  target: DesignLocation;
  /** The open design: its import record (if any) is looked up so the File menu can offer the report. */
  current?: DesignRef | null;
  onOpened: (view: DesignView, location: DesignLocation) => void;
  onSelectLayer?: (nodeId: string) => void;
}) {
  const [state, setState] = useState<State>({ status: 'idle' });
  const input = useRef<HTMLInputElement>(null);
  const available = Boolean(bridge()?.figImport);
  const [record, setRecord] = useState<{ key: string; report: FigImportReport | null }>({ key: '', report: null });
  const currentKey = current ? `${current.location.kind}:${'path' in current.location ? current.location.path : ''}|${current.id}` : '';
  useEffect(() => {
    if (!current) return;
    let live = true;
    readRecord(current).then((report) => { if (live) setRecord({ key: currentKey, report }); }, () => { if (live) setRecord({ key: currentKey, report: null }); });
    return () => { live = false; };
  }, [current, currentKey]);
  const imported = record.key === currentKey ? record.report : null;

  useEffect(() => {
    if (state.status !== 'running') return;
    const jobId = state.jobId;
    return bridge()?.onFigImportProgress?.((progress) => {
      if (progress.jobId !== jobId) return;
      setState((current) => (current.status === 'running' && current.jobId === jobId ? { ...current, phase: progress.phase } : current));
    });
  }, [state]);

  const start = useCallback(() => {
    if (state.status === 'running') return;
    input.current?.click();
  }, [state.status]);

  const run = useCallback(async (file: File) => {
    const desktop = bridge();
    if (!desktop?.figImport) { setState({ status: 'error', fileName: file.name, message: 'Import .fig files in VibeForge Desktop.' }); return; }
    const jobId = crypto.randomUUID();
    setState({ status: 'running', jobId, fileName: file.name, size: file.size });
    const response = await desktop.figImport(file, { jobId, location: target }).catch((error: unknown) => ({ error: error instanceof Error ? error.message : 'The .fig file could not be imported.' }));
    if ('error' in response) { setState({ status: 'error', fileName: file.name, message: response.error }); return; }
    if (response.data.cancelled || !response.data.view || !response.data.report) { setState({ status: 'cancelled', fileName: file.name }); return; }
    const { view, report } = response.data;
    onOpened(view, view.location ?? target);
    setState({ status: 'report', report, fresh: true });
  }, [onOpened, target]);

  const choose = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (file) void run(file);
  }, [run]);

  const cancel = useCallback(() => {
    if (state.status !== 'running') return;
    setState({ ...state, cancelling: true });
    void bridge()?.figImportCancel?.(state.jobId);
  }, [state]);

  const showReport = useCallback(() => {
    if (imported) setState({ status: 'report', report: { ...imported, issues: imported.issues ?? [] }, fresh: false });
  }, [imported]);

  const close = () => setState({ status: 'idle' });
  const element = (
    <>
      <input ref={input} type="file" hidden aria-label="Choose .fig file" accept=".fig" onChange={choose} data-fig-import-input />
      <Dialog open={state.status !== 'idle'} onOpenChange={(open) => { if (!open && state.status !== 'running') close(); }}>
        <DialogContent className={state.status === 'report' ? 'sm:max-w-2xl' : 'sm:max-w-md'} showCloseButton={state.status !== 'running'} aria-label="Import .fig file">
          {state.status === 'running' && <Running state={state} onCancel={cancel} />}
          {state.status === 'error' && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2"><FileWarning className="size-4 text-destructive" />Import failed</DialogTitle>
                <DialogDescription>{state.fileName ? `${state.fileName} was not imported. Nothing was saved and the file was not changed.` : 'The report could not be shown.'}</DialogDescription>
              </DialogHeader>
              <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{state.message}</p>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={close}>Close</Button>
                {state.fileName && <Button type="button" onClick={() => { close(); start(); }}>Choose another file…</Button>}
              </DialogFooter>
            </>
          )}
          {state.status === 'cancelled' && (
            <>
              <DialogHeader>
                <DialogTitle>Import cancelled</DialogTitle>
                <DialogDescription>{state.fileName} was not imported. Nothing was saved.</DialogDescription>
              </DialogHeader>
              <DialogFooter><Button type="button" onClick={close}>Close</Button></DialogFooter>
            </>
          )}
          {state.status === 'report' && <Report report={state.report} fresh={state.fresh} onClose={close} onSelectLayer={onSelectLayer ? (id) => { close(); onSelectLayer(id); } : undefined} />}
        </DialogContent>
      </Dialog>
    </>
  );
  return { start, showReport: imported ? showReport : undefined, element, available, running: state.status === 'running' };
}

/** The import record kept in a design imported from a .fig file, or null. */
async function readRecord(ref: DesignRef): Promise<FigImportReport | null> {
  const design = (window as Window & { vibeforgeDesktop?: { design?: (request: { action: 'import-report'; location: DesignLocation; id: string }) => Promise<{ data: unknown } | { error: string }> } }).vibeforgeDesktop?.design;
  if (!design) return null;
  const response = await design({ action: 'import-report', location: ref.location, id: ref.id });
  if ('error' in response) throw new Error(response.error);
  return (response.data as FigImportReport | null) ?? null;
}

function Running({ state, onCancel }: { state: Extract<State, { status: 'running' }>; onCancel: () => void }) {
  const { label, value } = phaseProgress(state.phase);
  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" aria-hidden />Importing {state.fileName}</DialogTitle>
        <DialogDescription>{formatBytes(state.size)} · The original file is only read, never changed.</DialogDescription>
      </DialogHeader>
      <div className="space-y-2" aria-live="polite">
        <Progress value={value} aria-label="Import progress" />
        <p className="text-xs text-muted-foreground" data-fig-import-phase={state.phase ?? 'starting'}>{state.cancelling ? 'Cancelling…' : `${label}…`}</p>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={state.cancelling} onClick={onCancel}>Cancel import</Button>
      </DialogFooter>
    </>
  );
}

const severityStyle = {
  unsupported: { icon: AlertTriangle, label: 'Not supported yet', className: 'text-amber-600 dark:text-amber-400' },
  approximated: { icon: Info, label: 'Approximated', className: 'text-sky-600 dark:text-sky-400' },
  info: { icon: CheckCircle2, label: 'Note', className: 'text-muted-foreground' },
} as const;

/** Official or publisher-maintained pages where the user can obtain a missing font lawfully. */
const FONT_SOURCES: Record<string, string> = {
  'Circular Std': 'https://lineto.com/typefaces/circular',
  'Eudoxus Sans': 'https://www.fontshare.com/fonts/eudoxus-sans',
  Lobster: 'https://fonts.google.com/specimen/Lobster',
  Satoshi: 'https://www.fontshare.com/fonts/satoshi',
  'SF Pro Text': 'https://developer.apple.com/fonts/',
};

function useInstalledFonts(families: string[], refreshKey: number) {
  return useMemo(() => {
    // The key deliberately invalidates this measurement after the user installs a font outside VibeForge.
    void refreshKey;
    if (typeof document === 'undefined') return new Map<string, boolean>();
    const context = document.createElement('canvas').getContext('2d');
    const result = new Map<string, boolean>();
    if (!context) return result;
    const measure = (font: string) => { context.font = font; return context.measureText('mmmmmmmmmmlli1WQ@#').width; };
    for (const family of families) result.set(family, family === '(default)' ? true : fontInstalled(family, measure));
    return result;
  }, [families, refreshKey]);
}

function Report({ report, fresh, onClose, onSelectLayer }: { report: FigImportReport; fresh: boolean; onClose: () => void; onSelectLayer?: (id: string) => void }) {
  const groups = useMemo(() => groupIssues(report), [report]);
  const totals = severityTotals(groups);
  const families = useMemo(() => report.fonts.map((font) => font.family), [report.fonts]);
  const [fontCheck, setFontCheck] = useState(0);
  const [loadingFonts, setLoadingFonts] = useState(false);
  const [fontMessage, setFontMessage] = useState('');
  const installed = useInstalledFonts(families, fontCheck);
  const missingFonts = report.fonts.filter((font) => installed.get(font.family) === false);
  const bundledMissingFonts = missingFonts.filter((font) => font.family === 'Eudoxus Sans' || font.family === 'Lobster');
  const counts = report.counts;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{fresh ? 'Imported as an editable design' : 'Import report'}</DialogTitle>
        <DialogDescription>
          {report.source.fileName ?? 'A .fig file'} · {formatBytes(report.source.byteLength)} · format {report.source.formatVersion} · {new Date(report.importedAt).toLocaleString()}
        </DialogDescription>
      </DialogHeader>
      <div className="max-h-[60vh] space-y-4 overflow-y-auto pr-1" data-fig-import-report>
        <dl className="grid grid-cols-3 gap-2 text-center sm:grid-cols-6">
          {([['pages', 'Pages'], ['layers', 'Layers'], ['components', 'Components'], ['instances', 'Instances'], ['textLayers', 'Text'], ['images', 'Images']] as const).map(([key, label]) => (
            <div key={key} className="rounded-md bg-muted px-2 py-1.5">
              <dt className="text-[11px] text-muted-foreground">{label}</dt>
              <dd className="text-sm font-semibold tabular-nums" data-fig-count={key}>{counts[key] ?? 0}</dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-muted-foreground">
          Every layer stays editable; nothing was flattened to an image. Fidelity is not guaranteed: the {totals.unsupported} unsupported and {totals.approximated} approximated
          properties below were kept as raw data on their layers so they are not lost. The original file is unchanged{report.source.sha256 ? ` (SHA-256 ${report.source.sha256.slice(0, 12)}…)` : ''}.
        </p>
        <section aria-label="Fonts">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Fonts</h3>
          {report.fonts.length ? (
            <ul className="space-y-0.5 text-sm">
              {report.fonts.map((font) => (
                <li key={font.family} className="flex items-center justify-between gap-2" data-fig-font={font.family} data-installed={String(installed.get(font.family) !== false)}>
                  <span className="truncate">{font.family} <span className="text-xs text-muted-foreground">{font.styles.join(', ')} · {font.layers} layer{font.layers === 1 ? '' : 's'}</span></span>
                  {installed.get(font.family) === false
                    ? <span className="shrink-0 text-xs text-amber-600 dark:text-amber-400">Missing: a fallback font is shown</span>
                    : <span className="shrink-0 text-xs text-muted-foreground">Installed</span>}
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">No text layers.</p>}
          {missingFonts.length > 0 && (
            <div className="mt-2 space-y-2">
              <p className="text-xs text-muted-foreground">
                VibeForge can load its bundled open-license fonts with one action. Other fonts need their publisher&apos;s license or platform-specific installer; the design keeps every original family name.
              </p>
              {fontMessage && <p role="status" className="text-xs text-muted-foreground">{fontMessage}</p>}
              <div className="flex flex-wrap gap-1.5">
                {missingFonts.map((font) => {
                  const href = FONT_SOURCES[font.family];
                  return href ? (
                    <a
                      key={font.family}
                      href={href}
                      target="_blank"
                      rel="noreferrer"
                      data-fig-font-source={font.family}
                      className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent"
                    >
                      <ExternalLink className="size-3" aria-hidden />
                      Get {font.family}
                    </a>
                  ) : null;
                })}
                <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => setFontCheck((value) => value + 1)}>
                  Recheck fonts
                </Button>
              </div>
            </div>
          )}
        </section>
        <section aria-label="Import issues">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">What was not imported exactly ({groups.length})</h3>
          {groups.length === 0 && <p className="text-sm text-muted-foreground">No differences were detected.</p>}
          <ul className="divide-y divide-border rounded-md border border-border">
            {groups.map((group) => {
              const style = severityStyle[group.severity];
              const Icon = style.icon;
              return (
                <li key={group.code} className="px-3 py-2" data-fig-issue={group.code}>
                  <div className="flex items-start gap-2">
                    <Icon className={`mt-0.5 size-3.5 shrink-0 ${style.className}`} aria-label={style.label} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm">{group.message}</p>
                      <p className="text-xs text-muted-foreground">{style.label} · {group.count} time{group.count === 1 ? '' : 's'} · <code>{group.code}</code></p>
                      {group.layers.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {group.layers.slice(0, 8).map((layer) => onSelectLayer && layer.nodeId
                            ? <button key={layer.nodeId} type="button" className="max-w-40 truncate rounded bg-muted px-1.5 py-0.5 text-xs hover:bg-accent" title={`Select ${layer.name ?? layer.nodeId}`} onClick={() => onSelectLayer(layer.nodeId!)}>{layer.name ?? layer.nodeId}</button>
                            : <span key={layer.nodeId} className="max-w-40 truncate rounded bg-muted px-1.5 py-0.5 text-xs">{layer.name ?? layer.nodeId}</span>)}
                          {group.layers.length > 8 && <span className="text-xs text-muted-foreground">+{group.layers.length - 8} more</span>}
                        </div>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          {report.issuesTruncated && <p className="mt-1 text-xs text-muted-foreground">Only the first entries of each kind are listed; the counts include all of them.</p>}
        </section>
      </div>
      <DialogFooter>
        {bundledMissingFonts.length > 0 && <Button type="button" variant="outline" disabled={loadingFonts} onClick={async () => {
          setLoadingFonts(true);
          setFontMessage('Loading bundled fonts in VibeForge…');
          try {
            const { loadBundledFigmaFonts } = await import('./bundled-fonts');
            const loaded = await loadBundledFigmaFonts(bundledMissingFonts.map((font) => font.family));
            setFontCheck((value) => value + 1);
            setFontMessage(loaded.length ? `Available in VibeForge: ${loaded.join(', ')}. Reopen the design if text has not refreshed.` : 'No bundled fonts were available for this import.');
          } catch (error) {
            setFontMessage(error instanceof Error ? `Could not load bundled fonts: ${error.message}` : 'Could not load bundled fonts.');
          } finally {
            setLoadingFonts(false);
          }
        }}>
          {loadingFonts ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Download className="size-3.5" aria-hidden />}
          Use available fonts{bundledMissingFonts.length > 1 ? ` (${bundledMissingFonts.length})` : ''}
        </Button>}
        <Button type="button" onClick={onClose}>{fresh ? 'Start editing' : 'Close'}</Button>
      </DialogFooter>
    </>
  );
}
