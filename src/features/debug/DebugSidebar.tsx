'use client';

import { useEffect, useState, type ReactNode } from 'react';
import {
  ArrowDownToLine, ArrowRightToLine, ArrowUpFromLine, ChevronDown, ChevronRight, Flame, Gauge, Pause, Pencil, Play, Plus, RefreshCw, RotateCcw, Square, Trash2, X, Zap,
} from 'lucide-react';
import {
  addWatch, breakpointKey, continueRun, defaultConfig, devToolsLink, editBreakpoint, hotReload, loadChildren, loadDevices, pauseRun, removeAllBreakpoints, removeBreakpoint,
  removeWatch, restartDebugging, selectFrame, setBreakpointEnabled, setExceptionFilters, startDebugging, stepInto, stepOut, stepOver, stopDebugging,
  useDebugStore, type DebugConfig, type DebugKind, type Variable,
} from './debug.store';

const KINDS: { kind: DebugKind; label: string }[] = [
  { kind: 'node', label: 'Node.js' },
  { kind: 'dart', label: 'Dart' },
  { kind: 'flutter', label: 'Flutter' },
];
const iconButton = 'flex size-[22px] items-center justify-center rounded-sm text-[var(--ws-c5c5c5)] hover:bg-ws-ink/10 disabled:opacity-35 disabled:hover:bg-transparent';
const field = 'h-[24px] min-w-0 rounded-[2px] border border-transparent bg-[var(--ws-3c3c3c)] px-2 text-[12px] text-[var(--ws-cccccc)] outline-none focus:border-[var(--ws-007fd4)]';

