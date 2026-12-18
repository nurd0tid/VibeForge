'use client';

import { useRef, useState, type FormEvent } from 'react';
import { Database, Plus, Server } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { confirmDelete } from '@/lib/confirm-delete';
import { workbenchRequest, type Connection, type VpsConnection } from './client';

const control = 'h-9 w-full rounded-md border border-border bg-background px-2.5 text-sm outline-none focus:border-amber-500/70';
const action = 'rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50';
type Kind = Connection['kind'];

export function ConnectionList({ kind, profiles, loading, error, selected, onSelect, onCreate }: {
  kind: Kind; profiles: Connection[]; loading: boolean; error?: string; selected?: string;
  onSelect: (id: string) => void; onCreate: () => void;
}) {
  const Icon = kind === 'vps' ? Server : Database;
  return (
    <aside className="flex min-h-0 w-44 shrink-0 flex-col border-r border-border bg-muted/30 sm:w-56">
      <div className="flex h-14 items-center justify-between border-b border-border px-3">
        <span className="flex items-center gap-2 text-sm font-semibold"><Icon className="size-4 text-amber-700 dark:text-amber-400" />{kind === 'vps' ? 'VPS' : 'Database'}</span>
        <button type="button" onClick={onCreate} aria-label={kind === 'vps' ? 'Add VPS' : 'Add database'} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"><Plus className="size-4" /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {loading && <p className="px-2 py-2 text-sm text-muted-foreground">Loading connections…</p>}
        {error && <p role="alert" className="px-2 py-2 text-sm text-destructive">{error}</p>}
        {!loading && !error && profiles.length === 0 && <p className="px-2 py-2 text-sm text-muted-foreground">No saved connections.</p>}
        {profiles.map((profile) => (
          <button type="button" key={profile.id} onClick={() => onSelect(profile.id)} aria-pressed={selected === profile.id}
            className={`block w-full rounded-md border-l-2 p-2 text-left text-sm ${selected === profile.id ? 'border-amber-400 bg-muted' : 'border-transparent hover:bg-muted/70'}`}>
            <span className="block truncate font-medium">{profile.name}</span>
            <span className="block truncate font-mono text-[11px] text-muted-foreground">{profile.host}:{profile.port}</span>
          </button>
        ))}
      </div>
    </aside>
  );
}

