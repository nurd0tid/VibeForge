const { app, BrowserWindow, Menu, Tray, clipboard, dialog, nativeImage, shell, ipcMain, nativeTheme, session } = require('electron');
const { spawn } = require('child_process');
const { createHash, randomBytes } = require('node:crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const { selectUpdateInstaller } = require('./update-assets.cjs');
const { makeInventory } = require('./docker-inventory.cjs');
const { observeResources } = require('./resource-monitor.cjs');
const { makeDesignWorkbench } = require('./design-workbench.cjs');
const { makeFlutterBuilder, makeDartFormatter, makePubAdd } = require('./flutter-builder.cjs');
const { makeFlutterDevices } = require('./flutter-devices.cjs');
const { makeApiWorkbench } = require('./api-workbench.cjs');
const { makeServerSecretKey } = require('./server-secret-key.cjs');
const { makeFlutterWebPreview, partition: flutterPreviewPartition } = require('./flutter-web-preview.cjs');
const { workspaceGuestUrl } = require('./workspace-browser-url.cjs');

let port = Number(process.env.VIBEFORGE_E2E_PORT || 3456);
if (!Number.isInteger(port) || port < 1024 || port > 65535) port = 3456;

function pageUrl(pathname) {
  return `http://127.0.0.1:${port}${pathname}`;
}

let mainWindow = null;
let tray = null;
let serverProcess = null;
let serverOwned = false;
let serverExit = null;
let quitting = false;
let pendingNotice = null;
let downloadingUpdate = false;
let snoozedVersion = null;
const serverChallenge = randomBytes(32).toString('hex');
const expectedServerProof = createHash('sha256').update(serverChallenge).digest('hex');
const docker = makeInventory();
const secretKey = makeServerSecretKey({ getSafeStorage: () => require('electron').safeStorage, getUserData: () => app.getPath('userData') });
const sampleResources = observeResources(() => app.getAppMetrics(), () => serverProcess);
// Track C (API Workbench): profile storage, OS-encrypted secret variables and a native save dialog for exports.
const apiWorkbench = makeApiWorkbench({
  getWorkspaceOrigin: () => pageUrl('/'),
  getUserData: () => app.getPath('userData'),
  safeStorage: require('electron').safeStorage,
  chooseSaveFile: async (defaultName) => {
    const result = await dialog.showSaveDialog(mainWindow, { title: 'Export from API Workbench', defaultPath: path.join(app.getPath('documents'), defaultName) });
    return result.canceled ? null : result.filePath ?? null;
  },
});
const designFilters = [{ name: 'VibeForge design', extensions: ['vfdesign.json', 'json'] }];
const design = makeDesignWorkbench(() => {
  const binary = process.platform === 'win32' ? 'vibeforge-visual-core.exe' : 'vibeforge-visual-core';
  return app.isPackaged
    ? path.join(process.resourcesPath, 'server', binary)
    : path.join(__dirname, '..', 'crates', 'visual-core', 'target', 'release', binary);
}, undefined, {
  getUserData: () => app.getPath('userData'),
  chooseOpenFile: async () => {
    const result = await dialog.showOpenDialog(mainWindow, { title: 'Open design', properties: ['openFile'], filters: designFilters });
    return result.canceled ? null : result.filePaths[0] ?? null;
  },
  chooseSaveFile: async (defaultName) => {
    const result = await dialog.showSaveDialog(mainWindow, { title: 'Save design as', defaultPath: path.join(app.getPath('documents'), defaultName), filters: designFilters });
    return result.canceled ? null : result.filePath ?? null;
  },
  // Read only when the user pastes in Design Studio. Tests keep their own, so they leave the user's clipboard alone.
  clipboard: process.env.VIBEFORGE_E2E_CLIPBOARD === 'memory' ? undefined : {
    readText: () => clipboard.readText(),
    writeText: (text) => clipboard.writeText(text),
    readImage: () => { const image = clipboard.readImage(); return image.isEmpty() ? null : { bytes: image.toPNG(), ...image.getSize() }; },
    writeImage: (bytes) => clipboard.writeImage(nativeImage.createFromBuffer(bytes)),
  },
});
const flutterDevices = makeFlutterDevices({
  getUserData: () => app.getPath('userData'),
  chooseDirectory: async () => {
    const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'], title: 'Choose Flutter SDK folder' });
    return result.canceled ? null : result.filePaths[0] ?? null;
  },
});
// Generated Dart is formatted with the Dart SDK bundled in the project's resolved Flutter SDK.
const flutterBuilder = makeFlutterBuilder({
  formatter: makeDartFormatter(async (projectPath) => {
    const sdk = await flutterDevices.resolveSdk(projectPath);
    const dart = sdk?.root && path.join(sdk.root, 'bin', 'cache', 'dart-sdk', 'bin', process.platform === 'win32' ? 'dart.exe' : 'dart');
    return dart && fs.existsSync(dart) ? dart : null;
  }),
  // Packages are added with the project's own Flutter SDK.
  pubAdd: makePubAdd((projectPath) => flutterDevices.resolveSdk(projectPath)),
});
const flutterWebPreview = makeFlutterWebPreview({ resolveSdk: (projectPath) => flutterDevices.resolveSdk(projectPath) });
// Track F (Setup / Environment Center): on-demand readiness probes and catalog-only remediation actions.
const environmentCenter = require('./environment-center.cjs').makeEnvironmentCenter({
  getUserData: () => app.getPath('userData'),
  openExternal: (href) => shell.openExternal(href),
});
// End Track F block.

function fromWorkspace(event) {
  const renderer = mainWindow?.webContents;
  return renderer && !renderer.isDestroyed() && event.sender === renderer && event.senderFrame === renderer.mainFrame
    && event.senderFrame?.url.startsWith(pageUrl('/'));
}

ipcMain.handle('vibeforge:native-theme', (event, theme) => {
  if (!fromWorkspace(event) || !['light', 'dark', 'system'].includes(theme)) return false;
  nativeTheme.themeSource = theme;
  return true;
});

ipcMain.handle('vibeforge:resource-sample', async (event) => {
  if (!fromWorkspace(event)) return { error: 'Open resource usage from the VibeForge workspace.' };
  try {
    return { data: await sampleResources() };
  } catch {
    return { error: 'Desktop process statistics could not be read.' };
  }
});

ipcMain.handle('vibeforge:design', (event, request) =>
  fromWorkspace(event) ? design.handle(request) : { error: 'Open Design Studio from the VibeForge workspace.' });

// Track A (.fig import): loaded on first use; decoding runs in a worker thread and progress goes to the requesting page.
let figImport = null;
ipcMain.handle('vibeforge:fig-import', (event, request) => {
  if (!fromWorkspace(event)) return { error: 'Import .fig files from Design Studio in the VibeForge workspace.' };
  if (!figImport) {
    try {
      figImport = require('./fig-import.cjs').makeFigImport({ importDocument: design.importDocument });
    } catch {
      return { error: '.fig import is not available in this build.' };
    }
  }
  const sender = event.sender;
  return figImport.handle(request, (progress) => {
    if (!sender.isDestroyed()) sender.send('vibeforge:fig-import-progress', { jobId: request?.jobId, ...progress });
  });
});

ipcMain.handle('vibeforge:flutter-builder', (event, request) =>
  fromWorkspace(event) ? flutterBuilder.handle(request) : { error: 'Open the Flutter Builder from the VibeForge workspace.' });

ipcMain.handle('vibeforge:flutter-devices', (event, request) =>
  fromWorkspace(event) ? flutterDevices.handle(request) : { error: 'Open Flutter Devices from the VibeForge workspace.' });

ipcMain.handle('vibeforge:api-workbench', (event, request) =>
  fromWorkspace(event) ? apiWorkbench.handle(request, event.sender) : { error: 'Open API Workbench from the VibeForge workspace.' });

ipcMain.handle('vibeforge:flutter-web-preview', (event, request) =>
  fromWorkspace(event) ? flutterWebPreview.handle(request) : { error: 'Open Flutter Web Preview from VibeForge.' });

// Track F (Setup / Environment Center)
ipcMain.handle('vibeforge:environment', (event, request) =>
  fromWorkspace(event) ? environmentCenter.handle(request) : { error: 'Open Setup from the VibeForge workspace.' });

// Canvas screenshots: capture a rectangle of the workspace window, then save it as PNG through a dialog or copy it.
// Settings > Saved secrets: replaces a key that can no longer be unlocked, after the user confirmed what is lost.
ipcMain.handle('vibeforge:reset-secret-key', (event, request) => {
  if (!fromWorkspace(event)) return { error: 'Not allowed.' };
  if (!serverOwned) return { error: 'This window uses a server it did not start. Quit VibeForge and open it again, then reset the key.' };
  return secretKey.reset(request?.step);
});
ipcMain.handle('vibeforge:capture-region', async (event, request) => {
  if (!fromWorkspace(event)) return { error: 'Capture from the VibeForge workspace.' };
  const { rect, mode, name } = request ?? {};
  const [width, height] = mainWindow.getContentSize();
  const valid = rect && ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(rect[key]));
  if (!valid || rect.width < 1 || rect.height < 1) return { error: 'The capture area is invalid.' };
  const area = { x: Math.max(0, Math.floor(rect.x)), y: Math.max(0, Math.floor(rect.y)) };
  area.width = Math.min(width - area.x, Math.ceil(rect.width));
  area.height = Math.min(height - area.y, Math.ceil(rect.height));
  if (area.width < 1 || area.height < 1) return { error: 'The capture area is outside the window.' };
  const image = await mainWindow.webContents.capturePage(area);
  // Agent screenshots: the user pressed the screenshot button in an agent composer; the PNG goes back to that page only.
  if (mode === 'data') return { dataUrl: image.toDataURL(), width: image.getSize().width, height: image.getSize().height };
  if (mode === 'copy') {
    clipboard.writeImage(image);
    return { copied: true, width: image.getSize().width, height: image.getSize().height };
  }
  const safeName = String(name || 'canvas').replace(/[^A-Za-z0-9 _-]+/g, '').slice(0, 80) || 'canvas';
  const result = await dialog.showSaveDialog(mainWindow, { title: 'Save canvas screenshot', defaultPath: path.join(app.getPath('pictures'), `${safeName}.png`), filters: [{ name: 'PNG image', extensions: ['png'] }] });
  if (result.canceled || !result.filePath) return { canceled: true };
  await fs.promises.writeFile(result.filePath, image.toPNG());
  return { path: result.filePath };
});

