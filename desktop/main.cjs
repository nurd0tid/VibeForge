const { app, BrowserWindow, Menu, Tray, dialog, nativeImage, shell, ipcMain } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');

let port = 3456;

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

ipcMain.handle('vibeforge:open-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
  if (result.canceled || !result.filePaths[0]) return null;
  return result.filePaths[0];
});

ipcMain.on('vibeforge:update-later', () => {
  snoozedVersion = pendingNotice?.version || snoozedVersion;
});

ipcMain.handle('vibeforge:install-update', async () => {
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
    const req = http.get({ hostname: '127.0.0.1', port, path: '/', timeout: 8000 }, (res) => {
      res.resume();
      resolve(Boolean(res.statusCode && res.statusCode < 500));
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
      setTimeout(tick, 400);
    };
    tick();
  });
}

function findPnpm() {
  const home = process.env.HOME || '';
  const candidates = ['/opt/homebrew/bin/pnpm', '/usr/local/bin/pnpm', path.join(home, 'Library/pnpm/pnpm')];
  return candidates.find((file) => fs.existsSync(file)) || 'pnpm';
}

async function ensureServer() {
  if (app.isPackaged) port = 38456;
  if (await serverIsUp()) return;

  serverOwned = true;
  const saved = readEnvFile(envFilePath());
  const env = {
    ...process.env,
    ...saved,
    PORT: String(port),
    HOSTNAME: '127.0.0.1',
    BROWSER: 'none',
    VIBEFORGE_ENV_FILE: envFilePath(),
    ...(app.isPackaged && {
      VIBEFORGE_PROVIDER_CONFIG_FILE: path.join(app.getPath('userData'), 'providers.local.json'),
      VIBEFORGE_CONNECTIONS_FILE: path.join(app.getPath('userData'), 'connections.local.json'),
    }),
  };

  if (app.isPackaged) {
    const serverDir = path.join(process.resourcesPath, 'server');
    const serverJs = path.join(serverDir, 'server.js');
    const log = fs.openSync(path.join(app.getPath('userData'), 'server.log'), 'w');
    env.ELECTRON_RUN_AS_NODE = '1';
    env.ELECTRON_NO_ASAR = '1';
    env.NODE_PATH = path.join(serverDir, 'node_modules');
    serverProcess = spawn(process.execPath, [serverJs], {
      cwd: serverDir,
      env,
      stdio: ['ignore', log, log],
      windowsHide: true,
    });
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
  serverProcess.on('exit', (code, signal) => {
    serverExit = { code, signal };
  });
  await waitForServer(45000);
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

function showStartupError() {
  const body = `<div class="card"><div class="mark">VibeForge</div><div id="status">Could not open the workspace</div><div class="detail">VibeForge already includes everything it needs. You do not install Node.js or anything else. Close this window, then open VibeForge again. If it still cannot open, run the installer once more and leave VibeForge closed while it installs.</div><button type="button" onclick="window.close()">Close VibeForge</button></div>`;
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

function shutdown() {
  quitting = true;
  if (tray) {
    tray.destroy();
    tray = null;
  }
  stopOwnedServer();
}

function createWindow() {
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
      webviewTag: true,
    },
  });

  mainWindow.webContents.on('did-finish-load', () => {
    if (pendingNotice) mainWindow.webContents.send('vibeforge:update', { version: pendingNotice.version });
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('data:')) return;
    try {
      const next = new URL(url);
      const local = next.hostname === '127.0.0.1' || next.hostname === 'localhost';
      if (!local) {
        event.preventDefault();
        shell.openExternal(url);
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
    const suffix = process.platform === 'win32' ? '.exe' : '.dmg';
    const asset = (data.assets || []).find((item) => String(item.name).endsWith(suffix));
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

ipcMain.on('vibeforge:recent-folders', (_event, folders) => {
  recentFolders = Array.isArray(folders)
    ? folders.filter((item) => item && typeof item.path === 'string').slice(0, 12)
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

  app.whenReady().then(async () => {
    installMenu();
    createTray();
    if (app.isPackaged) {
      void checkForUpdates(false);
      setInterval(() => { void checkForUpdates(false); }, 5 * 60 * 1000);
    }
    createWindow();
    try {
      setLoadingStatus('Starting VibeForge…');
      await ensureServer();
      if (!mainWindow || mainWindow.isDestroyed()) return;
      setLoadingStatus('Opening the workspace…');
      await mainWindow.loadURL(pageUrl('/workspace'));
    } catch {
      if (quitting) return;
      showStartupError();
      stopOwnedServer();
    }
  });

  app.on('window-all-closed', () => {
    shutdown();
    app.quit();
  });

  app.on('before-quit', () => {
    shutdown();
  });
}
