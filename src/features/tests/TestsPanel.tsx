'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { ChevronDown, ChevronRight, Circle, CircleCheck, CircleMinus, CircleX, FlaskConical, Loader2, Play, RefreshCw, Square } from 'lucide-react';

// The Tests view of the Code Workspace: tests found in the project (static discovery), run all / a file / a suite / one
// test with live results from /api/workspace/tests, failure details, and a jump to each test's source.

type Framework = 'node' | 'vitest' | 'jest' | 'flutter' | 'dart';
type Status = 'idle' | 'running' | 'passed' | 'failed' | 'skipped';
type Item = { id: string; name: string; path: string[]; kind: 'suite' | 'test'; line: number; modifier?: string; children: Item[] };
type TestFile = { file: string; relative: string; framework: Framework; items: Item[] };
type Discovery = { frameworks: Framework[]; missing: { framework: Framework; reason: string }[]; files: TestFile[]; tests: number; truncated: boolean };
type Result = { id: string; file: string; path: string[]; kind: 'suite' | 'test' | 'file'; status: Status; durationMs?: number; message?: string; stack?: string; expected?: string; actual?: string; line?: number };
type Summary = { passed: number; failed: number; skipped: number; durationMs: number; cancelled: boolean; exitCode: number | null; error?: string };
type RunEvent = { type: 'start'; framework: Framework; command: string } | { type: 'result'; result: Result } | { type: 'output'; text: string }
  | { type: 'error'; framework?: Framework; message: string } | { type: 'done'; summary: Summary };
type Target = { framework?: Framework; file?: string; name?: string[]; kind?: 'suite' | 'test' };