ipcMain.handle('vibeforge:docker-inventory', async (event, request) => {
  if (!fromWorkspace(event)) return { error: 'Open Docker from the VibeForge workspace.' };
  try {
    if (request?.action === 'contexts') return { data: await docker.contexts() };
    if (request?.action === 'containers') return { data: await docker.containers(request.context) };
    if (request?.action === 'inspect') return { data: await docker.inspect(request.context, request.id) };
    return { error: 'Unknown Docker inventory action.' };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Docker inventory failed.' };
  }
});

// Track D (Docker Workbench): context-scoped operations and bounded output streams for the workspace window only.
// Registry sign-ins are kept in VibeForge's own safeStorage-encrypted store unless the user opts into Docker's store.
const dockerWorkbench = require('./docker-workbench.cjs').makeDockerWorkbench({ safeStorage: require('electron').safeStorage, getUserData: () => app.getPath('userData') });
const dockerStreamOwners = new WeakSet();
ipcMain.handle('vibeforge:docker-workbench', async (event, request) => {
  if (!fromWorkspace(event)) return { error: 'Open Docker from the VibeForge workspace.' };
  try {
    return { data: await dockerWorkbench.handle(request) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Docker command failed.', state: error?.state };
  }
});
ipcMain.handle('vibeforge:docker-stream', async (event, request) => {
  if (!fromWorkspace(event)) return { error: 'Open Docker from the VibeForge workspace.' };
  try {
    if (request?.action === 'stop') return { data: dockerWorkbench.stopStream(Number(request.id)) };
    const sender = event.sender;
    const started = await dockerWorkbench.startStream(request, (message) => {
      if (!sender.isDestroyed()) sender.send('vibeforge:docker-stream-event', message);
      else dockerWorkbench.stopStream(message.id);
    });
    if (!dockerStreamOwners.has(sender)) {
      dockerStreamOwners.add(sender);
      // A reload or a closed window ends every stream it owned.
      sender.once('destroyed', () => dockerWorkbench.stopAll());
      sender.on('did-navigate', () => dockerWorkbench.stopAll());
    }
    return { data: started };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Docker stream failed.' };
  }
});
app.on('before-quit', () => dockerWorkbench.stopAll());
// End Track D block.

ipcMain.handle('vibeforge:open-folder', async (event) => {
  if (!fromWorkspace(event)) return null;
  const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
  if (result.canceled || !result.filePaths[0]) return null;
  return result.filePaths[0];
});

ipcMain.on('vibeforge:update-later', (event) => {
  if (!fromWorkspace(event)) return;
  snoozedVersion = pendingNotice?.version || snoozedVersion;
});

ipcMain.handle('vibeforge:install-update', async (event) => {
  if (!fromWorkspace(event)) return;
  if (!pendingNotice || downloadingUpdate) return;
  downloadingUpdate = true;
  const dest = path.join(app.getPath('temp'), pendingNotice.name);
  try {
    sendUpdateProgress(0, 0);
    await downloadFile(pendingNotice.url, dest, sendUpdateProgress);
    const openError = await shell.openPath(dest);
    if (openError) throw new Error(openError);
    app.quit();
  } finally {
    downloadingUpdate = false;
  }
});

function appVersion() {
  return app.getVersion();
}

function envFilePath() {
  return path.join(app.getPath('userData'), 'env.local');
}

function readEnvFile(file) {
  const values = {};
  if (!fs.existsSync(file)) return values;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) values[match[1]] = match[2];
  }
  return values;
}