export function ConnectionEditor({ kind, initial, vpsProfiles, onSaved, onCancel }: {
  kind: Kind; initial?: Connection; vpsProfiles: VpsConnection[];
  onSaved: (id?: string) => void; onCancel: () => void;
}) {
  const db = initial?.kind === 'database' ? initial : undefined;
  const vps = initial?.kind === 'vps' ? initial : undefined;
  const [host, setHost] = useState(initial?.host || '');
  const [port, setPort] = useState(initial?.port || (kind === 'vps' ? 22 : 5432));
  const [engine, setEngine] = useState(db?.engine || 'postgres');
  const [username, setUsername] = useState(initial?.username || '');
  const [database, setDatabase] = useState(db?.database || '');
  const [password, setPassword] = useState('');
  const [connectionUri, setConnectionUri] = useState('');
  const [tls, setTls] = useState(db?.tls ?? false);
  const [socketPath, setSocketPath] = useState(db?.socketPath || '');
  const [vpsId, setVpsId] = useState(db?.vpsId || '');
  const [key, setKey] = useState(vps?.fingerprint || '');
  const [trusted, setTrusted] = useState(Boolean(vps?.fingerprint));
  const [busy, setBusy] = useState<'' | 'save' | 'test' | 'host' | 'remove'>('');
  const loading = busy !== '';
  const [error, setError] = useState('');
  const [testResult, setTestResult] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const queryClient = useQueryClient();
  const tunnel = vpsProfiles.find((profile) => profile.id === vpsId);

  function importUri() {
    setError('');
    try {
      const url = new URL(connectionUri.trim());
      const protocol = url.protocol;
      if (!['postgres:', 'postgresql:', 'mysql:', 'mariadb:'].includes(protocol)) throw new Error('Use a PostgreSQL, MySQL, or MariaDB connection URI.');
      const next = protocol.startsWith('postgres') ? 'postgres' : 'mysql';
      const nextSocket = url.searchParams.get('socketPath') || url.searchParams.get('host') || '';
      const nextHost = url.hostname.replace(/^\[|\]$/g, '');
      const nextDatabase = decodeURIComponent(url.pathname.slice(1));
      const nextUser = decodeURIComponent(url.username);
      const nextPassword = decodeURIComponent(url.password);
      if ((!nextHost && !nextSocket) || !nextDatabase) throw new Error('The URI needs a server or socket and a database name.');
      setEngine(next);
      setPort(Number(url.port) || (next === 'postgres' ? 5432 : 3306));
      setHost(nextHost);
      setSocketPath(nextSocket);
      setDatabase(nextDatabase);
      if (nextUser) setUsername(nextUser);
      setPassword(nextPassword);
      setTls(!nextSocket && /^(require|verify-ca|verify-full|true)$/i.test(url.searchParams.get('sslmode') || url.searchParams.get('ssl') || ''));
      setConnectionUri('');
    } catch (failure) {
      setError(failure instanceof Error && failure.message.startsWith('The URI') ? failure.message : 'Use a valid PostgreSQL, MySQL, or MariaDB connection URI.');
    }
  }

  async function verifyHost() {
    setBusy('host');
    setError('');
    setTrusted(false);
    try {
      const reply = await workbenchRequest<{ fingerprint: string }>('/api/remote/vps', { action: 'fingerprint', host: host.trim(), port });
      setKey(reply.fingerprint);
    } catch (error) {
      setKey('');
      setError(error instanceof Error ? error.message : 'Could not read the SSH host key.');
    } finally { setBusy(''); }
  }

  function readForm(element: HTMLFormElement) {
    const values = new FormData(element);
    return {
        kind, id: initial?.id, name: values.get('name'), host: socketPath ? 'localhost' : host.trim(), port, username,
        password: values.get('password') || undefined,
        ...(kind === 'vps' ? { privateKey: values.get('privateKey') || undefined, passphrase: values.get('passphrase') || undefined, useSshAgent: values.has('useSshAgent'), agentSocket: String(values.get('agentSocket') ?? '').trim() || undefined, fingerprint: key }
          : { engine, database, tls: !socketPath && tls, tlsCa: values.get('tlsCa') || undefined, readOnly: values.has('readOnly'),
            vpsId: socketPath ? undefined : vpsId || undefined, socketPath: socketPath || undefined,
            mysqlPublicKey: values.get('mysqlPublicKey') || undefined }),
    };
  }

  async function test() {
    if (!form.current?.reportValidity()) return;
    const profile = readForm(form.current);
    setBusy('test');
    setError('');
    setTestResult('');
    try {
      const result = await workbenchRequest<{ version: string }>('/api/remote/database', { action: 'test', profile });
      setTestResult(result.version);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Connection test failed.');
    } finally { setBusy(''); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = readForm(event.currentTarget);
    setError('');
    setBusy('save');
    try {
      const response = await workbenchRequest<{ profile: Connection }>('/api/remote/profiles', input);
      await queryClient.invalidateQueries({ queryKey: ['workbench-connections'] });
      onSaved(response.profile.id);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Connection could not be saved.');
    } finally { setBusy(''); }
  }

  async function remove() {
    const result = await confirmDelete(`Remove ${initial?.name ?? 'this connection'}?`, 'The connection and its saved login are deleted from this computer. The server itself is not changed.', 'Remove');
    if (!result.isConfirmed) return;
    setBusy('remove');
    setError('');
    try {
      await workbenchRequest('/api/remote/profiles', { action: 'remove', id: initial?.id });
      await queryClient.invalidateQueries({ queryKey: ['workbench-connections'] });
      onSaved();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Connection could not be removed.');
    } finally { setBusy(''); }
  }

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center border-b border-border px-4">
        <h1 className="truncate text-sm font-semibold">{initial ? 'Edit' : 'Add'} {kind === 'vps' ? 'VPS' : 'database'}</h1>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-8">
      <form ref={form} onSubmit={submit} onChange={() => { if (testResult) setTestResult(''); }} className="mx-auto max-w-xl space-y-5">
        <p className="text-sm text-muted-foreground">Saved on this device and reused the next time you open it. Change a field only when that detail actually changed. Leave a stored password blank to keep it.</p>
        <fieldset disabled={loading} className="grid grid-cols-2 gap-3 text-sm">
          <label className="col-span-2 grid gap-1.5">Name<input className={control} name="name" required defaultValue={initial?.name} /></label>
          {kind === 'database' && <details className="col-span-2 rounded-md border border-border p-3">
            <summary className="cursor-pointer">Import connection URI</summary>
            <div className="mt-2 flex gap-2"><input aria-label="Connection URI" className={control} type="password" autoComplete="off" value={connectionUri} onChange={(event) => setConnectionUri(event.target.value)} placeholder="postgresql://… or mysql://…" />
              <button type="button" className={action} disabled={!connectionUri.trim()} title={connectionUri.trim() ? undefined : 'Paste a connection URI first'} onClick={importUri}>Import</button></div>
          </details>}
          {kind === 'database' && <label className="col-span-2 grid gap-1.5">Engine
            <select className={control} value={engine} onChange={(event) => {
              const next = event.target.value as 'postgres' | 'mysql';
              if (port === (engine === 'postgres' ? 5432 : 3306)) setPort(next === 'postgres' ? 5432 : 3306);
              setEngine(next);
            }}><option value="postgres">PostgreSQL</option><option value="mysql">MySQL / MariaDB</option></select>
          </label>}
          <label className="grid gap-1.5">Host<input className={control} required={!socketPath} disabled={Boolean(socketPath)} value={host} onChange={(event) => { setHost(event.target.value); setKey(''); setTrusted(false); }} /></label>
          <label className="grid gap-1.5">Port<input className={control} type="number" required min={1} max={65535} value={port || ''} onChange={(event) => { setPort(Number(event.target.value)); setKey(''); setTrusted(false); }} /></label>
          <label className="grid gap-1.5">Username<input className={control} required autoComplete="off" value={username} onChange={(event) => setUsername(event.target.value)} /></label>
          <label className="grid gap-1.5">Password<input className={control} name="password" type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder={initial?.hasPassword ? 'Stored password' : ''} /></label>
          {kind === 'vps' ? (
            <>
              <label className="col-span-2 grid gap-1.5">Private key<textarea className={`${control} h-16 py-2 font-mono`} name="privateKey" spellCheck={false} placeholder={vps?.hasPrivateKey ? 'Stored private key' : 'Optional OpenSSH private key'} /></label>
              <label className="grid gap-1.5">Key passphrase<input className={control} name="passphrase" type="password" autoComplete="new-password" placeholder={vps?.hasPassphrase ? 'Stored passphrase' : 'Optional'} /></label>
              <label className="flex items-center gap-2"><input type="checkbox" name="useSshAgent" defaultChecked={vps?.useSshAgent} />Use SSH agent</label>
              <label className="col-span-2 grid gap-1.5">SSH agent socket<input className={`${control} font-mono`} name="agentSocket" spellCheck={false} autoComplete="off" defaultValue={vps?.agentSocket}
                placeholder="Optional; empty uses the agent VibeForge was started with (SSH_AUTH_SOCK)" /></label>
              <div className="col-span-2 space-y-2 rounded-md border border-border p-3">
                <button type="button" className={action} onClick={() => void verifyHost()} disabled={!host || !port || loading} title={!host || !port ? 'Enter the host and port first' : undefined}>{busy === 'host' ? 'Checking host key…' : 'Check SSH host key'}</button>
                {key && <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={trusted} onChange={(event) => setTrusted(event.target.checked)} /><span>Trust this host fingerprint for {host}:{port}<span className="block break-all font-mono text-xs text-muted-foreground">{key}</span></span></label>}
              </div>
            </>
          ) : (
            <>
              <label className="col-span-2 grid gap-1.5">Database name<input className={control} required value={database} onChange={(event) => setDatabase(event.target.value)} /></label>
              <label className="col-span-2 grid gap-1.5">Connection path<select className={control} value={socketPath ? '' : vpsId} disabled={Boolean(socketPath)} onChange={(event) => setVpsId(event.target.value)}>
                <option value="">Direct connection</option>
                {vpsProfiles.map((profile) => <option value={profile.id} key={profile.id}>SSH via {profile.name}</option>)}
              </select>
                <span className="text-xs text-muted-foreground">{socketPath ? 'A Unix socket is used instead of the host and port.' : tunnel ? `SSH logs in to ${tunnel.name} on its own. The VPS screen does not need to be open.` : 'Connects straight to the host and port above.'}</span>
              </label>
              <label className="col-span-2 grid gap-1.5">Local Unix socket<input className={control} value={socketPath} onChange={(event) => setSocketPath(event.target.value)} placeholder={engine === 'postgres' ? 'Optional socket directory, e.g. /var/run/postgresql' : 'Optional socket file, e.g. /tmp/mysql.sock'} /></label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={tls && !socketPath} disabled={Boolean(socketPath)} onChange={(event) => setTls(event.target.checked)} />Verify server TLS certificate</label>
              <label className="flex items-center gap-2"><input type="checkbox" name="readOnly" defaultChecked={db?.readOnly ?? true} />Read-only queries</label>
              {tls && !socketPath && <label className="col-span-2 grid gap-1.5">Custom TLS CA certificate<textarea className={`${control} h-16 py-2 font-mono`} name="tlsCa" spellCheck={false} defaultValue={db?.tlsCa} placeholder="Optional trusted PEM certificate" /></label>}
              {engine === 'mysql' && <label className="col-span-2 grid gap-1.5">MySQL server RSA public key
                <textarea className={`${control} h-16 py-2 font-mono`} name="mysqlPublicKey" spellCheck={false} defaultValue={db?.mysqlPublicKey} placeholder="Optional trusted PEM key for authentication without TLS" />
              </label>}
            </>
          )}
        </fieldset>
        {busy === 'test' && <p role="status" className="text-sm text-muted-foreground">{socketPath ? 'Testing the local socket…' : tunnel ? `Testing through ${tunnel.name}…` : 'Testing the direct connection…'}</p>}
        {busy === 'save' && <p role="status" className="text-sm text-muted-foreground">Saving the connection…</p>}
        {error && <p role="alert" className="rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive">{error}</p>}
        {testResult && <p role="status" className="rounded-md border border-emerald-600/30 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">Connection successful. {testResult}</p>}
        <div className="flex items-center gap-2">
          <button type="submit" disabled={loading || (kind === 'vps' && !trusted)} title={kind === 'vps' && !trusted ? 'Check the SSH host key and trust it first' : undefined} className="rounded-md bg-amber-400 px-3 py-1.5 text-sm font-semibold text-neutral-950 hover:bg-amber-300 disabled:opacity-45">{busy === 'save' ? 'Saving…' : 'Save connection'}</button>
          {kind === 'database' && <button type="button" onClick={() => void test()} disabled={loading} className={action}>{busy === 'test' ? 'Testing connection…' : 'Test connection'}</button>}
          <button type="button" onClick={onCancel} className={action}>Cancel</button>
          {initial && <button type="button" disabled={loading} className="ml-auto px-2 py-1.5 text-sm text-destructive" onClick={() => void remove()}>{busy === 'remove' ? 'Removing…' : 'Remove'}</button>}
        </div>
      </form>
      </div>
    </section>
  );
}
