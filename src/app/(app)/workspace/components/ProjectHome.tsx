'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { FolderOpen, GitBranch, Plug, Settings, ChevronLeft } from 'lucide-react';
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

export function ProjectHome({
  onOpened,
  onClose,
}: {
  onOpened: (folder: OpenedFolder) => void;
  onClose?: () => void;
}) {
  const recentFolders = useUiStore((state) => state.recentFolders);
  const [mode, setMode] = useState<'home' | 'browse' | 'clone'>('home');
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

  useEffect(() => {
    if (mode === 'browse' || mode === 'clone') {
      void loadBrowse(browse?.currentPath);
    }
    if (mode === 'clone') void loadGithub();
    // Load once when the step opens. Further navigation calls loadBrowse directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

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
    setMode('browse');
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
    <div className="flex h-full w-full items-center justify-center overflow-y-auto bg-[#141414] px-6 py-10 text-[#e8e8e8]">
      <div className="w-full max-w-[560px]">
        {mode === 'home' && (
          <>
            <div className="mb-8 flex flex-col items-center text-center">
              <img src="/icon.png" alt="" className="mb-4 size-14" />
              <h1 className="text-[22px] font-semibold tracking-[0.14em]">VIBEFORGE</h1>
              <p className="mt-2 text-[13px] text-[#8d8d8d]">
                {onClose ? (
                  <button type="button" onClick={onClose} className="hover:text-[#d0d0d0]">Back to workspace</button>
                ) : (
                  <span>Workspace</span>
                )}
                <span className="px-1.5 text-[#4a4a4a]">·</span>
                <Link href="/settings" className="hover:text-[#d0d0d0]">Settings</Link>
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button type="button" onClick={() => void openProject()} className="flex flex-col items-start gap-3 rounded-xl bg-white px-4 py-4 text-left text-black">
                <FolderOpen className="size-5" />
                <span className="text-[14px] font-medium">Open project</span>
              </button>
              <button type="button" onClick={() => setMode('clone')} className="flex flex-col items-start gap-3 rounded-xl border border-white/10 bg-[#1c1c1c] px-4 py-4 text-left hover:bg-[#242424]">
                <GitBranch className="size-5 text-[#d0d0d0]" />
                <span className="text-[14px]">Clone repo</span>
              </button>
              <Link href="/providers" className="flex flex-col items-start gap-3 rounded-xl border border-white/10 bg-[#1c1c1c] px-4 py-4 hover:bg-[#242424]">
                <Plug className="size-5 text-[#d0d0d0]" />
                <span className="text-[14px]">Connect model</span>
              </Link>
              <Link href="/settings" className="flex flex-col items-start gap-3 rounded-xl border border-white/10 bg-[#1c1c1c] px-4 py-4 hover:bg-[#242424]">
                <Settings className="size-5 text-[#d0d0d0]" />
                <span className="text-[14px]">Settings</span>
              </Link>
            </div>

            <div className="mt-8">
              <div className="mb-2 flex items-center justify-between px-1 text-[12px] text-[#8a8a8a]">
                <span>Recent projects</span>
              </div>
              {recentFolders.length === 0 ? (
                <p className="px-1 text-[13px] leading-6 text-[#8a8a8a]">
                  No project is open yet. Choose Open project and pick the folder on your computer, or clone a git address.
                </p>
              ) : (
                <div className="flex flex-col">
                  {recentFolders.map((folder) => (
                    <button
                      key={folder.path}
                      type="button"
                      onClick={() => openPath(folder.path)}
                      className="flex items-center justify-between gap-4 rounded-md px-1 py-1.5 text-left hover:bg-white/[0.05]"
                    >
                      <span className="truncate text-[13px]">{folder.name}</span>
                      <span className="shrink-0 text-[12px] text-[#7d7d7d]">{parentLabel(folder.path)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {mode !== 'home' && (
          <div className="rounded-xl border border-white/10 bg-[#1c1c1c] p-4">
            <button type="button" onClick={() => { setMode('home'); setCloneError(''); }} className="mb-3 flex items-center gap-1 text-[13px] text-[#b5b5b5] hover:text-white">
              <ChevronLeft className="size-4" />
              Back
            </button>
            <p className="mb-1 truncate font-mono text-[12px] text-[#d0d0d0]" title={browse?.currentPath}>{browse?.currentPath || 'Loading folders…'}</p>
            {browseError && <p className="mb-2 text-[13px] text-[#f0a0a0]">{browseError}</p>}
            <div className="max-h-[280px] overflow-y-auto rounded-lg border border-white/10">
              {browse && browse.parentPath !== browse.currentPath && (
                <button type="button" onClick={() => void loadBrowse(browse.parentPath)} className="block w-full px-3 py-2 text-left text-[13px] text-[#cfcfcf] hover:bg-white/[0.06]">..</button>
              )}
              {browse?.directories.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => void loadBrowse(`${browse.currentPath}/${name}`)}
                  className="block w-full truncate px-3 py-2 text-left text-[13px] hover:bg-white/[0.06]"
                >
                  {name}
                </button>
              ))}
            </div>

            {mode === 'browse' && (
              <button
                type="button"
                disabled={!browse}
                onClick={() => browse && openPath(browse.currentPath)}
                className="mt-3 w-full rounded-lg bg-white py-2 text-[13px] font-medium text-black disabled:opacity-50"
              >
                Open this folder
              </button>
            )}

            {mode === 'clone' && (
              <div className="mt-3 space-y-2">
                {githubLogin ? (
                  <div>
                    <div className="mb-1 flex items-center justify-between text-[12px] text-[#8d8d8d]">
                      <span>GitHub · {githubLogin}</span>
                      <button
                        type="button"
                        className="hover:text-white"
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
                      placeholder="Search your repositories"
                      className="mb-1 w-full rounded-lg border border-white/10 bg-[#141414] px-3 py-2 text-[13px] outline-none placeholder:text-[#6a6a6a]"
                    />
                    <div className="max-h-36 overflow-y-auto rounded-lg border border-white/10">
                      {repos.filter((repo) => repo.fullName.toLowerCase().includes(repoQuery.trim().toLowerCase())).map((repo) => (
                        <button
                          key={repo.fullName}
                          type="button"
                          onClick={() => setCloneUrl(repo.cloneUrl)}
                          className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-[13px] hover:bg-white/[0.06]"
                        >
                          <span className="truncate">{repo.fullName}</span>
                          <span className="shrink-0 text-[11px] text-[#8a8a8a]">{repo.private ? 'Private' : 'Public'}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p className="text-[12px] leading-5 text-[#8d8d8d]">Connect GitHub to list your repositories, including private ones. Create a token with repository access, then paste it here. It stays on this computer.</p>
                    <input
                      type="password"
                      value={githubToken}
                      onChange={(event) => setGithubToken(event.target.value)}
                      placeholder="GitHub token"
                      className="w-full rounded-lg border border-white/10 bg-[#141414] px-3 py-2 text-[13px] outline-none placeholder:text-[#6a6a6a]"
                    />
                    {githubError && <p className="text-[13px] text-[#f0a0a0]">{githubError}</p>}
                    <button
                      type="button"
                      onClick={() => {
                        setGithubError('');
                        void fetch('/api/github', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ token: githubToken }),
                        }).then(async (res) => {
                          const data = await res.json();
                          if (!res.ok) {
                            setGithubError(data.error || 'Could not connect GitHub.');
                            return;
                          }
                          setGithubToken('');
                          await loadGithub();
                        });
                      }}
                      className="w-full rounded-lg border border-white/15 py-2 text-[13px] hover:bg-white/[0.06]"
                    >
                      Connect GitHub
                    </button>
                  </div>
                )}
                <input
                  value={cloneUrl}
                  onChange={(event) => setCloneUrl(event.target.value)}
                  placeholder="https://github.com/org/repo.git"
                  className="w-full rounded-lg border border-white/10 bg-[#141414] px-3 py-2 text-[13px] outline-none placeholder:text-[#6a6a6a]"
                />
                {cloneError && <p className="text-[13px] text-[#f0a0a0]">{cloneError}</p>}
                <button
                  type="button"
                  disabled={busy || !browse || !cloneUrl.trim()}
                  onClick={() => void cloneRepo()}
                  className="w-full rounded-lg bg-white py-2 text-[13px] font-medium text-black disabled:opacity-50"
                >
                  {busy ? 'Cloning…' : 'Clone into this folder'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
