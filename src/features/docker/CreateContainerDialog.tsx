'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2, X } from 'lucide-react';
import { docker } from './client';
import { buttonClass, inputClass } from './ui';

type PortRow = { address: string; host: string; container: string; protocol: 'tcp' | 'udp' };
type EnvRow = { key: string; value: string };
type VolumeRow = { source: string; target: string; readOnly: boolean };
type LabelRow = { key: string; value: string };

const secretLooking = /pass|secret|token|key|credential|auth|private/i;

function Rows<T>({ title, rows, setRows, empty, render, addLabel }: {
  title: string; rows: T[]; setRows: (rows: T[]) => void; empty: T; addLabel: string;
  render: (row: T, update: (patch: Partial<T>) => void, index: number) => ReactNode;
}) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1 text-xs font-medium">{title}</legend>
      {rows.map((row, index) => (
        <div key={index} className="flex items-center gap-1.5">
          {render(row, (patch) => setRows(rows.map((entry, position) => position === index ? { ...entry, ...patch } : entry)), index)}
          <button type="button" className="rounded p-1 hover:bg-muted" aria-label={`Remove ${title.toLowerCase()} row ${index + 1}`} onClick={() => setRows(rows.filter((_, position) => position !== index))}><Trash2 className="size-3.5" /></button>
        </div>
      ))}
      <button type="button" className={buttonClass} onClick={() => setRows([...rows, { ...empty }])}><Plus className="size-3" />{addLabel}</button>
    </fieldset>
  );
}