function Section({ title, count, children, actions, initiallyOpen = true }: { title: string; count?: number; children: ReactNode; actions?: ReactNode; initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <section className="border-t border-ws-ink/10" data-debug-section={title.toLowerCase().replace(/\s+/g, '-')}>
      <div className="flex items-center hover:bg-ws-ink/[0.04]">
        <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="flex min-w-0 flex-1 items-center gap-1 px-1.5 py-1 text-left text-[11px] font-medium uppercase tracking-wide text-[var(--ws-cccccc)]">
          {open ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
          <span className="truncate">{title}</span>
          {count !== undefined && <span className="ml-1 rounded bg-ws-ink/10 px-1 text-[10px] normal-case">{count}</span>}
        </button>
        {actions && <div className="flex shrink-0 items-center gap-0.5 pr-1">{actions}</div>}
      </div>
      {open && <div className="pb-1">{children}</div>}
    </section>
  );
}

function VariableNode({ item, depth }: { item: Variable; depth: number }) {
  const [open, setOpen] = useState(false);
  const children = useDebugStore((state) => (item.variablesReference ? state.children[item.variablesReference] : undefined));
  const expandable = item.variablesReference > 0;
  const toggle = () => {
    if (!expandable) return;
    if (!open && children === undefined) void loadChildren(item.variablesReference);
    setOpen((value) => !value);
  };
  return (
    <>
      <button type="button" data-debug-variable={item.name} onClick={toggle} title={`${item.name}: ${item.value}`} style={{ paddingLeft: 8 + depth * 12 }}
        className="flex h-[22px] w-full min-w-0 items-center gap-1 pr-2 text-left font-mono text-[12px] hover:bg-ws-ink/[0.06]">
        <span className="w-3.5 shrink-0">{expandable && (open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />)}</span>
        <span className="shrink-0 text-[var(--ws-dcb67a)]">{item.name}</span>
        <span className="shrink-0 text-[var(--ws-858585)]">:</span>
        <span className="truncate text-[var(--ws-8ec8ff)]" data-debug-value>{item.value}</span>
      </button>
      {open && expandable && <VariableChildren reference={item.variablesReference} depth={depth + 1} />}
    </>
  );
}

function VariableChildren({ reference, depth }: { reference: number; depth: number }) {
  const children = useDebugStore((state) => state.children[reference]);
  if (children === undefined || children === 'loading') return <p className="py-0.5 text-[12px] text-[var(--ws-858585)]" style={{ paddingLeft: 24 + depth * 12 }}>Loading…</p>;
  if (!Array.isArray(children)) return <p className="py-0.5 text-[12px] text-[var(--ws-f48771)]" style={{ paddingLeft: 24 + depth * 12 }}>{children.error}</p>;
  if (!children.length) return <p className="py-0.5 text-[12px] text-[var(--ws-858585)]" style={{ paddingLeft: 24 + depth * 12 }}>No properties</p>;
  return <>{children.map((item) => <VariableNode key={`${reference}:${item.name}`} item={item} depth={depth} />)}</>;
}

function ScopeNode({ name, reference, expensive }: { name: string; reference: number; expensive: boolean }) {
  const [open, setOpen] = useState(!expensive);
  const loaded = useDebugStore((state) => state.children[reference] !== undefined);
  return (
    <>
      <button type="button" data-debug-scope={name} onClick={() => { if (!open && !loaded) void loadChildren(reference); setOpen((value) => !value); }}
        className="flex h-[22px] w-full items-center gap-1 px-2 text-left text-[12px] text-[var(--ws-cccccc)] hover:bg-ws-ink/[0.06]">
        {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        <span>{name}</span>
      </button>
      {open && <VariableChildren reference={reference} depth={1} />}
    </>
  );
}

const shortPath = (root: string, path: string) => (path.startsWith(root) ? path.slice(root.length).replace(/^[/\\]/, '') : path);

export function DebugSidebar({ projectPath, activeFilePath, onOpen, onOpenUrl, flutterProject = false }: {
  projectPath: string;
  activeFilePath: string | null;
  onOpen: (path: string, line: number, column?: number) => void;
  /** Opens a URL (DevTools) inside the workspace; without it the link is copied to the clipboard. */
  onOpenUrl?: (url: string) => void;
  /** The project has a Flutter pubspec: the default configuration is Flutter with lib/main.dart. */
  flutterProject?: boolean;
}) {
  const session = useDebugStore((state) => state.session);
  const busy = useDebugStore((state) => state.busy);
  const error = useDebugStore((state) => state.error);
  const frames = useDebugStore((state) => state.frames);
  const selectedFrameId = useDebugStore((state) => state.selectedFrameId);
  const scopes = useDebugStore((state) => state.scopes);
  const stopReason = useDebugStore((state) => state.stopReason);
  const breakpoints = useDebugStore((state) => state.breakpoints);
  const verified = useDebugStore((state) => state.verified);
  const watches = useDebugStore((state) => state.watches[projectPath]);
  const watchValues = useDebugStore((state) => state.watchValues);
  const exceptionFilters = useDebugStore((state) => state.exceptionFilters);
  const devices = useDebugStore((state) => state.devices);
  const devicesError = useDebugStore((state) => state.devicesError);
  const [config, setConfig] = useState<DebugConfig>(() => defaultConfig(projectPath, activeFilePath, flutterProject));
  const [watchDraft, setWatchDraft] = useState('');
  const [linkNote, setLinkNote] = useState('');
  const [address, setAddress] = useState('');
  const [editing, setEditing] = useState<{ path: string; line: number; condition: string; hitCondition: string; logMessage: string } | null>(null);
  const live = Boolean(session && session.state !== 'ended' && session.root === projectPath);
  const paused = live && session?.state === 'paused';

  // Another project (or its kind became known): start from its own saved or default configuration.
  const configKey = `${projectPath}\u0000${flutterProject}`;
  const [configFor, setConfigFor] = useState(configKey);
  if (configFor !== configKey) {
    setConfigFor(configKey);
    setConfig(defaultConfig(projectPath, null, flutterProject));
  }
  useEffect(() => {
    if (config.kind === 'flutter' && devices === null) void loadDevices(projectPath).then((list) => {
      setConfig((current) => (current.kind === 'flutter' && !current.deviceId && list[0] ? { ...current, deviceId: (list.find((device) => device.id === 'macos' || device.id === 'linux' || device.id === 'windows') ?? list[0]).id } : current));
    });
  }, [config.kind, devices, projectPath]);

  const chooseKind = (kind: DebugKind) => {
    const fallback = kind === 'flutter' ? `${projectPath}/lib/main.dart` : config.program;
    const fits = kind === 'node' ? /\.[cm]?[jt]s$/i : /\.dart$/i;
    const program = activeFilePath && fits.test(activeFilePath) && kind !== 'flutter' ? activeFilePath : fits.test(config.program) ? config.program : kind === 'flutter' ? fallback : '';
    setConfig({ kind, program, deviceId: kind === 'flutter' ? config.deviceId : undefined });
  };

  const start = (noDebug = false) => { void startDebugging(projectPath, { ...config, noDebug }).catch(() => undefined); };
  const attach = () => {
    const target = address.trim();
    setAddress('');
    void startDebugging(projectPath, { ...config, noDebug: false }, target).catch(() => undefined);
  };
  const openDevTools = async () => {
    try {
      const url = await devToolsLink();
      if (onOpenUrl) onOpenUrl(url);
      else { await navigator.clipboard.writeText(url).catch(() => undefined); setLinkNote('DevTools link copied.'); }
    } catch (failure) {
      setLinkNote(failure instanceof Error ? failure.message : 'DevTools is not available.');
    }
  };

  const status = !session || session.root !== projectPath ? 'idle' : session.state;
  const breakpointList = Object.entries(breakpoints).filter(([path]) => path.startsWith(projectPath)).flatMap(([path, list]) => list.map((item) => ({ path, ...item })));
  const watchList = watches ?? [];

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--ws-181818)] text-[var(--ws-cccccc)]" data-debug-sidebar>
      <div className="flex h-[35px] shrink-0 items-center justify-between px-3">
        <span className="text-[11px] font-medium tracking-wide">RUN AND DEBUG</span>
        <span data-debug-status={status} className="text-[11px] text-[var(--ws-8a8a8a)]">
          {status === 'idle' ? '' : status === 'paused' ? `Paused${stopReason ? ` on ${stopReason}` : ''}` : status === 'running' ? (session?.config.noDebug ? 'Running' : 'Running') : status === 'starting' ? 'Starting…' : 'Ended'}
        </span>
      </div>

      {!live && (
        <div className="space-y-1.5 px-3 pb-2">
          <div className="flex gap-1" role="radiogroup" aria-label="Debugger">
            {KINDS.map(({ kind, label }) => (
              <button key={kind} type="button" role="radio" aria-checked={config.kind === kind} data-debug-kind={kind} onClick={() => chooseKind(kind)}
                className={`rounded px-2 py-0.5 text-[12px] ${config.kind === kind ? 'bg-ws-ink/15 text-ws-ink' : 'text-[var(--ws-8a8a8a)] hover:bg-ws-ink/[0.06] hover:text-ws-ink'}`}>{label}</button>
            ))}
          </div>
          <label className="block text-[12px]">
            <span className="mb-0.5 block text-[var(--ws-8a8a8a)]">Program</span>
            <div className="flex gap-1">
              <input aria-label="Program" value={config.program} onChange={(event) => setConfig({ ...config, program: event.target.value })} className={`${field} flex-1`} placeholder={config.kind === 'node' ? 'index.js' : 'lib/main.dart'} />
              <button type="button" title="Use the active file" disabled={!activeFilePath} onClick={() => activeFilePath && setConfig({ ...config, program: activeFilePath })} className="rounded px-1.5 text-[11px] text-[var(--ws-c5c5c5)] hover:bg-ws-ink/10 disabled:opacity-35">Active</button>
            </div>
          </label>
          {config.kind === 'flutter' && (
            <label className="block text-[12px]">
              <span className="mb-0.5 block text-[var(--ws-8a8a8a)]">Device</span>
              <div className="flex gap-1">
                <select aria-label="Device" value={config.deviceId ?? ''} onChange={(event) => setConfig({ ...config, deviceId: event.target.value || undefined })} className={`${field} flex-1`}>
                  {devices === null && <option value="">Looking for devices…</option>}
                  {devices?.length === 0 && <option value="">No devices found</option>}
                  {devices?.map((device) => <option key={device.id} value={device.id}>{device.name} ({device.targetPlatform})</option>)}
                </select>
                <button type="button" title="Refresh devices" aria-label="Refresh devices" onClick={() => { useDebugStore.setState({ devices: null }); }} className={iconButton}><RefreshCw className="size-3.5" /></button>
              </div>
              {devicesError && <p role="alert" className="mt-0.5 text-[11px] text-[var(--ws-f48771)]">{devicesError}</p>}
            </label>
          )}
          <div className="flex gap-1 pt-0.5">
            <button type="button" data-debug-action="start" title="Start Debugging (F5)" disabled={busy || !config.program || (config.kind === 'flutter' && !config.deviceId)} onClick={() => start(false)}
              className="flex h-[26px] flex-1 items-center justify-center gap-1 rounded-[2px] bg-[var(--ws-007acc)] px-2 text-[12px] text-white hover:bg-[var(--ws-007fd4)] disabled:opacity-40">
              <Play className="size-3.5" />{busy ? 'Starting…' : 'Start Debugging'}
            </button>
            <button type="button" data-debug-action="run" title="Run Without Debugging" disabled={busy || !config.program || (config.kind === 'flutter' && !config.deviceId)} onClick={() => start(true)}
              className="h-[26px] rounded-[2px] bg-ws-ink/10 px-2 text-[12px] hover:bg-ws-ink/15 disabled:opacity-40">Run</button>
          </div>
          {config.kind === 'flutter' && (
            <form className="space-y-1 border-t border-ws-ink/10 pt-1.5" onSubmit={(event) => { event.preventDefault(); attach(); }}>
              <label className="block text-[12px]">
                <span className="mb-0.5 block text-[var(--ws-8a8a8a)]">Attach to a running app</span>
                <div className="flex gap-1">
                  <input aria-label="VM service address" value={address} onChange={(event) => setAddress(event.target.value)} autoComplete="off" spellCheck={false}
                    placeholder="http://127.0.0.1:50000/token=/" className={`${field} flex-1 font-mono`} />
                  <button type="submit" data-debug-action="attach" disabled={busy || !address.trim() || !config.deviceId} className="h-[24px] rounded-[2px] bg-ws-ink/10 px-2 text-[12px] hover:bg-ws-ink/15 disabled:opacity-40">Attach</button>
                </div>
              </label>
              <p className="text-[11px] text-[var(--ws-8a8a8a)]">flutter run prints this address. Detaching leaves the app running. The address is not saved.</p>
            </form>
          )}
          {error && <p role="alert" className="text-[12px] text-[var(--ws-f48771)]">{error}</p>}
          {session?.state === 'ended' && session.root === projectPath && session.endReason && <p className="text-[11px] text-[var(--ws-8a8a8a)]">{session.endReason}</p>}
        </div>
      )}

      {live && session && (
        <div className="space-y-1 px-2 pb-2">
          <p className="truncate px-1 text-[12px]" title={session.program}>{session.label}: {session.program.split(/[/\\]/).pop()}{session.config.deviceId ? ` · ${session.config.deviceId}` : ''}{session.attached ? ' · attached' : ''}</p>
          <div className="flex flex-wrap items-center gap-0.5" role="toolbar" aria-label="Debug actions">
            {paused
              ? <button type="button" data-debug-action="continue" title="Continue (F5)" onClick={() => void continueRun()} className={iconButton}><Play className="size-3.5 text-[var(--ws-75beff)]" /></button>
              : <button type="button" data-debug-action="pause" title="Pause (F6)" disabled={session.config.noDebug} onClick={() => void pauseRun()} className={iconButton}><Pause className="size-3.5" /></button>}
            <button type="button" data-debug-action="next" title="Step Over (F10)" disabled={!paused} onClick={() => void stepOver()} className={iconButton}><ArrowRightToLine className="size-3.5" /></button>
            <button type="button" data-debug-action="stepIn" title="Step Into (F11)" disabled={!paused} onClick={() => void stepInto()} className={iconButton}><ArrowDownToLine className="size-3.5" /></button>
            <button type="button" data-debug-action="stepOut" title="Step Out (Shift+F11)" disabled={!paused} onClick={() => void stepOut()} className={iconButton}><ArrowUpFromLine className="size-3.5" /></button>
            {!session.attached && <button type="button" data-debug-action="restart" title="Restart (Ctrl/Cmd+Shift+F5)" onClick={() => void restartDebugging().catch(() => undefined)} className={iconButton}><RotateCcw className="size-3.5 text-[var(--ws-89d185)]" /></button>}
            <button type="button" data-debug-action="stop" title={session.attached ? 'Detach, the app keeps running (Shift+F5)' : 'Stop (Shift+F5)'} aria-label={session.attached ? 'Detach' : 'Stop'} onClick={() => void stopDebugging()} className={iconButton}><Square className="size-3.5 text-[var(--ws-f48771)]" /></button>
            {session.kind === 'flutter' && (
              <>
                <span className="mx-0.5 h-4 w-px bg-ws-ink/15" />
                <button type="button" data-debug-action="hotReload" title="Hot Reload" disabled={!session.appStarted} onClick={() => void hotReload(false)} className={iconButton}><Flame className="size-3.5 text-[var(--ws-cca700)]" /></button>
                <button type="button" data-debug-action="hotRestart" title="Hot Restart" disabled={!session.appStarted} onClick={() => void hotReload(true)} className={iconButton}><Zap className="size-3.5 text-[var(--ws-89d185)]" /></button>
              </>
            )}
            {(session.kind === 'flutter' || session.kind === 'dart') && (
              <button type="button" data-debug-action="devtools" title="Open DevTools" disabled={!session.vmServiceUri} onClick={() => void openDevTools()} className={iconButton}><Gauge className="size-3.5" /></button>
            )}
          </div>
          {linkNote && <p className="px-1 text-[11px] text-[var(--ws-8a8a8a)]">{linkNote}</p>}
          {session.devToolsUrl && <p className="truncate px-1 text-[11px] text-[var(--ws-8a8a8a)]" data-debug-devtools title={session.devToolsUrl}>DevTools: {session.devToolsUrl}</p>}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        <Section title="Variables">
          {!paused ? <p className="px-4 py-0.5 text-[12px] text-[var(--ws-858585)]">{live ? 'Pause the program to inspect variables.' : 'Not debugging.'}</p>
            : scopes.length === 0 ? <p className="px-4 py-0.5 text-[12px] text-[var(--ws-858585)]">Loading…</p>
              : scopes.map((scope) => <ScopeNode key={`${selectedFrameId}:${scope.variablesReference}`} name={scope.name} reference={scope.variablesReference} expensive={scope.expensive} />)}
        </Section>

        <Section title="Watch" count={watchList.length || undefined}>
          <form className="flex gap-1 px-2 pb-1" onSubmit={(event) => { event.preventDefault(); addWatch(projectPath, watchDraft); setWatchDraft(''); }}>
            <input aria-label="Add watch expression" value={watchDraft} onChange={(event) => setWatchDraft(event.target.value)} placeholder="Expression to watch" className={`${field} flex-1`} />
            <button type="submit" title="Add Expression" aria-label="Add Expression" disabled={!watchDraft.trim()} className={iconButton}><Plus className="size-3.5" /></button>
          </form>
          {watchList.map((expression) => {
            const value = watchValues[expression];
            return (
              <div key={expression} data-debug-watch={expression} className="group flex h-[22px] items-center gap-1 pl-4 pr-1 font-mono text-[12px] hover:bg-ws-ink/[0.06]">
                <span className="shrink-0 text-[var(--ws-dcb67a)]">{expression}</span>
                <span className="text-[var(--ws-858585)]">:</span>
                <span className={`min-w-0 flex-1 truncate ${value?.error ? 'text-[var(--ws-858585)]' : 'text-[var(--ws-8ec8ff)]'}`} data-debug-value>{paused ? (value?.value ?? '…') : 'not available'}</span>
                <button type="button" title="Remove Expression" aria-label={`Remove ${expression}`} onClick={() => removeWatch(projectPath, expression)} className={`${iconButton} opacity-0 group-hover:opacity-100`}><X className="size-3" /></button>
              </div>
            );
          })}
        </Section>

        <Section title="Call Stack" count={paused ? frames.length : undefined}>
          {!paused ? <p className="px-4 py-0.5 text-[12px] text-[var(--ws-858585)]">{live ? 'Running' : 'Not debugging.'}</p>
            : frames.map((frame) => (
              <button key={frame.id} type="button" data-debug-frame={frame.name} aria-current={frame.id === selectedFrameId}
                onClick={() => { void selectFrame(frame.id); if (frame.path) onOpen(frame.path, frame.line, frame.column); }}
                className={`flex h-[22px] w-full min-w-0 items-center gap-2 px-4 text-left text-[12px] hover:bg-ws-ink/[0.06] ${frame.id === selectedFrameId ? 'bg-ws-ink/[0.1]' : ''} ${frame.subtle ? 'text-[var(--ws-858585)]' : ''}`}>
                <span className="min-w-0 flex-1 truncate">{frame.name}</span>
                <span className="shrink-0 truncate text-[11px] text-[var(--ws-8a8a8a)]">{frame.source}:{frame.line}</span>
              </button>
            ))}
        </Section>

        <Section title="Breakpoints" count={breakpointList.length || undefined} actions={
          <button type="button" title="Remove All Breakpoints" aria-label="Remove All Breakpoints" disabled={!breakpointList.length} onClick={() => removeAllBreakpoints(projectPath)} className={iconButton}><Trash2 className="size-3.5" /></button>
        }>
          {[{ filter: 'uncaught', label: 'Uncaught Exceptions' }, { filter: 'all', label: 'All Exceptions' }].map(({ filter, label }) => (
            <label key={filter} className="flex h-[22px] items-center gap-2 px-4 text-[12px]">
              <input type="checkbox" checked={exceptionFilters.includes(filter)} onChange={(event) => void setExceptionFilters(event.target.checked ? [...exceptionFilters, filter] : exceptionFilters.filter((item) => item !== filter))} />
              {label}
            </label>
          ))}
          {breakpointList.map((bp) => {
            const unverified = live && verified[breakpointKey(bp.path, bp.line)] === false;
            return (
              <div key={`${bp.path}:${bp.line}`} data-debug-breakpoint={`${shortPath(projectPath, bp.path)}:${bp.line}`} className="group flex h-[22px] items-center gap-2 px-4 text-[12px] hover:bg-ws-ink/[0.06]">
                <input type="checkbox" aria-label={`Enable breakpoint ${shortPath(projectPath, bp.path)}:${bp.line}`} checked={bp.enabled} onChange={(event) => setBreakpointEnabled(bp.path, bp.line, event.target.checked)} />
                <button type="button" onClick={() => onOpen(bp.path, bp.line)} title={unverified ? 'Unverified breakpoint' : bp.path} className={`min-w-0 flex-1 truncate text-left ${unverified ? 'text-[var(--ws-858585)]' : ''}`}>
                  {bp.path.split(/[/\\]/).pop()} <span className="text-[var(--ws-8a8a8a)]">{shortPath(projectPath, bp.path).split(/[/\\]/).slice(0, -1).join('/')}</span>
                </button>
                {(bp.condition || bp.hitCondition || bp.logMessage) && (() => {
                  const detail = [bp.logMessage ? `Log: ${bp.logMessage}` : '', bp.condition ? `When ${bp.condition}` : '', bp.hitCondition ? `Hits ${bp.hitCondition}` : ''].filter(Boolean).join(' · ');
                  return <span data-debug-breakpoint-detail className="max-w-[45%] shrink truncate text-[11px] text-[var(--ws-8a8a8a)]" title={detail}>{detail}</span>;
                })()}
                <span className="shrink-0 text-[11px] text-[var(--ws-8a8a8a)]">{bp.line}</span>
                <button type="button" title="Edit Condition or Log Message" aria-label={`Edit breakpoint ${shortPath(projectPath, bp.path)}:${bp.line}`} onClick={() => setEditing({ path: bp.path, line: bp.line, condition: bp.condition ?? '', hitCondition: bp.hitCondition ?? '', logMessage: bp.logMessage ?? '' })} className={`${iconButton} opacity-0 group-hover:opacity-100 focus:opacity-100`}><Pencil className="size-3" /></button>
                <button type="button" title="Remove Breakpoint" aria-label={`Remove breakpoint ${shortPath(projectPath, bp.path)}:${bp.line}`} onClick={() => removeBreakpoint(bp.path, bp.line)} className={`${iconButton} opacity-0 group-hover:opacity-100`}><X className="size-3" /></button>
              </div>
            );
          })}
          {editing && (
            <form data-debug-breakpoint-editor className="mx-4 my-1 flex flex-col gap-1 rounded border border-ws-ink/10 p-2"
              onSubmit={(event) => { event.preventDefault(); editBreakpoint(editing.path, editing.line, editing); setEditing(null); }}
              onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setEditing(null); } }}>
              <span className="text-[11px] text-[var(--ws-8a8a8a)]">{shortPath(projectPath, editing.path)}:{editing.line}</span>
              <input autoFocus aria-label="Breakpoint condition" placeholder="Pause when this expression is true" value={editing.condition} onChange={(event) => setEditing({ ...editing, condition: event.target.value })} className={field} />
              <input aria-label="Hit count" placeholder="Pause on these hits: 3, >= 5, %2" value={editing.hitCondition} onChange={(event) => setEditing({ ...editing, hitCondition: event.target.value })} className={field} />
              <input aria-label="Log message" placeholder="Log a message instead of pausing, {expression} is evaluated" value={editing.logMessage} onChange={(event) => setEditing({ ...editing, logMessage: event.target.value })} className={field} />
              <div className="flex justify-end gap-1">
                <button type="button" onClick={() => setEditing(null)} className="rounded px-2 py-0.5 text-[12px] hover:bg-ws-ink/10">Cancel</button>
                <button type="submit" className="rounded bg-[var(--ws-007acc)] px-2 py-0.5 text-[12px] text-white">Save</button>
              </div>
            </form>
          )}
          {!breakpointList.length && <p className="px-4 py-0.5 text-[12px] text-[var(--ws-858585)]">Click left of a line number, or press F9, to add a breakpoint.</p>}
        </Section>
      </div>
    </div>
  );
}
