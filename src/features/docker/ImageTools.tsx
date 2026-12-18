'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { chooseFolder, docker, type StreamRequest, useLineStream } from './client';
import { buttonClass, inputClass, LogView, useConfirm } from './ui';

type Registries = { mode: 'vibeforge' | 'docker'; servers: string[]; store: string; configFolder: string | null };

/** Registry host an image reference pushes to (docker.io when the first part is not a host). */
export function registryOf(ref: string) {
  const first = ref.split('/')[0];
  return ref.includes('/') && (/[.:]/.test(first) || first === 'localhost') ? first : 'docker.io';
}

export function StreamPanel({ title, request, onDone }: { title: string; request: StreamRequest; onDone: () => void }) {
  const stream = useLineStream(request, 600);
  const state = stream.running ? ' · in progress' : stream.exitCode === 0 ? ' · complete' : stream.error || stream.exitCode ? ' · failed' : '';
  return (
    <section aria-label={title} className="flex max-h-80 min-h-40 flex-col gap-2 border-b border-border px-4 py-3" data-docker-stream={request.kind}>
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-medium">{title}{state}</h3>
        <button type="button" className={buttonClass} onClick={onDone}>{stream.running ? 'Cancel' : 'Close'}</button>
      </div>
      <LogView label={`${title} output`} {...stream} />
    </section>
  );
}

