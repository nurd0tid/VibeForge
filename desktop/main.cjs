const { app, BrowserWindow, Menu, dialog, shell, ipcMain } = require('electron');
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
let serverProcess = null;
let serverOwned = false;
let pendingNotice = null;

ipcMain.handle('vibeforge:open-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
  if (result.canceled || !result.filePaths[0]) return null;
  return result.filePaths[0];
});

ipcMain.handle('vibeforge:install-update', async () => {
  if (!pendingNotice) return;
  const dest = path.join(app.getPath('temp'), pendingNotice.name);
  await downloadFile(pendingNotice.url, dest);
  await shell.openPath(dest);
  app.quit();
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
    const req = http.get({ hostname: '127.0.0.1', port, path: '/workspace', timeout: 1500 }, (res) => {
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
  if (app.isPackaged) {
    port = 38456;
  } else if (await serverIsUp()) {
    return;
  }

  serverOwned = true;
  const saved = readEnvFile(envFilePath());
  const env = {
    ...process.env,
    ...saved,
    PORT: String(port),
    HOSTNAME: '127.0.0.1',
    BROWSER: 'none',
    VIBEFORGE_ENV_FILE: envFilePath(),
  };

  if (app.isPackaged) {
    const serverDir = path.join(process.resourcesPath, 'server');
    const serverJs = path.join(serverDir, 'server.js');
    const log = fs.openSync(path.join(app.getPath('userData'), 'server.log'), 'a');
    env.ELECTRON_RUN_AS_NODE = '1';
    env.ELECTRON_NO_ASAR = '1';
    env.NODE_PATH = path.join(serverDir, 'node_modules');
    serverProcess = spawn(process.execPath, [serverJs], {
      cwd: serverDir,
      env,
      stdio: ['ignore', log, log],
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

  await waitForServer(120000);
}

function stopOwnedServer() {
  if (serverOwned && serverProcess && !serverProcess.killed) {
    serverProcess.kill('SIGTERM');
  }
}

function loadingHtml() {
  return `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html>
    <html><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#141414;color:#f3f3f3;font-family:-apple-system,BlinkMacSystemFont,sans-serif">
      <div style="text-align:center"><div style="font-size:28px">VibeForge</div><div style="margin-top:8px;color:#8d8d8d;font-size:14px">Opening the workspace…</div></div>
    </body></html>`)}`;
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

function downloadFile(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    https.get(url, { headers: { 'User-Agent': 'VibeForge' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        file.close();
        fs.unlink(dest, () => {});
        downloadFile(res.headers.location, dest).then(resolve, reject);
        return;
      }
      res.pipe(file);
      file.on('finish', () => file.close(() => resolve(dest)));
    }).on('error', reject);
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
    pendingNotice = { version: latest, url: asset.browser_download_url, name: asset.name };
    mainWindow?.webContents.send('vibeforge:update', { version: latest });
  } catch {
    if (interactive) shell.openExternal('https://github.com/nurd0tid/VibeForge/releases');
  }
}

function installMenu() {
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
        { type: 'separator' },
        {
          label: 'Check for Updates',
          click: () => { void checkForUpdates(true); },
        },
        {
          label: 'Reload Workspace',
          accelerator: 'CmdOrCtrl+R',
          click: () => mainWindow?.webContents.reload(),
        },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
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
    if (app.isPackaged) void checkForUpdates(false);
    createWindow();
    try {
      await ensureServer();
      await mainWindow.loadURL(pageUrl('/workspace'));
    } catch (error) {
      dialog.showErrorBox('VibeForge could not start', error instanceof Error ? error.message : String(error));
      stopOwnedServer();
      app.quit();
    }
  });

  app.on('window-all-closed', () => {
    stopOwnedServer();
    app.quit();
  });

  app.on('before-quit', () => {
    stopOwnedServer();
  });
}
