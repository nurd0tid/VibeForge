// P0-SEC-0001: every IPC entry point of the main process checks its sender, every channel the preload exposes has a
// handler, and embedded web content runs without Node, with context isolation, a sandbox and its own partition.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8');

/** The source of the call starting at `start` (the "(" after ipcMain.handle), up to its matching ")". */
function callBody(source, start) {
  let depth = 0;
  let quote = null;
  for (let index = start; index < source.length; index++) {
    const char = source[index];
    if (quote) {
      if (char === '\\') index++;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '\'' || char === '"' || char === '`') quote = char;
    else if (char === '(') depth++;
    else if (char === ')' && --depth === 0) return source.slice(start, index + 1);
  }
  throw new Error('unbalanced call');
}

function handlers() {
  const found = [];
  for (const file of fs.readdirSync(__dirname).filter((name) => name.endsWith('.cjs') && !name.endsWith('.test.cjs'))) {
    const source = read(file);
    const pattern = /ipcMain\.(handle|on|once|handleOnce)\(\s*'([^']+)'/g;
    let match;
    while ((match = pattern.exec(source))) found.push({ file, kind: match[1], channel: match[2], body: callBody(source, match.index + match[0].indexOf('(')) });
  }
  return found;
}

test('every ipcMain handler validates that the sender is the workspace main frame', () => {
  const all = handlers();
  assert.ok(all.length >= 17, `expected the known handlers, found ${all.length}`);
  for (const { file, channel, body } of all) {
    const parameter = /^\(\s*'[^']+'\s*,\s*(?:async\s*)?\(\s*([A-Za-z_$][\w$]*)/.exec(body)?.[1];
    assert.ok(parameter && !parameter.startsWith('_'), `${file} ${channel}: the handler must take the event`);
    assert.match(body, new RegExp(`fromWorkspace\\(${parameter}\\)`), `${file} ${channel}: the sender is not checked with fromWorkspace()`);
  }
});

test('fromWorkspace accepts only the main window main frame on the app origin', () => {
  const source = read('main.cjs');
  const body = /function fromWorkspace\(event\) \{([\s\S]*?)\n\}/.exec(source)?.[1] ?? '';
  for (const check of ['event.sender === renderer', 'event.senderFrame === renderer.mainFrame', "startsWith(pageUrl('/'))", 'isDestroyed()']) assert.ok(body.includes(check), `fromWorkspace lacks ${check}`);
});

test('every channel the preload exposes has a guarded handler, and the preload exposes nothing else of Node', () => {
  const preload = read('preload.cjs');
  const used = new Set([...preload.matchAll(/ipcRenderer\.(?:invoke|send|sendSync)\('([^']+)'/g)].map((match) => match[1]));
  const handled = new Set(handlers().map((entry) => entry.channel));
  for (const channel of used) assert.ok(handled.has(channel), `preload uses ${channel} without a main-process handler`);
  assert.doesNotMatch(preload, /sendSync|exposeInMainWorld\([^)]*ipcRenderer\b\s*[,)]/, 'the preload must not expose ipcRenderer itself or synchronous IPC');
  const requires = [...preload.matchAll(/require\('([^']+)'\)/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(requires)], ['electron'], 'the preload loads only the electron module');
});

test('windows and embedded previews run without Node, isolated, sandboxed and in their own partitions', () => {
  const source = read('main.cjs');
  const window = /new BrowserWindow\(\{[\s\S]*?webPreferences: \{([\s\S]*?)\}/.exec(source)?.[1] ?? '';
  assert.match(window, /contextIsolation: true/);
  assert.match(window, /nodeIntegration: false/);
  assert.match(window, /sandbox: true/);
  const attach = /'will-attach-webview', \(event, preferences, params\) => \{([\s\S]*?)\n {2}\}\);/.exec(source)?.[1] ?? '';
  for (const rule of ['delete preferences.preload', 'preferences.nodeIntegration = false', 'preferences.nodeIntegrationInSubFrames = false', 'preferences.contextIsolation = true', 'preferences.sandbox = true', 'preferences.webSecurity = true', 'event.preventDefault()']) {
    assert.ok(attach.includes(rule), `will-attach-webview lacks ${rule}`);
  }
  assert.match(attach, /params\.partition === flutterPreviewPartition && flutterWebPreview\.ownsUrl/);
  assert.match(attach, /params\.partition === 'persist:vibeforge-preview' && workspaceGuestUrl/);
  // Each guest session denies device permissions and new windows; navigation stays on allowed addresses.
  assert.match(source, /session\.fromPartition\('persist:vibeforge-preview'\);\n\s+guestSession\.setPermissionCheckHandler\(\(\) => false\)/);
  assert.match(source, /previewSession\.setPermissionRequestHandler\(\(_contents, _permission, decide\) => decide\(false\)\)/);
  assert.equal((source.match(/guest\.setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/g) ?? []).length, 2);
  assert.match(source, /next\.origin !== new URL\(pageUrl\('\/'\)\)\.origin/, 'the Workspace browser cannot load VibeForge\'s own server');
  assert.match(source, /const local = next\.origin === new URL\(pageUrl\('\/'\)\)\.origin/, 'only the app origin loads in the preload window');
  for (const line of source.split('\n').filter((entry) => entry.includes('shell.openExternal(url)'))) assert.match(line, /externalUrl\(url\)/, `unchecked openExternal: ${line.trim()}`);
});

test('the Workspace browser and Flutter preview components use their dedicated partitions', () => {
  const root = path.join(__dirname, '..', 'src');
  const browser = fs.readFileSync(path.join(root, 'app', '(app)', 'workspace', 'components', 'WorkspaceBrowser.tsx'), 'utf8');
  assert.match(browser, /partition: 'persist:vibeforge-preview'/);
  assert.doesNotMatch(browser, /allowpopups|nodeintegration|webpreferences|disablewebsecurity/i);
  const flutter = fs.readFileSync(path.join(root, 'features', 'flutter-preview', 'WebPreviewPanel.tsx'), 'utf8');
  assert.doesNotMatch(flutter, /allowpopups|nodeintegration|webpreferences|disablewebsecurity/i);
});