/** Build an image from a local folder with optional build arguments (values never shown in output). */
export function BuildForm({ context, onStart, onCancel }: { context: string; onStart: (request: StreamRequest) => void; onCancel: () => void }) {
  const [root, setRoot] = useState('');
  const [dockerfile, setDockerfile] = useState('Dockerfile');
  const [tag, setTag] = useState('');
  const [args, setArgs] = useState<{ key: string; value: string }[]>([]);
  return (
    <form aria-label="Build image" className="grid gap-2 border-b border-border px-4 py-3 text-xs md:grid-cols-2" onSubmit={(event) => {
      event.preventDefault();
      onStart({ kind: 'build', context, root, dockerfile: dockerfile.trim() || 'Dockerfile', tag: tag.trim(), buildArgs: args.filter((entry) => entry.key.trim()) });
    }}>
      <div className="flex items-center gap-2 md:col-span-2">
        <button type="button" className={buttonClass} onClick={async () => setRoot((await chooseFolder()) ?? root)}>{root ? 'Change build folder' : 'Choose build folder…'}</button>
        <span className="min-w-0 truncate font-mono text-muted-foreground" data-docker-build-root>{root || 'No folder chosen'}</span>
      </div>
      <label className="space-y-1">Dockerfile (inside the folder)<input aria-label="Dockerfile path" className={`${inputClass} font-mono text-xs`} value={dockerfile} onChange={(event) => setDockerfile(event.target.value)} /></label>
      <label className="space-y-1">Tag<input aria-label="Build tag" placeholder="my-app:dev" className={`${inputClass} font-mono text-xs`} value={tag} onChange={(event) => setTag(event.target.value)} /></label>
      <div className="space-y-1 md:col-span-2">
        <p>Build arguments <span className="text-muted-foreground">(values are passed privately and masked in the output)</span></p>
        {args.map((entry, index) => (
          <div key={index} className="flex gap-2">
            <input aria-label={`Build argument ${index + 1} name`} placeholder="NAME" className={`${inputClass} font-mono text-xs`} value={entry.key} onChange={(event) => setArgs(args.map((item, at) => (at === index ? { ...item, key: event.target.value } : item)))} />
            <input aria-label={`Build argument ${index + 1} value`} type="password" placeholder="value" className={`${inputClass} font-mono text-xs`} value={entry.value} onChange={(event) => setArgs(args.map((item, at) => (at === index ? { ...item, value: event.target.value } : item)))} />
            <button type="button" className={buttonClass} aria-label={`Remove build argument ${index + 1}`} onClick={() => setArgs(args.filter((_, at) => at !== index))}>Remove</button>
          </div>
        ))}
        <button type="button" className={buttonClass} onClick={() => setArgs([...args, { key: '', value: '' }])}>Add build argument</button>
      </div>
      <div className="flex gap-2 md:col-span-2">
        <button type="submit" className={buttonClass} disabled={!root || !tag.trim()} title={!root ? 'Choose the build folder first' : tag.trim() ? undefined : 'Enter a tag first'}>Build</button>
        <button type="button" className={buttonClass} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/**
 * Registry sign-in. By default credentials stay in VibeForge's own encrypted store and reach the Docker CLI only in a
 * private config for one command. "Use Docker's credential store" is an explicit opt-in that shares Docker's helper.
 */
export function RegistryPanel({ context, onClose }: { context: string; onClose: () => void }) {
  const confirm = useConfirm();
  const [server, setServer] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const list = useQuery({ queryKey: ['docker', 'registries'], queryFn: () => docker<Registries>({ action: 'registries', context }), retry: false });
  async function login() {
    setBusy(true);
    setMessage('');
    try {
      await docker({ action: 'registry-login', context, server: server.trim(), username, password });
      setPassword('');
      setMessage(`Signed in to ${server.trim()}.`);
      await list.refetch();
    } catch (failure) { setMessage((failure as Error).message); } finally { setBusy(false); }
  }
  async function chooseMode(mode: 'vibeforge' | 'docker') {
    if (!list.data || mode === list.data.mode) return;
    const answer = await confirm({
      title: mode === 'docker' ? "Use Docker's credential store?" : "Use VibeForge's encrypted store?", context, resources: [mode === 'docker' ? 'Docker credential helper (shared with the docker CLI and other tools)' : 'VibeForge encrypted store (only VibeForge reads it)'],
      description: mode === 'docker'
        ? 'New sign-ins will be saved where the docker CLI keeps them (for example the macOS Keychain), so other tools on this computer can use them too. Existing VibeForge sign-ins are not moved.'
        : 'New sign-ins will be saved encrypted for VibeForge only. Sign-ins already in Docker\'s store stay there.',
      confirmLabel: mode === 'docker' ? "Use Docker's store" : "Use VibeForge's store", destructive: false,
    });
    if (!answer.confirmed) return;
    await docker({ action: 'registry-mode', context, mode }).catch((failure: Error) => setMessage(failure.message));
    await list.refetch();
  }
  async function logout(name: string) {
    const answer = await confirm({ title: 'Sign out of registry?', context, resources: [name], description: 'Removes the saved VibeForge credentials for this registry.', confirmLabel: 'Sign out' });
    if (!answer.confirmed) return;
    await docker({ action: 'registry-logout', context, server: name }).catch((failure: Error) => setMessage(failure.message));
    await list.refetch();
  }
  return (
    <section aria-label="Registries" className="space-y-2 border-b border-border px-4 py-3 text-xs">
      <div className="flex items-center justify-between"><h3 className="font-medium">Registries</h3><button type="button" className={buttonClass} onClick={onClose}>Close</button></div>
      {list.data && (
        <fieldset className="space-y-1" data-registry-mode={list.data.mode}>
          <legend className="mb-1">Where sign-ins are saved</legend>
          <label className="flex items-center gap-2"><input type="radio" name="registry-mode" checked={list.data.mode === 'vibeforge'} onChange={() => void chooseMode('vibeforge')} />VibeForge encrypted store (recommended; only VibeForge can read it)</label>
          <label className="flex items-center gap-2"><input type="radio" name="registry-mode" checked={list.data.mode === 'docker'} onChange={() => void chooseMode('docker')} />Use Docker&apos;s credential store (shared with the docker CLI)</label>
          <p className="text-muted-foreground" data-registry-store>Now: {list.data.store}{list.data.configFolder ? <> · <span className="font-mono">{list.data.configFolder}</span></> : null}</p>
        </fieldset>
      )}
      <ul aria-label="Signed-in registries" className="space-y-1">
        {list.data?.servers.length === 0 && <li className="text-muted-foreground">Not signed in to any registry.</li>}
        {list.data?.servers.map((name) => <li key={name} className="flex items-center justify-between rounded border border-border px-2 py-1 font-mono">{name}<button type="button" className={buttonClass} onClick={() => void logout(name)}>Sign out</button></li>)}
      </ul>
      <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void login(); }}>
        <input aria-label="Registry host" placeholder="registry.example.com" className={`${inputClass} h-7 w-56 font-mono text-xs`} value={server} onChange={(event) => setServer(event.target.value)} />
        <input aria-label="Registry user name" placeholder="user" autoComplete="off" className={`${inputClass} h-7 w-40 text-xs`} value={username} onChange={(event) => setUsername(event.target.value)} />
        <input aria-label="Registry password or token" type="password" placeholder="password or token" autoComplete="off" className={`${inputClass} h-7 w-48 text-xs`} value={password} onChange={(event) => setPassword(event.target.value)} />
        <button type="submit" className={buttonClass} disabled={busy || !server.trim() || !username.trim() || !password} title={server.trim() && username.trim() && password ? undefined : 'Enter the registry, username and password'}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