export function CreateContainerDialog({ context, onClose, onCreated, initialImage = '' }: { context: string; onClose: () => void; onCreated: (id: string) => void; initialImage?: string }) {
  const [image, setImage] = useState(initialImage);
  const [name, setName] = useState('');
  const [command, setCommand] = useState('');
  const [network, setNetwork] = useState('');
  const [restart, setRestart] = useState('no');
  const [start, setStart] = useState(true);
  const [ports, setPorts] = useState<PortRow[]>([]);
  const [env, setEnv] = useState<EnvRow[]>([]);
  const [volumes, setVolumes] = useState<VolumeRow[]>([]);
  const [labels, setLabels] = useState<LabelRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const images = useQuery({ queryKey: ['docker', 'images', context], queryFn: () => docker<{ ref: string }[]>({ action: 'images', context }), retry: false, refetchOnWindowFocus: false });
  const networks = useQuery({ queryKey: ['docker', 'networks', context], queryFn: () => docker<{ name: string }[]>({ action: 'networks', context }), retry: false, refetchOnWindowFocus: false });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const { id } = await docker<{ id: string }>({
        action: 'create-container', context,
        spec: {
          image: image.trim(), name: name.trim() || undefined, command, network: network || undefined, restart, start,
          ports: ports.map((row) => ({ address: row.address.trim(), host: row.host.trim(), container: row.container.trim(), protocol: row.protocol })),
          env, volumes: volumes.map((row) => ({ ...row, source: row.source.trim(), target: row.target.trim() })), labels,
        },
      });
      onCreated(id);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[85] flex items-center justify-center bg-black/55 p-4">
      <form
        role="dialog" aria-modal="true" aria-labelledby="docker-create-title" data-docker-create-dialog
        className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl"
        onSubmit={(event) => { event.preventDefault(); void submit(); }}
      >
        <header className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 id="docker-create-title" className="text-sm font-semibold">New container <span className="font-normal text-muted-foreground">· context {context}</span></h2>
          <button type="button" aria-label="Close" className="rounded p-1 hover:bg-muted" onClick={onClose} disabled={busy}><X className="size-4" /></button>
        </header>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3 text-sm">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs">
              <span className="font-medium">Image (required)</span>
              <input required autoFocus name="image" list="docker-local-images" className={inputClass} placeholder="nginx:alpine" value={image} onChange={(event) => setImage(event.target.value)} />
              <datalist id="docker-local-images">{images.data?.filter((entry) => !entry.ref.startsWith('sha256')).map((entry) => <option key={entry.ref} value={entry.ref} />)}</datalist>
              <span className="block text-muted-foreground">Docker pulls the image if it is not local.</span>
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium">Name</span>
              <input name="name" className={inputClass} placeholder="Generated when empty" value={name} onChange={(event) => setName(event.target.value)} />
            </label>
            <label className="space-y-1 text-xs sm:col-span-2">
              <span className="font-medium">Command</span>
              <input name="command" className={`${inputClass} font-mono`} placeholder="Image default" value={command} onChange={(event) => setCommand(event.target.value)} />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium">Network</span>
              <select name="network" className={inputClass} value={network} onChange={(event) => setNetwork(event.target.value)}>
                <option value="">Default bridge</option>
                {networks.data?.filter((entry) => !['bridge', 'none'].includes(entry.name)).map((entry) => <option key={entry.name} value={entry.name}>{entry.name}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium">Restart policy</span>
              <select name="restart" className={inputClass} value={restart} onChange={(event) => setRestart(event.target.value)}>
                <option value="no">No</option><option value="on-failure">On failure</option><option value="unless-stopped">Unless stopped</option><option value="always">Always</option>
              </select>
            </label>
          </div>
          <Rows title="Ports" addLabel="Add port" rows={ports} setRows={setPorts} empty={{ address: '127.0.0.1', host: '', container: '', protocol: 'tcp' }} render={(row, update, index) => (
            <>
              <input aria-label={`Host address ${index + 1}`} className={`${inputClass} w-32`} value={row.address} onChange={(event) => update({ address: event.target.value })} />
              <input aria-label={`Host port ${index + 1}`} inputMode="numeric" className={`${inputClass} w-24`} placeholder="Auto" value={row.host} onChange={(event) => update({ host: event.target.value })} />
              <span aria-hidden>→</span>
              <input aria-label={`Container port ${index + 1}`} required inputMode="numeric" className={`${inputClass} w-24`} placeholder="80" value={row.container} onChange={(event) => update({ container: event.target.value })} />
              <select aria-label={`Protocol ${index + 1}`} className={`${inputClass} w-20`} value={row.protocol} onChange={(event) => update({ protocol: event.target.value as 'tcp' | 'udp' })}><option value="tcp">tcp</option><option value="udp">udp</option></select>
            </>
          )} />
          <p className="-mt-2 text-xs text-muted-foreground">Ports bind to 127.0.0.1 by default so services are not exposed to your network. Use 0.0.0.0 deliberately.</p>
          <Rows title="Environment" addLabel="Add variable" rows={env} setRows={setEnv} empty={{ key: '', value: '' }} render={(row, update, index) => (
            <>
              <input aria-label={`Variable name ${index + 1}`} required className={`${inputClass} w-48 font-mono`} placeholder="NAME" value={row.key} onChange={(event) => update({ key: event.target.value })} />
              <input aria-label={`Variable value ${index + 1}`} type={secretLooking.test(row.key) ? 'password' : 'text'} autoComplete="off" className={`${inputClass} font-mono`} placeholder="value" value={row.value} onChange={(event) => update({ value: event.target.value })} />
            </>
          )} />
          <Rows title="Volumes and binds" addLabel="Add mount" rows={volumes} setRows={setVolumes} empty={{ source: '', target: '', readOnly: false }} render={(row, update, index) => (
            <>
              <input aria-label={`Mount source ${index + 1}`} required className={`${inputClass} font-mono`} placeholder="volume-name or /absolute/host/path" value={row.source} onChange={(event) => update({ source: event.target.value })} />
              <input aria-label={`Mount target ${index + 1}`} required className={`${inputClass} font-mono`} placeholder="/container/path" value={row.target} onChange={(event) => update({ target: event.target.value })} />
              <label className="flex shrink-0 items-center gap-1 text-xs"><input type="checkbox" checked={row.readOnly} onChange={(event) => update({ readOnly: event.target.checked })} />Read-only</label>
            </>
          )} />
          <Rows title="Labels" addLabel="Add label" rows={labels} setRows={setLabels} empty={{ key: '', value: '' }} render={(row, update, index) => (
            <>
              <input aria-label={`Label key ${index + 1}`} required className={`${inputClass} font-mono`} placeholder="com.example.key" value={row.key} onChange={(event) => update({ key: event.target.value })} />
              <input aria-label={`Label value ${index + 1}`} className={`${inputClass} font-mono`} placeholder="value" value={row.value} onChange={(event) => update({ value: event.target.value })} />
            </>
          )} />
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={start} onChange={(event) => setStart(event.target.checked)} />Start after creating</label>
          {error && <p role="alert" className="whitespace-pre-wrap text-xs text-destructive">{error}</p>}
        </div>
        <footer className="flex justify-end gap-2 border-t border-border px-4 py-3">
          <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className={`${buttonClass} bg-primary text-primary-foreground hover:bg-primary/90`} disabled={busy || !image.trim()} title={image.trim() ? undefined : 'Enter an image first'} data-docker-create-submit>
            {busy ? 'Creating…' : start ? 'Create and start' : 'Create'}
          </button>
        </footer>
      </form>
    </div>
  );
}
