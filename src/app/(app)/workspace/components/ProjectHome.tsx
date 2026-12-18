'use client';

import Image from 'next/image';
import { useState } from 'react';
import Link from 'next/link';
import { FolderOpen, GitBranch, Plug, Server, Settings, ChevronLeft } from 'lucide-react';
import { workbenchRequest } from '@/features/remote/client';
import type { RemoteProject } from './RemoteWorkspace';
import { useUiStore, type OpenedFolder } from '@/stores/ui.store';

type BrowseResult = {
  currentPath: string;
  parentPath: string;
  directories: string[];
};

type DesktopBridge = {
  openFolder?: () => Promise<string | null>;
};

function parentLabel(fullPath: string) {
  const parts = fullPath.split(/[/\\]/).filter(Boolean);
  parts.pop();
  const parent = parts[parts.length - 1];
  return parent ? `~/${parent}` : fullPath;
}

function FolderList({ browse, onOpen }: { browse: BrowseResult | null; onOpen: (path: string) => void }) {
  return (
    <div className="max-h-[280px] overflow-y-auto rounded-lg border border-ws-ink/10">
      {browse && browse.parentPath !== browse.currentPath && (
        <button type="button" onClick={() => onOpen(browse.parentPath)} className="block w-full px-3 py-2 text-left text-[13px] text-[var(--ws-cfcfcf)] hover:bg-ws-ink/[0.06]">..</button>
      )}
      {browse?.directories.map((name) => (
        <button
          key={name}
          type="button"
          onClick={() => onOpen(`${browse.currentPath}/${name}`)}
          className="block w-full truncate px-3 py-2 text-left text-[13px] hover:bg-ws-ink/[0.06]"
        >
          {name}
        </button>
      ))}
    </div>
  );
}