function serverIsUp() {
  return new Promise((resolve) => {
    const req = http.get({ hostname: '127.0.0.1', port, path: app.isPackaged ? '/api/system/desktop-ready' : '/', timeout: 8000 }, (res) => {
      res.resume();
      resolve(app.isPackaged
        ? res.statusCode === 204 && res.headers['x-vibeforge-server-proof'] === expectedServerProof
        : Boolean(res.statusCode && res.statusCode < 500));
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function waitForServer(timeoutMs) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      if (serverExit) {
        reject(new Error('The workspace server stopped before it was ready.'));
        return;
      }
      if (await serverIsUp()) {
        resolve();
        return;
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error('VibeForge did not start.'));
        return;
      }
      setTimeout(tick, app.isPackaged ? 75 : 400);
    };
    tick();
  });
}

function findPnpm() {
  const home = process.env.HOME || '';
  const candidates = ['/opt/homebrew/bin/pnpm', '/usr/local/bin/pnpm', path.join(home, 'Library/pnpm/pnpm')];
  return candidates.find((file) => fs.existsSync(file)) || 'pnpm';
}

/** Resolves when nothing listens on the workspace port; otherwise rejects at once with a reason the user can act on. */
function assertPortFree() {
  return new Promise((resolve, reject) => {
    const probe = require('node:net').createServer();
    probe.once('error', (error) => {
      const failure = new Error(`The workspace port ${port} is not available (${error.code}).`);
      if (error.code === 'EADDRINUSE') failure.detail = `Another program is using port ${port}, which VibeForge needs. It is usually a copy of VibeForge that did not close. Quit it (or restart your computer), then open VibeForge again.`;
      reject(failure);
    });
    probe.listen({ host: '127.0.0.1', port, exclusive: true }, () => probe.close(() => resolve()));
  });
}