const headers = { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' };
const FRAMEWORK_LABEL: Record<Framework, string> = { node: 'node:test', vitest: 'Vitest', jest: 'Jest', flutter: 'flutter test', dart: 'dart test' };
const MAX_OUTPUT_LINES = 2000;
const iconButton = 'flex size-[22px] shrink-0 items-center justify-center rounded text-[var(--ws-c5c5c5)] hover:bg-ws-ink/10 disabled:opacity-35';

function StatusIcon({ status }: { status: Status }) {
  if (status === 'passed') return <CircleCheck aria-label="Passed" className="size-3.5 shrink-0 text-[var(--ws-73c991)]" />;
  if (status === 'failed') return <CircleX aria-label="Failed" className="size-3.5 shrink-0 text-[var(--ws-f48771)]" />;
  if (status === 'skipped') return <CircleMinus aria-label="Skipped" className="size-3.5 shrink-0 text-[var(--ws-8a8a8a)]" />;
  if (status === 'running') return <Loader2 aria-label="Running" className="size-3.5 shrink-0 animate-spin text-[var(--ws-75beff)]" />;
  return <Circle aria-label="Not run" className="size-3.5 shrink-0 text-[var(--ws-6e6e6e)]" />;
}

/** Status of a suite or file from its children: any failure wins, then running, then passed. */
function combine(statuses: Status[]): Status {
  if (!statuses.length) return 'idle';
  if (statuses.includes('failed')) return 'failed';
  if (statuses.includes('running')) return 'running';
  if (statuses.every((status) => status === 'skipped')) return 'skipped';
  if (statuses.every((status) => status === 'passed' || status === 'skipped')) return 'passed';
  return 'idle';
}

function Failure({ result }: { result: Result }) {
  return (
    <div className="mb-1 ml-9 mr-2 overflow-x-auto rounded-sm border-l-2 border-[var(--ws-f48771)] bg-ws-ink/[0.04] px-2 py-1 font-mono text-[11px] leading-[16px] text-[var(--ws-cccccc)]" data-test-failure={result.id}>
      {result.message && <pre className="whitespace-pre-wrap break-words">{result.message}</pre>}
      {(result.expected !== undefined || result.actual !== undefined) && (
        <div className="mt-1 grid grid-cols-[64px_1fr] gap-x-2">
          {result.expected !== undefined && <><span className="text-[var(--ws-73c991)]">Expected</span><span className="whitespace-pre-wrap break-all">{result.expected}</span></>}
          {result.actual !== undefined && <><span className="text-[var(--ws-f48771)]">Actual</span><span className="whitespace-pre-wrap break-all">{result.actual}</span></>}
        </div>
      )}
      {result.stack && <pre className="mt-1 whitespace-pre-wrap break-words text-[var(--ws-8a8a8a)]">{result.stack}</pre>}
    </div>
  );
}

function Row({ label, depth, status, open, onToggle, onRun, onClick, title, meta, testName, running }: {
  running: boolean; label: string; depth: number; status: Status; open?: boolean; onToggle?: () => void; onRun?: () => void; onClick?: () => void; title?: string; meta?: string; testName: string;
}) {
  return (
    <div className="group flex h-[22px] items-center pr-1 hover:bg-ws-ink/[0.08]" style={{ paddingLeft: 4 + depth * 12 }} data-test-node={testName} data-test-status={status}>
      <button type="button" aria-label={open ? 'Collapse' : 'Expand'} disabled={!onToggle} onClick={onToggle} className="flex size-4 shrink-0 items-center justify-center text-[var(--ws-c5c5c5)] disabled:invisible">
        {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
      </button>
      <button type="button" title={title} onClick={onClick ?? onToggle} className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[13px] text-[var(--ws-cccccc)]">
        <StatusIcon status={status} />
        <span className="truncate">{label}</span>
        {meta && <span className="shrink-0 text-[11px] text-[var(--ws-8a8a8a)]">{meta}</span>}
      </button>
      {onRun && (
        <button type="button" title={`Run ${label}`} aria-label={`Run ${label}`} data-test-action="run" disabled={running} onClick={onRun} className={`${iconButton} opacity-0 focus:opacity-100 group-hover:opacity-100`}>
          <Play className="size-3.5" />
        </button>
      )}
    </div>
  );
}

const fileKey = (relative: string) => `${relative}::`;
const relativeOfId = (id: string) => id.slice(0, id.indexOf('::'));

export function TestsPanel({ projectPath, onOpen }: { projectPath: string; onOpen: (path: string, line: number) => void }) {
  const [discovery, setDiscovery] = useState<Discovery | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState<Map<string, Result>>(new Map());
  const [running, setRunning] = useState(false);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [filter, setFilter] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [details, setDetails] = useState<Set<string>>(new Set());
  const [output, setOutput] = useState<string[]>([]);
  const [outputOpen, setOutputOpen] = useState(false);
  const [notices, setNotices] = useState<string[]>([]);
  const runRef = useRef<AbortController | null>(null);

  const discover = useCallback(async (signal?: AbortSignal) => {
    if (!projectPath) return;
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/workspace/tests', { method: 'POST', headers, body: JSON.stringify({ action: 'discover', root: projectPath }), signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Tests could not be discovered.');
      setDiscovery(data as Discovery);
    } catch (failure) {
      if (!signal?.aborted) setError(failure instanceof Error ? failure.message : 'Tests could not be discovered.');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [projectPath]);

  useEffect(() => {
    setDiscovery(null);
    setResults(new Map());
    setSummary(null);
    setOutput([]);
    const controller = new AbortController();
    void discover(controller.signal);
    return () => controller.abort();
  }, [discover]);

  // A run belongs to this panel: closing it (or switching projects) stops the tools it started.
  useEffect(() => () => runRef.current?.abort(), [projectPath]);

  /** Ids of the tests a target covers, so they show as running until their results arrive. */
  const scope = useCallback((target: Target) => {
    const ids: string[] = [];
    const walk = (items: Item[]) => { for (const item of items) { ids.push(item.id); walk(item.children); } };
    for (const file of discovery?.files ?? []) {
      if (target.file && file.file !== target.file) continue;
      if (target.framework && !target.file && file.framework !== target.framework) continue;
      if (!target.name) { walk(file.items); continue; }
      const prefix = `${file.relative}::${target.name.join(' > ')}`;
      const find = (items: Item[]) => { for (const item of items) { if (item.id === prefix) { ids.push(item.id); walk(item.children); } else find(item.children); } };
      find(file.items);
    }
    return ids;
  }, [discovery]);

  const run = useCallback(async (target: Target) => {
    if (!projectPath || runRef.current) return;
    const controller = new AbortController();
    runRef.current = controller;
    const covered = scope(target);
    const before = new Map(results);
    setResults((current) => {
      const next = new Map(current);
      for (const id of covered) next.set(id, { ...(next.get(id) ?? { id, file: '', path: [], kind: 'test' }), status: 'running', message: undefined, stack: undefined, expected: undefined, actual: undefined });
      return next;
    });
    setRunning(true);
    setSummary(null);
    setNotices([]);
    setOutput([]);
    let finished: Summary | null = null;
    try {
      const response = await fetch('/api/workspace/tests', { method: 'POST', headers, signal: controller.signal, body: JSON.stringify({ action: 'run', root: projectPath, ...target }) });
      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || `The tests could not start (HTTP ${response.status}).`);
      }
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        const events = lines.filter((line) => line.trim()).map((line) => JSON.parse(line) as RunEvent);
        const updates = events.filter((event): event is Extract<RunEvent, { type: 'result' }> => event.type === 'result');
        if (updates.length) setResults((current) => { const next = new Map(current); for (const { result } of updates) next.set(result.id, result); return next; });
        const texts = events.flatMap((event) => event.type === 'output' ? event.text.split('\n') : event.type === 'start' ? [`$ ${event.command}`] : event.type === 'error' ? [event.message] : []);
        if (texts.length) setOutput((current) => [...current, ...texts].slice(-MAX_OUTPUT_LINES));
        const errors = events.flatMap((event) => (event.type === 'error' ? [event.message] : []));
        if (errors.length) setNotices((current) => [...current, ...errors]);
        for (const event of events) if (event.type === 'done') finished = event.summary;
      }
    } catch (failure) {
      if (!controller.signal.aborted) setNotices((current) => [...current, failure instanceof Error ? failure.message : 'The tests could not run.']);
    } finally {
      // Tests that never reported (filtered out, cancelled, a tool that failed to start) go back to what they were.
      setResults((current) => {
        const next = new Map(current);
        for (const id of covered) if (next.get(id)?.status === 'running') { const previous = before.get(id); if (previous) next.set(id, previous); else next.delete(id); }
        return next;
      });
      if (runRef.current === controller) runRef.current = null;
      setRunning(false);
      setSummary(finished ?? (controller.signal.aborted ? { passed: 0, failed: 0, skipped: 0, durationMs: 0, cancelled: true, exitCode: null } : null));
    }
  }, [projectPath, results, scope]);

  const cancel = useCallback(async () => {
    await fetch('/api/workspace/tests', { method: 'POST', headers, body: JSON.stringify({ action: 'cancel', root: projectPath }) }).catch(() => undefined);
  }, [projectPath]);

  const statusOf = useCallback((item: Item): Status => {
    const own = results.get(item.id)?.status;
    if (item.kind === 'test') return own ?? 'idle';
    const child = combine(item.children.map(statusOf));
    return own === 'failed' || own === 'running' ? own : child === 'idle' && own ? own : child;
  }, [results]);

  // Results the static parser could not see (generated names, file load failures) are shown under their file.
  const extras = useMemo(() => {
    const known = new Set<string>();
    const walk = (items: Item[]) => { for (const item of items) { known.add(item.id); walk(item.children); } };
    for (const file of discovery?.files ?? []) walk(file.items);
    const byFile = new Map<string, Result[]>();
    for (const result of results.values()) {
      if (known.has(result.id) || result.kind === 'suite' || result.status === 'running' && result.file === '') continue;
      const relative = relativeOfId(result.id);
      byFile.set(relative, [...(byFile.get(relative) ?? []), result]);
    }
    return byFile;
  }, [discovery, results]);

  const query = filter.trim().toLowerCase();
  const matches = useCallback((item: Item): boolean => !query || item.name.toLowerCase().includes(query) || item.children.some(matches), [query]);

  const toggle = (set: Dispatch<SetStateAction<Set<string>>>, key: string) => set((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });

  function renderItem(file: TestFile, item: Item, depth: number): ReactNode {
    if (!matches(item)) return null;
    const status = statusOf(item);
    const result = results.get(item.id);
    const failed = item.kind === 'test' && result?.status === 'failed';
    const expandable = item.kind === 'suite' ? item.children.length > 0 : failed;
    const open = item.kind === 'suite' ? !collapsed.has(item.id) || !!query : details.has(item.id);
    const duration = result?.durationMs !== undefined && result.status !== 'running' ? `${Math.round(result.durationMs)} ms` : item.modifier && item.modifier !== 'each' ? item.modifier : undefined;
    return (
      <div key={item.id}>
        <Row
          running={running} testName={item.name} label={item.name} depth={depth} status={status} meta={duration} open={open}
          title={`${item.path.join(' › ')} (Ln ${item.line})`}
          onToggle={expandable ? () => toggle(item.kind === 'suite' ? setCollapsed : setDetails, item.id) : undefined}
          onClick={() => { onOpen(file.file, result?.line ?? item.line); if (failed && !details.has(item.id)) toggle(setDetails, item.id); }}
          onRun={() => void run({ framework: file.framework, file: file.file, name: item.path, kind: item.kind })}
        />
        {item.kind === 'suite' && open && item.children.map((child) => renderItem(file, child, depth + 1))}
        {failed && open && result && <Failure result={result} />}
      </div>
    );
  }

  const files = (discovery?.files ?? []).filter((file) => !query || file.relative.toLowerCase().includes(query) || file.items.some(matches));
  const totals = useMemo(() => {
    let passed = 0, failed = 0, skipped = 0;
    for (const result of results.values()) {
      if (result.kind === 'suite') continue;
      if (result.status === 'passed') passed++; else if (result.status === 'failed') failed++; else if (result.status === 'skipped') skipped++;
    }
    return { passed, failed, skipped };
  }, [results]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--ws-181818)] text-[var(--ws-cccccc)]">
      <div className="flex h-[35px] shrink-0 items-center justify-between px-3">
        <span className="text-[11px] font-medium tracking-wide">TESTING</span>
        <div className="flex items-center gap-0.5">
          <button type="button" title="Refresh Tests" data-test-action="refresh" disabled={loading || running} onClick={() => void discover()} className={iconButton}><RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} /></button>
          <button type="button" data-test-action="run-all" aria-label="Run All Tests" disabled={running || !discovery?.files.length} title={discovery?.files.length ? 'Run All Tests' : 'No tests were found'} onClick={() => void run({})} className={iconButton}><Play className="size-4" /></button>
          <button type="button" data-test-action="cancel" aria-label="Cancel Test Run" disabled={!running} title={running ? 'Cancel Test Run' : 'No test is running'} onClick={() => void cancel()} className={iconButton}><Square className="size-3.5" /></button>
        </div>
      </div>
      <div className="px-2 pb-2">
        <div className="flex h-[26px] items-center rounded-[2px] border border-transparent bg-[var(--ws-3c3c3c)] focus-within:border-[var(--ws-007fd4)]">
          <input aria-label="Filter tests" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter (e.g. text)" className="h-full min-w-0 flex-1 bg-transparent px-2 text-[13px] text-[var(--ws-cccccc)] outline-none placeholder:text-[var(--ws-989898)]" />
        </div>
      </div>
      <div data-test-summary="" data-test-running={running ? 'true' : 'false'} className="flex shrink-0 flex-wrap items-center gap-x-2 px-3 pb-1 text-[12px] text-[var(--ws-9a9a9a)]">
        {running ? <span className="flex items-center gap-1"><Loader2 className="size-3 animate-spin" />Running…</span>
          : summary ? <span>{summary.cancelled ? 'Cancelled · ' : ''}{summary.passed} passed · {summary.failed} failed · {summary.skipped} skipped · {(summary.durationMs / 1000).toFixed(1)} s</span>
          : discovery ? <span>{discovery.tests} test{discovery.tests === 1 ? '' : 's'} in {discovery.files.length} file{discovery.files.length === 1 ? '' : 's'}{discovery.frameworks.length ? ` · ${discovery.frameworks.map((name) => FRAMEWORK_LABEL[name]).join(', ')}` : ''}</span>
          : null}
        {running && (totals.passed + totals.failed + totals.skipped > 0) && <span>{totals.passed} passed · {totals.failed} failed</span>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {!projectPath && <p className="px-4 py-1 text-[13px] text-[var(--ws-9a9a9a)]">Open a folder to find its tests.</p>}
        {error && <p role="alert" className="px-4 py-1 text-[12px] text-[var(--ws-f48771)]">{error}</p>}
        {discovery?.missing.map((item) => <p key={item.reason} className="px-4 py-1 text-[12px] text-[var(--ws-cca700)]">{item.reason}</p>)}
        {notices.map((notice, index) => <p key={`${index}-${notice}`} role="alert" className="whitespace-pre-wrap px-4 py-1 text-[12px] text-[var(--ws-f48771)]">{notice}</p>)}
        {discovery && !discovery.files.length && !loading && (
          <div className="flex flex-col items-center gap-2 px-4 py-6 text-center text-[13px] text-[var(--ws-9a9a9a)]">
            <FlaskConical className="size-6" />
            <p>No tests found. VibeForge looks for *.test.* and *.spec.* files, __tests__ folders, and Dart *_test.dart files under test/.</p>
          </div>
        )}
        {discovery?.truncated && <p className="px-4 py-1 text-[11px] text-[var(--ws-8a8a8a)]">Showing the first test files only; the project is large.</p>}
        {files.map((file) => {
          const key = fileKey(file.relative);
          const fileResult = results.get(key);
          const extra = (extras.get(file.relative) ?? []).filter((result) => result.kind !== 'file');
          const status = combine([...file.items.map(statusOf), ...extra.map((result) => result.status), ...(fileResult ? [fileResult.status] : [])]);
          const open = !collapsed.has(key) || !!query;
          return (
            <section key={file.relative}>
              <Row
                running={running} testName={file.relative} label={file.relative} depth={0} status={status} meta={FRAMEWORK_LABEL[file.framework]} open={open}
                onToggle={() => toggle(setCollapsed, key)} onRun={() => void run({ framework: file.framework, file: file.file })}
              />
              {open && fileResult?.status === 'failed' && <Failure result={fileResult} />}
              {open && file.items.map((item) => renderItem(file, item, 1))}
              {open && extra.filter((result) => !query || result.path.join(' ').toLowerCase().includes(query)).map((result) => (
                <div key={result.id}>
                  <Row running={running} testName={result.path.at(-1) ?? result.id} label={result.path.join(' › ')} depth={1} status={result.status}
                    meta={result.durationMs !== undefined ? `${Math.round(result.durationMs)} ms` : undefined}
                    onClick={() => { onOpen(file.file, result.line ?? 1); if (result.status === 'failed') toggle(setDetails, result.id); }} />
                  {result.status === 'failed' && details.has(result.id) && <Failure result={result} />}
                </div>
              ))}
            </section>
          );
        })}
      </div>
      {output.length > 0 && (
        <div className="shrink-0 border-t border-ws-ink/[0.08]">
          <button type="button" aria-expanded={outputOpen} onClick={() => setOutputOpen((value) => !value)} className="flex h-[22px] w-full items-center gap-1 px-2 text-left text-[11px] font-medium tracking-wide text-[var(--ws-c5c5c5)] hover:bg-ws-ink/[0.08]">
            {outputOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}TEST OUTPUT
          </button>
          {outputOpen && <pre data-test-output="" className="max-h-48 overflow-auto whitespace-pre-wrap break-words px-3 pb-2 font-mono text-[11px] leading-[16px] text-[var(--ws-b0b0b0)]">{output.join('\n')}</pre>}
        </div>
      )}
    </div>
  );
}

export default TestsPanel;