export function ProjectHome({
  onOpened,
  onOpenRemote,
  onClose,
}: {
  onOpened: (folder: OpenedFolder) => void;
  onOpenRemote?: (project: RemoteProject) => void;
  onClose?: () => void;
}) {
  const recentFolders = useUiStore((state) => state.recentFolders);
  const [mode, setMode] = useState<'home' | 'browse' | 'clone' | 'remote'>('home');
  const [remoteProfiles, setRemoteProfiles] = useState<{ id: string; name: string; host: string; username: string }[] | null>(null);
  const [remoteId, setRemoteId] = useState('');
  const [remoteRoot, setRemoteRoot] = useState('');
  const [remoteError, setRemoteError] = useState('');
  const [browse, setBrowse] = useState<BrowseResult | null>(null);
  const [browseError, setBrowseError] = useState('');
  const [cloneUrl, setCloneUrl] = useState('');
  const [cloneError, setCloneError] = useState('');
  const [busy, setBusy] = useState(false);
  const [githubLogin, setGithubLogin] = useState('');
  const [githubToken, setGithubToken] = useState('');
  const [githubError, setGithubError] = useState('');
  const [repoQuery, setRepoQuery] = useState('');
  const [repos, setRepos] = useState<{ name: string; fullName: string; private: boolean; cloneUrl: string }[]>([]);
  const [selectedRepo, setSelectedRepo] = useState<{ fullName: string; cloneUrl: string } | null>(null);

  async function loadBrowse(nextPath?: string) {
    setBrowseError('');
    const query = nextPath ? `?path=${encodeURIComponent(nextPath)}` : '';
    const res = await fetch(`/api/workspace/browse${query}`);
    const data = await res.json();
    if (!res.ok) {
      setBrowseError(data.error || 'Could not open that folder.');
      return;
    }
    setBrowse(data);
  }

  async function loadGithub() {
    const status = await fetch('/api/github').then((res) => res.json());
    if (!status.connected) {
      setGithubLogin('');
      setRepos([]);
      return;
    }
    setGithubLogin(status.login || '');
    const repoRes = await fetch('/api/github/repos');
    const repoData = await repoRes.json();
    setRepos(repoData.repos || []);
  }

  // Each step loads its data when the user opens it (in the event, not in an effect); navigation loads again.
  function openBrowseStep() {
    setMode('browse');
    void loadBrowse();
  }
  function openRemoteStep() {
    setMode('remote');
    setRemoteError('');
    void workbenchRequest<{ profiles: { id: string; name: string; host: string; username: string }[] }>('/api/workspace/remote', { action: 'profiles' })
      .then((reply) => { setRemoteProfiles(reply.profiles); setRemoteId((current) => current || reply.profiles[0]?.id || ''); })
      .catch((error: Error) => setRemoteError(error.message));
  }
  async function openRemote() {
    const profile = remoteProfiles?.find((entry) => entry.id === remoteId);
    if (!profile || !remoteRoot.trim() || !onOpenRemote) return;
    setBusy(true);
    setRemoteError('');
    try {
      const reply = await workbenchRequest<{ root: string }>('/api/workspace/remote', { action: 'open', id: profile.id, root: remoteRoot.trim() });
      onOpenRemote({ profileId: profile.id, profileName: profile.name, root: reply.root });
    } catch (error) {
      setRemoteError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function openCloneStep() {
    setMode('clone');
    setSelectedRepo(null);
    void loadGithub();
  }

  function openPath(fullPath: string) {
    const name = fullPath.split(/[/\\]/).filter(Boolean).pop() || fullPath;
    onOpened({ path: fullPath, name });
  }

  async function openProject() {
    const desktop = (window as Window & { vibeforgeDesktop?: DesktopBridge }).vibeforgeDesktop;
    if (desktop?.openFolder) {
      const picked = await desktop.openFolder();
      if (picked) openPath(picked);
      return;
    }
    openBrowseStep();
  }

  async function cloneRepo() {
    if (!browse?.currentPath) return;
    setBusy(true);
    setCloneError('');
    try {
      const res = await fetch('/api/workspace/clone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: cloneUrl, parentPath: browse.currentPath }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCloneError(data.error || 'Could not clone that repository.');
        return;
      }
      openPath(data.path);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full w-full items-center justify-center overflow-y-auto bg-[var(--ws-141414)] px-6 py-10 text-[var(--ws-e8e8e8)]">
      <div className="w-full max-w-[560px]">
        {mode === 'home' && (
          <>
            <div className="mb-8 flex flex-col items-center text-center">
              <Image src="/icon.png" alt="" width={56} height={56} priority className="mb-4 size-14" />
              <h1 className="text-[22px] font-semibold tracking-[0.14em]">VIBEFORGE</h1>
              <p className="mt-2 text-[13px] text-[var(--ws-8d8d8d)]">
                {onClose ? (
                  <button type="button" onClick={onClose} className="hover:text-[var(--ws-d0d0d0)]">Back to workspace</button>
                ) : (
                  <span>Workspace</span>
                )}
                <span className="px-1.5 text-[var(--ws-4a4a4a)]">·</span>
                <Link href="/settings" className="hover:text-[var(--ws-d0d0d0)]">Settings</Link>
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button type="button" onClick={() => void openProject()} className="flex flex-col items-start gap-3 rounded-xl bg-primary px-4 py-4 text-left text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <FolderOpen className="size-5" />
                <span className="text-[14px] font-medium">Open project</span>
              </button>
              <button type="button" onClick={openCloneStep} className="flex flex-col items-start gap-3 rounded-xl border border-ws-ink/10 bg-[var(--ws-1c1c1c)] px-4 py-4 text-left hover:bg-[var(--ws-242424)]">
                <GitBranch className="size-5 text-[var(--ws-d0d0d0)]" />
                <span className="text-[14px]">Clone repo</span>
              </button>
              <Link href="/providers" className="flex flex-col items-start gap-3 rounded-xl border border-ws-ink/10 bg-[var(--ws-1c1c1c)] px-4 py-4 hover:bg-[var(--ws-242424)]">
                <Plug className="size-5 text-[var(--ws-d0d0d0)]" />
                <span className="text-[14px]">Connect model</span>
              </Link>
              <Link href="/settings" className="flex flex-col items-start gap-3 rounded-xl border border-ws-ink/10 bg-[var(--ws-1c1c1c)] px-4 py-4 hover:bg-[var(--ws-242424)]">
                <Settings className="size-5 text-[var(--ws-d0d0d0)]" />
                <span className="text-[14px]">Settings</span>
              </Link>
            </div>
            {onOpenRemote && (
              <button type="button" onClick={openRemoteStep} className="mt-3 flex w-full items-center gap-3 rounded-xl border border-ws-ink/10 bg-[var(--ws-1c1c1c)] px-4 py-3 text-left hover:bg-[var(--ws-242424)]">
                <Server className="size-5 text-[var(--ws-d0d0d0)]" />
                <span className="text-[14px]">Open a folder on a server (SSH)</span>
              </button>
            )}

            <div className="mt-8">
              <div className="mb-2 flex items-center justify-between px-1 text-[12px] text-[var(--ws-8a8a8a)]">
                <span>Recent projects</span>
              </div>
              {recentFolders.length === 0 ? (
                <p className="px-1 text-[13px] leading-6 text-[var(--ws-8a8a8a)]">
                  No project is open yet. Choose Open project and pick the folder on your computer, or clone a git address.
                </p>
              ) : (
                <div className="flex flex-col">
                  {recentFolders.map((folder) => (
                    <button
                      key={folder.path}
                      type="button"
                      onClick={() => openPath(folder.path)}
                      className="flex items-center justify-between gap-4 rounded-md px-1 py-1.5 text-left hover:bg-ws-ink/[0.05]"
                    >
                      <span className="truncate text-[13px]">{folder.name}</span>
                      <span className="shrink-0 text-[12px] text-[var(--ws-7d7d7d)]">{parentLabel(folder.path)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {mode === 'remote' && (
          <form className="rounded-xl border border-ws-ink/10 bg-[var(--ws-1c1c1c)] p-4" onSubmit={(event) => { event.preventDefault(); void openRemote(); }}>
            <button type="button" onClick={() => { setMode('home'); setRemoteError(''); }} className="mb-3 flex items-center gap-1 text-[13px] text-[var(--ws-b5b5b5)] hover:text-ws-ink">
              <ChevronLeft className="size-4" />
              Back
            </button>
            {remoteProfiles && remoteProfiles.length === 0 ? (
              <p className="text-[13px] leading-5 text-[var(--ws-cfcfcf)]">No server is saved yet. Add one with its verified host key in <Link href="/vps" className="underline">VPS</Link>, then come back.</p>
            ) : (
              <div className="grid gap-2 text-[13px]">
                <label className="grid gap-1">Server
                  <select aria-label="Server" value={remoteId} onChange={(event) => setRemoteId(event.target.value)} className="rounded-lg border border-ws-ink/10 bg-[var(--ws-141414)] px-3 py-2 outline-none">
                    {(remoteProfiles ?? []).map((profile) => <option key={profile.id} value={profile.id}>{profile.name} ({profile.username}@{profile.host})</option>)}
                  </select>
                </label>
                <label className="grid gap-1">Folder on the server
                  <input aria-label="Folder on the server" value={remoteRoot} onChange={(event) => setRemoteRoot(event.target.value)} placeholder="/home/me/app" className="rounded-lg border border-ws-ink/10 bg-[var(--ws-141414)] px-3 py-2 font-mono outline-none placeholder:text-[var(--ws-6a6a6a)]" />
                </label>
                <button type="submit" disabled={busy || !remoteId || !remoteRoot.trim()} title={!remoteId ? 'Choose a server first' : remoteRoot.trim() ? undefined : 'Enter the remote folder first'} className="mt-1 w-full rounded-lg bg-primary py-2 font-medium text-primary-foreground disabled:opacity-50">{busy ? 'Connecting…' : 'Open remote folder'}</button>
              </div>
            )}
            {remoteError && <p role="alert" className="mt-2 text-[13px] text-[var(--ws-f0a0a0)]">{remoteError}</p>}
          </form>
        )}

        {mode === 'browse' && (
          <div className="rounded-xl border border-ws-ink/10 bg-[var(--ws-1c1c1c)] p-4">
            <button type="button" onClick={() => { setMode('home'); setBrowseError(''); }} className="mb-3 flex items-center gap-1 text-[13px] text-[var(--ws-b5b5b5)] hover:text-ws-ink">
              <ChevronLeft className="size-4" />
              Back
            </button>
            <p className="mb-1 truncate font-mono text-[12px] text-[var(--ws-d0d0d0)]" title={browse?.currentPath}>{browse?.currentPath || 'Loading folders…'}</p>
            {browseError && <p className="mb-2 text-[13px] text-[var(--ws-f0a0a0)]">{browseError}</p>}
            <FolderList browse={browse} onOpen={(path) => void loadBrowse(path)} />
            <button
              type="button"
              disabled={!browse}
              onClick={() => browse && openPath(browse.currentPath)}
              className="mt-3 w-full rounded-lg bg-primary py-2 text-[13px] font-medium text-primary-foreground disabled:opacity-50"
            >
              Open this folder
            </button>
          </div>
        )}

        {mode === 'clone' && !selectedRepo && (
          <div className="rounded-xl border border-ws-ink/10 bg-[var(--ws-1c1c1c)] p-4">
            <button type="button" onClick={() => { setMode('home'); setCloneError(''); }} className="mb-3 flex items-center gap-1 text-[13px] text-[var(--ws-b5b5b5)] hover:text-ws-ink">
              <ChevronLeft className="size-4" />
              Back
            </button>
            {githubLogin ? (
              <div>
                <div className="mb-2 flex items-center justify-between text-[13px]">
                  <span>Repositories for {githubLogin}</span>
                  <button
                    type="button"
                    className="text-[12px] text-[var(--ws-8d8d8d)] hover:text-ws-ink"
                    onClick={() => {
                      void fetch('/api/github', { method: 'DELETE' }).then(() => {
                        setGithubLogin('');
                        setRepos([]);
                      });
                    }}
                  >
                    Disconnect
                  </button>
                </div>
                <input
                  value={repoQuery}
                  onChange={(event) => setRepoQuery(event.target.value)}
                  placeholder="Search repositories"
                  className="mb-2 w-full rounded-lg border border-ws-ink/10 bg-[var(--ws-141414)] px-3 py-2 text-[13px] outline-none placeholder:text-[var(--ws-6a6a6a)]"
                />
                <div className="max-h-72 overflow-y-auto rounded-lg border border-ws-ink/10">
                  {repos.filter((repo) => repo.fullName.toLowerCase().includes(repoQuery.trim().toLowerCase())).map((repo) => (
                    <button
                      key={repo.fullName}
                      type="button"
                      onClick={() => {
                        setSelectedRepo({ fullName: repo.fullName, cloneUrl: repo.cloneUrl });
                        setCloneUrl(repo.cloneUrl);
                        void loadBrowse();
                      }}
                      className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-[13px] hover:bg-ws-ink/[0.06]"
                    >
                      <span className="truncate">{repo.fullName}</span>
                      <span className="shrink-0 text-[11px] text-[var(--ws-8a8a8a)]">{repo.private ? 'Private' : 'Public'}</span>
                    </button>
                  ))}
                  {repos.length === 0 && <p className="px-3 py-4 text-[13px] text-[var(--ws-8d8d8d)]">No repositories on this account yet.</p>}
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-[13px] leading-5 text-[var(--ws-cfcfcf)]">Connect GitHub first. After that, pick a repository, then choose the folder where it should be cloned.</p>
                <input
                  type="password"
                  value={githubToken}
                  onChange={(event) => setGithubToken(event.target.value)}
                  placeholder="GitHub token"
                  className="w-full rounded-lg border border-ws-ink/10 bg-[var(--ws-141414)] px-3 py-2 text-[13px] outline-none placeholder:text-[var(--ws-6a6a6a)]"
                />
                {githubError && <p className="text-[13px] text-[var(--ws-f0a0a0)]">{githubError}</p>}
                <button
                  type="button"
                  onClick={() => {
                    setGithubError('');
                    void fetch('/api/github', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ token: githubToken }),
                    }).then(async (res) => {
                      const data = await res.json().catch(() => ({}));
                      if (!res.ok) {
                        setGithubError(typeof data.error === 'string' ? data.error : 'GitHub did not accept that token.');
                        return;
                      }
                      setGithubToken('');
                      await loadGithub();
                    });
                  }}
                  className="w-full rounded-lg bg-primary py-2 text-[13px] font-medium text-primary-foreground"
                >
                  Connect GitHub
                </button>
              </div>
            )}
          </div>
        )}

        {mode === 'clone' && selectedRepo && (
          <div className="rounded-xl border border-ws-ink/10 bg-[var(--ws-1c1c1c)] p-4">
            <button type="button" onClick={() => { setSelectedRepo(null); setCloneError(''); }} className="mb-3 flex items-center gap-1 text-[13px] text-[var(--ws-b5b5b5)] hover:text-ws-ink">
              <ChevronLeft className="size-4" />
              Repositories
            </button>
            <p className="mb-1 text-[13px]">Clone {selectedRepo.fullName} into</p>
            <p className="mb-2 truncate font-mono text-[12px] text-[var(--ws-d0d0d0)]" title={browse?.currentPath}>{browse?.currentPath || 'Choose a folder'}</p>
            {browseError && <p className="mb-2 text-[13px] text-[var(--ws-f0a0a0)]">{browseError}</p>}
            <FolderList browse={browse} onOpen={(path) => void loadBrowse(path)} />
            {cloneError && <p className="mt-2 text-[13px] text-[var(--ws-f0a0a0)]">{cloneError}</p>}
            <button
              type="button"
              disabled={busy || !browse}
              onClick={() => void cloneRepo()}
              className="mt-3 w-full rounded-lg bg-primary py-2 text-[13px] font-medium text-primary-foreground disabled:opacity-50"
            >
              {busy ? 'Cloning…' : 'Clone into this folder'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