async function ensureServer() {
  if (app.isPackaged) {
    // Fixed on purpose: the workspace's saved layout and settings belong to this origin.
    port = 38456;
    await assertPortFree();
  } else if (await serverIsUp()) return;

  serverOwned = true;
  const saved = readEnvFile(envFilePath());
  const devSecretKey = app.isPackaged ? null : secretKey.read();
  const env = {
    ...process.env,
    ...saved,
    PORT: String(port),
    HOSTNAME: '127.0.0.1',
    BROWSER: 'none',
    VIBEFORGE_ENV_FILE: envFilePath(),
    // The packaged server starts before Electron is ready, when the OS key store cannot be used yet, so it asks for the
    // key over its private channel instead (see src/instrumentation.ts).
    VIBEFORGE_SECRET_KEY: devSecretKey || '',
    VIBEFORGE_SECRET_KEY_LOCKED: !app.isPackaged && secretKey.locked(devSecretKey) ? '1' : '',
    VIBEFORGE_SECRET_KEY_CHANNEL: app.isPackaged ? '1' : '',
    ...(app.isPackaged && {
      VIBEFORGE_PROVIDER_CONFIG_FILE: path.join(app.getPath('userData'), 'providers.local.json'),
      VIBEFORGE_CONNECTIONS_FILE: path.join(app.getPath('userData'), 'connections.local.json'),
      VIBEFORGE_MCP_CONFIG_FILE: path.join(app.getPath('userData'), 'mcp.json'),
      // Local project-management database (projects, tasks, plans, schedules, logs, agent runs) and its backups.
      VIBEFORGE_DATA_DIR: path.join(app.getPath('userData'), 'data'),
      VIBEFORGE_DESKTOP_CHALLENGE: serverChallenge,
    }),
  };

  if (app.isPackaged) {
    const serverDir = path.join(process.resourcesPath, 'server');
    const serverJs = path.join(serverDir, 'server.js');
    migrateMcpConfig(serverDir, env.VIBEFORGE_MCP_CONFIG_FILE);
    const log = fs.openSync(path.join(app.getPath('userData'), 'server.log'), 'w');
    env.ELECTRON_RUN_AS_NODE = '1';
    env.ELECTRON_NO_ASAR = '1';
    env.NODE_PATH = path.join(serverDir, 'node_modules');
    try {
      const sampler = path.join(serverDir, 'desktop', 'server-resource-sampler.cjs');
      serverProcess = spawn(process.execPath, ['--require', sampler, serverJs], {
        cwd: serverDir,
        env,
        stdio: ['ignore', log, log, 'ipc'],
        windowsHide: true,
      });
      const child = serverProcess;
      child.on('message', (message) => {
        if (message?.type !== 'secret-key:request') return;
        void app.whenReady().then(() => {
          const key = secretKey.read();
          if (child.connected) child.send({ type: 'secret-key', key, locked: secretKey.locked(key) }, () => {});
        });
      });
    } finally {
      fs.closeSync(log);
    }
  } else {
    const pnpm = findPnpm();
    env.PATH = `${path.dirname(pnpm)}:${process.env.PATH || ''}`;
    serverProcess = spawn(pnpm, ['dev'], {
      cwd: path.join(__dirname, '..'),
      env,
      stdio: 'ignore',
    });
  }

  serverExit = null;
  serverProcess.on('error', (error) => { serverExit = { error }; });
  serverProcess.on('exit', (code, signal) => {
    serverExit = { code, signal };
  });
  await waitForServer(45000);
}

