'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, RefreshCw, Smartphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useUiStore } from '@/stores/ui.store';
import {
  flutterBridge, flutterRequest, type FlutterDoctorResult, type FlutterInventory,
  type FlutterRequest, type FlutterTarget, type VirtualDevice,
} from '@/features/flutter/devices';

const subscribe = () => () => {};
const desktopAvailable = () => Boolean(flutterBridge());
const serverSnapshot = () => false;
const sdkSources = { automatic: 'Detected on this computer', selected: 'Selected for VibeForge', project: 'Selected for this project', fvm: 'Project FVM cache' };
const missingSdk = {
  automatic: 'Choose an installed Flutter SDK or follow the Flutter installation guide.',
  selected: 'The saved Flutter SDK is unavailable. Choose its current location or reset the selection.',
  project: 'The SDK selected for this project is unavailable. Choose its current location or reset the project selection.',
  fvm: 'The project FVM SDK is missing or outside an installed FVM cache. Choose its SDK folder explicitly.',
};
const tableStyle = 'w-full min-w-[38rem] text-left text-sm [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2 [&_tr]:border-b [&_tr]:border-border';
const headStyle = 'bg-muted/30 text-xs text-muted-foreground';

function ConnectedDevices({ rows }: { rows: FlutterTarget[] }) {
  return (
    <section className="space-y-2" aria-labelledby="connected-flutter">
      <h2 id="connected-flutter" className="text-sm font-medium">Connected Flutter targets</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No targets reported. Connect a device or start a configured virtual device, then refresh.</p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-border">
          <table className={tableStyle}>
            <thead className={headStyle}><tr><th scope="col">Target</th><th scope="col">Platform</th><th scope="col">Flutter support</th><th scope="col">Capabilities</th></tr></thead>
            <tbody>{rows.map((row) => (
              <tr key={row.id}>
                <td><div className="font-medium">{row.name}</div><div className="font-mono text-xs text-muted-foreground" title={row.id}>{row.id}</div></td>
                <td>{row.platform || 'Unknown'}{row.emulator ? ' · virtual' : ''}{row.sdk && <div className="text-xs text-muted-foreground">{row.sdk}</div>}</td>
                <td>{row.supported ? 'Supported' : 'Unsupported'}</td>
                <td className="text-xs text-muted-foreground">{[row.hotReload && 'Hot reload', row.hotRestart && 'Hot restart'].filter(Boolean).join(' · ') || '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function VirtualDevices({ inventory, disabled, choose }: {
  inventory: FlutterInventory;
  disabled: boolean;
  choose: (device: VirtualDevice) => void;
}) {
  return (
    <section className="space-y-2" aria-labelledby="virtual-flutter">
      <h2 id="virtual-flutter" className="text-sm font-medium">Configured virtual devices</h2>
      {inventory.emulators.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Create an Android AVD in Android Studio{inventory.host === 'darwin' ? ' or add a simulator in Xcode' : ''}, then refresh.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-border">
          <table className={tableStyle}>
            <thead className={headStyle}><tr><th scope="col">Device</th><th scope="col">Runtime</th><th scope="col">State</th><th scope="col" className="text-right">Action</th></tr></thead>
            <tbody>{inventory.emulators.map((row) => (
              <tr key={`${row.platform}:${row.id}`}>
                <td className="font-medium">{row.name}</td>
                <td>{row.runtime || 'Android AVD'}</td>
                <td>{row.state || 'Configured'}</td>
                <td className="text-right">
                  {row.state !== 'Booted' && (
                    <Button type="button" size="xs" variant="outline" disabled={disabled} aria-label={`Start ${row.name}`} onClick={() => choose(row)}>
                      Start
                    </Button>
                  )}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Workbench({ projectRoot }: { projectRoot: string | null }) {
  const queryClient = useQueryClient();
  const queryKey = ['flutter-inventory', projectRoot];
  const [operation, setOperation] = useState<{ label: string; background: boolean } | null>(null);
  const [message, setMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [doctor, setDoctor] = useState<FlutterDoctorResult | null>(null);
  const [target, setTarget] = useState<VirtualDevice | null>(null);
  const activeCheck = useRef<{ abort: AbortController; background: boolean } | null>(null);

  const inventory = useQuery({
    queryKey, retry: false, refetchOnWindowFocus: false, staleTime: 15000, gcTime: 60000,
    queryFn: ({ signal }) => flutterRequest<FlutterInventory>({ action: 'discover', projectRoot }, signal),
  });
  const info = inventory.data;
  const busy = Boolean(operation) || inventory.isFetching;
  const sdkChoice = info?.sdk?.source ?? info?.unavailable;

  useEffect(() => () => {
    if (activeCheck.current && !activeCheck.current.background) activeCheck.current.abort.abort();
  }, []);

  async function run(label: string, request: FlutterRequest) {
    if (activeCheck.current || inventory.isFetching) return;
    const abort = new AbortController();
    const background = request.action === 'start-emulator';
    activeCheck.current = { abort, background };
    setOperation({ label, background });
    setMessage('');
    setActionError('');
    try {
      if (request.action === 'doctor') {
        setDoctor(null);
        setDoctor(await flutterRequest<FlutterDoctorResult>(request, abort.signal));
        return;
      }
      if (request.action === 'start-emulator') {
        const { name, starting } = await flutterRequest<{ name: string; starting?: boolean }>(request, abort.signal);
        setMessage(starting
          ? `${name} is still starting, which can take several minutes the first time. Choose Refresh when its home screen shows.`
          : `${name} is ${request.platform === 'android' ? 'connected. Android may need a moment more to finish starting.' : 'ready.'}`);
        await queryClient.invalidateQueries({ queryKey });
        return;
      }
      const { changed } = await flutterRequest<{ changed: boolean }>(request, abort.signal);
      if (!changed) return;
      setDoctor(null);
      await inventory.refetch();
    } catch (error) {
      if (abort.signal.aborted) setMessage(background ? 'Stopped waiting. Check the selected virtual device for its current state.' : 'Flutter operation cancelled.');
      else setActionError(error instanceof Error ? error.message : 'The Flutter operation could not be completed.');
    } finally {
      activeCheck.current = null;
      setOperation(null);
    }
  }

  function cancel() {
    if (activeCheck.current) activeCheck.current.abort.abort();
    else {
      void queryClient.cancelQueries({ queryKey, exact: true });
      setMessage('Device discovery cancelled.');
    }
  }

  function sdkAction(action: 'choose-sdk' | 'reset-sdk', scope: 'default' | 'project') {
    return run(action === 'choose-sdk' ? 'Checking the selected SDK…' : 'Resetting SDK selection…', { action, projectRoot, scope });
  }

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><Smartphone className="size-4 text-muted-foreground" />Devices & SDK</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={!info?.sdk || busy} onClick={() => void run('Running Flutter Doctor…', { action: 'doctor', projectRoot })}>
            <Activity aria-hidden /> Flutter Doctor
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => { setMessage(''); setActionError(''); void inventory.refetch(); }}>
            <RefreshCw aria-hidden /> Refresh
          </Button>
          {busy && <Button type="button" size="sm" variant="outline" onClick={cancel}>{operation?.background ? 'Stop waiting' : 'Cancel'}</Button>}
        </div>
      </header>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
        {busy && <p role="status" className="text-sm text-muted-foreground">{operation?.label || 'Checking installed tools and devices…'}</p>}
        {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
        {actionError && <p role="alert" className="text-sm text-destructive">{actionError}</p>}
        {inventory.error && <p role="alert" className="text-sm text-destructive">{inventory.error.message}</p>}
        {info?.warnings.map((message) => <p key={message} className="text-sm text-muted-foreground">{message}</p>)}
        <section className="space-y-3 border-b border-border pb-4" aria-labelledby="sdk-heading">
          <h2 id="sdk-heading" className="text-sm font-medium">Flutter SDK</h2>
          {info?.sdk ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm [&_dd]:min-w-0 [&_dd]:break-words [&_dt]:text-muted-foreground">
              <dt>Version</dt><dd>Flutter {info.sdk.flutter}{info.sdk.dart && ` · Dart ${info.sdk.dart}`}{info.sdk.channel && ` · ${info.sdk.channel}`}</dd>
              <dt>Selection</dt><dd>{sdkSources[info.sdk.source]}{info.project && ` · ${info.project}`}</dd>
              <dt>Location</dt><dd className="font-mono text-xs">{info.sdk.root}</dd>
            </dl>
          ) : info && (
            <p className="text-sm text-muted-foreground">
              {missingSdk[info.unavailable ?? 'automatic']} <a href="https://docs.flutter.dev/install" className="text-primary underline" target="_blank" rel="noreferrer">Flutter installation guide</a>
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void sdkAction('choose-sdk', 'default')}>Choose default SDK</Button>
            {info?.project && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void sdkAction('choose-sdk', 'project')}>Choose project SDK</Button>}
            {sdkChoice === 'selected' && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void sdkAction('reset-sdk', 'default')}>Use automatically detected SDK</Button>}
            {sdkChoice === 'project' && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void sdkAction('reset-sdk', 'project')}>Reset project SDK</Button>}
          </div>
        </section>
        {info?.sdk && <ConnectedDevices rows={info.devices} />}
        {info && <VirtualDevices inventory={info} disabled={busy} choose={setTarget} />}
        {doctor && (
          <section className="space-y-2" aria-labelledby="doctor-heading">
            <div className="flex items-center justify-between gap-2">
              <h2 id="doctor-heading" className="text-sm font-medium">Flutter Doctor {doctor.code !== 0 && <span className="font-normal text-muted-foreground">· exit {doctor.code ?? 'unknown'}</span>}</h2>
              <Button type="button" size="xs" variant="ghost" onClick={() => setDoctor(null)}>Close diagnostics</Button>
            </div>
            <pre tabIndex={0} className="max-h-[28rem] overflow-auto rounded-md border border-border bg-muted/25 p-3 font-mono text-xs leading-relaxed">{doctor.output}</pre>
          </section>
        )}
      </div>
      <Dialog open={target !== null} onOpenChange={(open) => { if (!open) setTarget(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Start {target?.name}?</DialogTitle>
            <DialogDescription>VibeForge will start this device using your installed toolchain. The device can keep running in the background.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setTarget(null)}>Cancel</Button>
            <Button type="button" disabled={busy} onClick={() => {
              if (!target) return;
              setTarget(null);
              void run(`Starting ${target.name}…`, { action: 'start-emulator', projectRoot, platform: target.platform, target: target.id });
            }}>Start device</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** Flutter SDK, Doctor, connected devices and emulators; hosted by Flutter Builder's Devices & SDK surface. */
export function FlutterDevicesPanel() {
  const desktop = useSyncExternalStore(subscribe, desktopAvailable, serverSnapshot);
  const projectRoot = useUiStore((state) => state.openedFolder?.path ?? null);
  if (desktop) return <Workbench key={projectRoot ?? ''} projectRoot={projectRoot} />;
  return (
    <section className="p-4">
      <h2 className="text-sm font-semibold">Devices & SDK</h2>
      <p className="mt-2 text-sm text-muted-foreground">Open VibeForge Desktop to discover local SDKs and devices.</p>
    </section>
  );
}
