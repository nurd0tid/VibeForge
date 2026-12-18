import { test } from 'node:test';
import assert from 'node:assert/strict';

test('the remote project survives a reload in the same window and rejects malformed entries', async () => {
  const data = new Map<string, string>();
  (globalThis as { sessionStorage?: unknown }).sessionStorage = {
    getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); },
  };
  const { remoteProjectSnapshot, setRemoteProject, subscribeRemoteProject } = await import('./workspace-remote-project.ts');
  let calls = 0;
  const stop = subscribeRemoteProject(() => { calls++; });
  assert.equal(remoteProjectSnapshot(), null);
  setRemoteProject({ profileId: 'p', profileName: 'Web', root: '/srv/app' });
  const first = remoteProjectSnapshot();
  assert.deepEqual(first, { profileId: 'p', profileName: 'Web', root: '/srv/app' });
  assert.equal(remoteProjectSnapshot(), first, 'stable snapshot for useSyncExternalStore');
  data.set('vibeforge.remote-project', JSON.stringify({ profileId: 'p', root: 'relative' }));
  assert.equal(remoteProjectSnapshot(), null);
  setRemoteProject(null);
  assert.equal(calls, 2);
  stop();
  delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
});