function migrateMcpConfig(serverDir, destination) {
  if (fs.existsSync(destination)) return;
  const legacyPath = path.join(serverDir, '.vibeforge', 'mcp.json');
  if (!fs.existsSync(legacyPath)) return;
  try {
    fs.writeFileSync(destination, fs.readFileSync(legacyPath), { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}

function stopOwnedServer() {
  if (!serverOwned || !serverProcess || serverProcess.killed) return;
  const pid = serverProcess.pid;
  const child = serverProcess;
  serverProcess = null;
  if (process.platform === 'win32' && pid) {
    spawn('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' });
    return;
  }
  child.kill('SIGTERM');
}

function shellPage(body) {
  return `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html>
    <html><head><meta charset="utf-8"><style>
      html,body{margin:0;height:100%;background:#141414;color:#f3f3f3;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
      body{display:flex;align-items:center;justify-content:center}
      .card{text-align:center;width:min(440px,86vw)}
      .mark{font-size:28px;font-weight:600;letter-spacing:-0.03em}
      .ring{width:36px;height:36px;margin:22px auto 0;border-radius:50%;border:3px solid rgba(255,255,255,.14);border-top-color:#7c6cff;animation:spin .8s linear infinite}
      @keyframes spin{to{transform:rotate(360deg)}}
      #status{margin-top:16px;color:#f3f3f3;font-size:16px;font-weight:600}
      .detail{margin-top:10px;color:#bdbdbd;font-size:14px;line-height:1.5}
      button{margin-top:22px;border:0;border-radius:8px;background:#fff;color:#141414;font:600 13px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;padding:10px 16px;cursor:pointer}
    </style></head><body>${body}</body></html>`)}`;
}

function loadingHtml() {
  return shellPage(`<div class="card"><div class="mark">VibeForge</div><div class="ring"></div><div id="status">Starting VibeForge…</div></div>`);
}

function setLoadingStatus(text) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const script = `var el=document.getElementById("status"); if(el) el.textContent=${JSON.stringify(text)};`;
  mainWindow.webContents.executeJavaScript(script).catch(() => {});
}

function showStartupError(error) {
  const detail = error?.detail ?? 'VibeForge already includes everything it needs. You do not install Node.js or anything else. Close this window, then open VibeForge again. If it still cannot open, run the installer once more and leave VibeForge closed while it installs.';
  const body = `<div class="card"><div class="mark">VibeForge</div><div id="status">Could not open the workspace</div><div class="detail">${detail}</div><button type="button" onclick="window.close()">Close VibeForge</button></div>`;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.loadURL(shellPage(body));
  mainWindow.show();
}

function createTray() {
  const iconPath = app.isPackaged
    ? path.join(process.resourcesPath, 'server', 'public', 'icon.png')
    : path.join(__dirname, '..', 'public', 'icon.png');
  if (!fs.existsSync(iconPath)) return;
  const size = process.platform === 'darwin' ? 22 : 16;
  let image = nativeImage.createFromPath(iconPath).resize({ width: 64, height: 64 });
  try {
    const { width, height } = image.getSize();
    const bitmap = image.toBitmap();
    for (let i = 0; i < bitmap.length; i += 4) {
      if (bitmap[i] < 20 && bitmap[i + 1] < 20 && bitmap[i + 2] < 20) bitmap[i + 3] = 0;
    }
    image = nativeImage.createFromBitmap(bitmap, { width, height }).resize({ width: size, height: size });
  } catch {
    image = image.resize({ width: size, height: size });
  }
  tray = new Tray(image);
  tray.setToolTip('VibeForge');
  tray.setContextMenu(Menu.buildFromTemplate([
    {
      label: 'Show VibeForge',
      click: () => {
        if (!mainWindow) return;
        mainWindow.show();
        mainWindow.focus();
      },
    },
    { type: 'separator' },
    { label: 'Quit VibeForge', click: () => app.quit() },
  ]));
}

/** Asks the local server to stop what it started for debugging; gives up after a bounded time so closing never hangs. */
function stopDebuggedApps() {
  return new Promise((resolve) => {
    const done = () => resolve();
    try {
      const req = http.request({ hostname: '127.0.0.1', port, path: '/api/workspace/debug/stop-all', method: 'POST', timeout: 13000,
        headers: { host: `127.0.0.1:${port}`, 'x-vibeforge-client': 'workbench', 'content-length': 0 } }, (res) => { res.resume(); res.on('end', done); res.on('error', done); });
      req.on('timeout', () => { req.destroy(); done(); });
      req.on('error', done);
      req.end();
    } catch { done(); }
  });
}

function shutdown() {
  quitting = true;
  apiWorkbench.dispose();
  void flutterWebPreview.dispose();
  if (tray) {
    tray.destroy();
    tray = null;
  }
  stopOwnedServer();
}

function externalUrl(url) {
  try { return ['http:', 'https:', 'mailto:'].includes(new URL(url).protocol); } catch { return false; }
}

/** Workspace browser pages: http(s) only, and never this app's own local server. */
let workspaceGuestSessionReady = false;
function hardenWorkspaceGuestSession() {
  if (workspaceGuestSessionReady) return;
  workspaceGuestSessionReady = true;
  const guestSession = session.fromPartition('persist:vibeforge-preview');
  guestSession.setPermissionCheckHandler(() => false);
  guestSession.setPermissionRequestHandler((_contents, _permission, decide) => decide(false));
}

function createWindow() {
  hardenWorkspaceGuestSession();
  const icon = app.isPackaged
    ? path.join(process.resourcesPath, 'server', 'public', 'icon.png')
    : path.join(__dirname, '..', 'public', 'icon.png');

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: 'VibeForge',
    show: false,
    icon,
    backgroundColor: '#141414',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 16 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
    },
  });

  mainWindow.webContents.on('did-finish-load', () => {
    if (pendingNotice) mainWindow.webContents.send('vibeforge:update', { version: pendingNotice.version });
  });

  let previewSession;
  mainWindow.webContents.on('will-attach-webview', (event, preferences, params) => {
    const flutterGuest = params.partition === flutterPreviewPartition && flutterWebPreview.ownsUrl(params.src);
    const appUrl = mainWindow.webContents.getURL();
    // A blank guest is attached first so the renderer can install load/error listeners before navigation starts.
    const workspaceGuest = params.partition === 'persist:vibeforge-preview' && workspaceGuestUrl(params.src || 'about:blank', appUrl);
    if (!flutterGuest && !workspaceGuest) {
      event.preventDefault();
      return;
    }
    if (flutterGuest && !previewSession) {
      previewSession = session.fromPartition(flutterPreviewPartition);
      previewSession.setPermissionCheckHandler(() => false);
      previewSession.setPermissionRequestHandler((_contents, _permission, decide) => decide(false));
    }
    delete preferences.preload;
    preferences.nodeIntegration = false;
    preferences.nodeIntegrationInSubFrames = false;
    preferences.contextIsolation = true;
    preferences.sandbox = true;
    preferences.webSecurity = true;
  });

  mainWindow.webContents.on('did-attach-webview', (_event, guest) => {
    if (guest.session === session.fromPartition('persist:vibeforge-preview')) {
      // The Workspace browser may open ordinary web pages and user-selected local files. Keep the app's own local
      // origin blocked (it exposes workbench APIs); the guest has no Node, preload, popups, or device permissions.
      const appUrl = mainWindow.webContents.getURL();
      const requireWebUrl = (event, url) => { if (!workspaceGuestUrl(event.url ?? url, appUrl)) event.preventDefault(); };
      guest.setWindowOpenHandler(() => ({ action: 'deny' }));
      guest.on('will-navigate', requireWebUrl);
      guest.on('will-redirect', requireWebUrl);
      guest.on('will-frame-navigate', requireWebUrl);
      return;
    }
    if (!previewSession || guest.session !== previewSession) return;
    const requireOwnedUrl = (event, url) => {
      if (!flutterWebPreview.ownsUrl(event.url ?? url)) event.preventDefault();
    };
    guest.setWindowOpenHandler(() => ({ action: 'deny' }));
    guest.on('will-navigate', requireOwnedUrl);
    guest.on('will-redirect', requireOwnedUrl);
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // P0-SEC-0001: links (including prototype links from imported designs) open in the system browser only for
    // web and mail addresses; file:, custom app schemes and the like are refused.
    if (externalUrl(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('data:')) return;
    try {
      const next = new URL(url);
      // P0-SEC-0001: only VibeForge's own server loads in the window that carries the preload bridge.
      const local = next.origin === new URL(pageUrl('/')).origin;
      if (!local) {
        event.preventDefault();
        if (externalUrl(url)) shell.openExternal(url);
      }
    } catch {
      event.preventDefault();
    }
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.loadURL(loadingHtml());
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'VibeForge', Accept: 'application/vnd.github+json' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        fetchJson(res.headers.location).then(resolve, reject);
        res.resume();
        return;
      }
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (error) { reject(error); }
      });
    }).on('error', reject);
  });
}

function sendUpdateProgress(received, total) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('vibeforge:update-progress', { received, total });
}

function downloadFile(url, dest, onProgress, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) {
      reject(new Error('The download was redirected too many times.'));
      return;
    }
    const request = https.get(url, { headers: { 'User-Agent': 'VibeForge', Accept: 'application/octet-stream' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        downloadFile(next, dest, onProgress, redirects + 1).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`The download stopped (${res.statusCode}).`));
        return;
      }
      const total = Number(res.headers['content-length']) || 0;
      let received = 0;
      let settled = false;
      const file = fs.createWriteStream(dest);
      const fail = (error) => {
        if (settled) return;
        settled = true;
        file.destroy();
        fs.unlink(dest, () => reject(error));
      };
      res.on('data', (chunk) => {
        received += chunk.length;
        onProgress(received, total);
      });
      res.on('error', fail);
      file.on('error', fail);
      res.pipe(file);
      file.on('finish', () => {
        if (settled) return;
        settled = true;
        file.close(() => resolve(dest));
      });
    });
    request.setTimeout(60000, () => request.destroy(new Error('The download stopped responding.')));
    request.on('error', reject);
  });
}

function isNewer(latest, current) {
  const next = latest.split('.').map((part) => Number(part) || 0);
  const now = current.split('.').map((part) => Number(part) || 0);
  for (let i = 0; i < 3; i += 1) {
    if (next[i] !== now[i]) return next[i] > now[i];
  }
  return false;
}

async function checkForUpdates(interactive) {
  try {
    const data = await fetchJson('https://api.github.com/repos/nurd0tid/VibeForge/releases/latest');
    const latest = String(data.tag_name || '').replace(/^v/, '');
    if (downloadingUpdate) return;
    if (!latest || !isNewer(latest, app.getVersion())) {
      if (interactive) {
        dialog.showMessageBox({ message: 'VibeForge is up to date', detail: `Version ${app.getVersion()}` });
      }
      return;
    }
    const asset = selectUpdateInstaller(Array.isArray(data.assets) ? data.assets : [], latest, process.platform, process.arch);
    if (!asset?.browser_download_url) {
      if (interactive) shell.openExternal('https://github.com/nurd0tid/VibeForge/releases');
      return;
    }
    if (!interactive && snoozedVersion === latest) return;
    pendingNotice = { version: latest, url: asset.browser_download_url, name: asset.name };
    mainWindow?.webContents.send('vibeforge:update', { version: latest });
  } catch {
    if (interactive) shell.openExternal('https://github.com/nurd0tid/VibeForge/releases');
  }
}

let recentFolders = [];

function sendCommand(command) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('vibeforge:command', command);
}

ipcMain.on('vibeforge:recent-folders', (event, folders) => {
  if (!fromWorkspace(event)) return;
  recentFolders = Array.isArray(folders)
    ? folders.filter((item) => item && typeof item.path === 'string' && path.isAbsolute(item.path) && item.path.length < 4096 && (item.name === undefined || (typeof item.name === 'string' && item.name.length < 256))).slice(0, 12)
    : [];
  installMenu();
});

function installMenu() {
  const recentMenu = recentFolders.length
    ? recentFolders.map((folder) => ({
      label: folder.name || folder.path,
      click: () => sendCommand({ action: 'open-path', path: folder.path, name: folder.name }),
    }))
    : [{ label: 'No recent folders', enabled: false }];
  const template = [
    {
      label: 'VibeForge',
      submenu: [
        {
          label: 'About VibeForge',
          click: () => {
            dialog.showMessageBox({
              message: 'VibeForge',
              detail: `Version ${appVersion()}`,
            });
          },
        },
        {
          label: 'Check for Updates...',
          click: () => { void checkForUpdates(true); },
        },
        { type: 'separator' },
        {
          label: 'Settings...',
          accelerator: 'CmdOrCtrl+,',
          click: () => sendCommand({ action: 'settings' }),
        },
        { type: 'separator' },
        ...(process.platform === 'darwin'
          ? [
            { role: 'services' },
            { type: 'separator' },
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
          ]
          : []),
        { role: 'quit' },
      ],
    },
    {
      label: 'File',
      submenu: [
        { label: 'New Agent', accelerator: 'CmdOrCtrl+N', click: () => sendCommand({ action: 'new-agent' }) },
        { type: 'separator' },
        { label: 'Open Folder...', accelerator: 'CmdOrCtrl+O', click: () => { void chooseFolder(); } },
        { label: 'Open Recent', submenu: recentMenu },
        { label: 'Close Project', click: () => sendCommand({ action: 'close-project' }) },
        { type: 'separator' },
        { label: 'Save', accelerator: 'CmdOrCtrl+S', click: () => sendCommand({ action: 'save' }) },
        { label: 'Close Editor', click: () => sendCommand({ action: 'close-editor' }) },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'Selection',
      submenu: [
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Show Files', accelerator: 'CmdOrCtrl+Shift+E', click: () => sendCommand({ action: 'show-files' }) },
        { label: 'Show Editor', click: () => sendCommand({ action: 'show-editor' }) },
        { label: 'Show Browser', click: () => sendCommand({ action: 'show-browser' }) },
        { label: 'Show Terminal', click: () => sendCommand({ action: 'show-terminal' }) },
        { label: 'Command Palette…', accelerator: 'CmdOrCtrl+Shift+P', click: () => sendCommand({ action: 'command-palette' }) },
        { label: 'Toggle Light/Dark Theme', click: () => sendCommand({ action: 'toggle-theme' }) },
        { type: 'separator' },
        { label: 'Reload Workspace', accelerator: 'CmdOrCtrl+R', click: () => mainWindow?.webContents.reload() },
      ],
    },
    {
      label: 'Go',
      submenu: [
        { label: 'Go to File...', accelerator: 'CmdOrCtrl+P', click: () => sendCommand({ action: 'go-to-file' }) },
      ],
    },
    {
      label: 'Run',
      submenu: [
        { label: 'Open Terminal', click: () => sendCommand({ action: 'show-terminal' }) },
      ],
    },
    {
      label: 'Terminal',
      submenu: [
        { label: 'New Terminal', accelerator: 'CmdOrCtrl+J', click: () => sendCommand({ action: 'show-terminal' }) },
      ],
    },
    { role: 'windowMenu' },
    {
      label: 'Help',
      submenu: [
        { label: 'Workspace Guide', click: () => sendCommand({ action: 'docs' }) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function chooseFolder() {
  const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
  if (result.canceled || !result.filePaths[0]) return;
  const folder = result.filePaths[0];
  sendCommand({ action: 'open-path', path: folder, name: path.basename(folder) });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  // The packaged server takes most of the startup time, so it starts while Electron is still initialising instead of
  // after the window opens. A failure surfaces when the ready handler awaits it.
  const earlyServer = app.isPackaged ? ensureServer() : null;
  earlyServer?.catch(() => {});

  app.whenReady().then(async () => {
    installMenu();
    createTray();
    createWindow();
    try {
      setLoadingStatus('Starting VibeForge…');
      await (earlyServer ?? ensureServer());
      if (!mainWindow || mainWindow.isDestroyed()) return;
      setLoadingStatus('Opening the workspace…');
      await mainWindow.loadURL(pageUrl('/workspace'));
      if (app.isPackaged) {
        setTimeout(() => { if (!quitting) void checkForUpdates(false); }, 1000).unref();
        setInterval(() => { if (!quitting) void checkForUpdates(false); }, 5 * 60 * 1000).unref();
      }
    } catch (error) {
      if (quitting) return;
      showStartupError(error);
      stopOwnedServer();
    }
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  // Apps that Run and Debug started are stopped before the server that holds their sessions goes (attached ones stay running).
  let debugStopped = false;
  app.on('before-quit', (event) => {
    if (debugStopped || !serverProcess) { shutdown(); return; }
    debugStopped = true;
    quitting = true;
    event.preventDefault();
    stopDebuggedApps().finally(() => { shutdown(); app.quit(); });
  });
}
