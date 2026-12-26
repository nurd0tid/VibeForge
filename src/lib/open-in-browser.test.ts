import assert from 'node:assert/strict';
import test from 'node:test';
import { OPEN_BROWSER_KEY, openInWorkspaceBrowser, takeBrowserHandOff, workspaceBrowserTarget } from './open-in-browser.ts';

test('workspace browser hand-off: local http(s) opens, other hosts need confirmation, unsafe schemes never', () => {
  assert.deepEqual(workspaceBrowserTarget({ url: 'http://localhost:8080/app' }), { url: 'http://localhost:8080/app', local: true, confirmed: false });
  assert.equal(workspaceBrowserTarget({ url: 'http://127.0.0.1:3000' })?.local, true);
  assert.equal(workspaceBrowserTarget({ url: 'http://[::1]:5173/' })?.local, true);
  assert.equal(workspaceBrowserTarget({ url: 'https://api.localhost/' })?.local, true);
  assert.equal(workspaceBrowserTarget('http://localhost:9000')?.url, 'http://localhost:9000/', 'a bare URL string is accepted');
  const remote = workspaceBrowserTarget({ url: 'https://example.com/', confirmed: true });
  assert.deepEqual(remote, { url: 'https://example.com/', local: false, confirmed: true });
  assert.equal(workspaceBrowserTarget({ url: 'https://localhost.example.com/' })?.local, false, 'a look-alike host is not local');
  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,x', 'vibeforge://x', 'not a url', 'http://user:pw@localhost/']) {
    assert.equal(workspaceBrowserTarget({ url }), null, url);
  }
  assert.equal(workspaceBrowserTarget({ url: 'file:///C:/Sites/Foodie/index.html' }, ['C:\\Sites\\Foodie'])?.local, true);
  assert.equal(workspaceBrowserTarget({ url: 'file:///C:/Sites/Foodie/..%2FOther/index.html' }, ['C:\\Sites\\Foodie']), null, 'encoded path traversal cannot escape an attached project');
  assert.equal(workspaceBrowserTarget({ url: 'file:///C:/Sites/Other/index.html' }, ['C:\\Sites\\Foodie']), null, 'file previews must stay inside an attached project');
  assert.equal(workspaceBrowserTarget(null), null);
});

test('the hand-off is read once and cleared', () => {
  const store = new Map<string, string>([[OPEN_BROWSER_KEY, JSON.stringify({ url: 'http://localhost:4000' })]]);
  const storage = { getItem: (key: string) => store.get(key) ?? null, removeItem: (key: string) => { store.delete(key); } };
  assert.equal(takeBrowserHandOff(storage)?.url, 'http://localhost:4000/');
  assert.equal(store.size, 0);
  assert.equal(takeBrowserHandOff(storage), null);
  store.set(OPEN_BROWSER_KEY, JSON.stringify({ url: 'file:///x' }));
  assert.equal(takeBrowserHandOff(storage), null, 'a local file without an attached root is cleared and ignored');
  assert.equal(store.size, 0);
});

test('opening a browser from another workbench can use internal navigation and keep the agent page alive', () => {
  const globals = globalThis as typeof globalThis & { sessionStorage?: Storage; window?: Window };
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const values = new Map<string, string>();
  let assigned = '';
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { setItem: (key: string, value: string) => values.set(key, value) } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { pathname: '/design', assign: (path: string) => { assigned = path; } } } });
  try {
    const navigated: string[] = [];
    openInWorkspaceBrowser('file:///C:/Sites/Foodie/index.html', { navigate: (path) => navigated.push(path) });
    assert.deepEqual(navigated, ['/workspace']);
    assert.equal(assigned, '', 'the caller-supplied SPA navigation avoids unloading the current agent run');
    assert.deepEqual(JSON.parse(values.get(OPEN_BROWSER_KEY) ?? 'null'), { url: 'file:///C:/Sites/Foodie/index.html', confirmed: false });
  } finally {
    if (previousStorage) Object.defineProperty(globalThis, 'sessionStorage', previousStorage); else Reflect.deleteProperty(globals, 'sessionStorage');
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow); else Reflect.deleteProperty(globals, 'window');
  }
});
