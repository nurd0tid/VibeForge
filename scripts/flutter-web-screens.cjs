// Capture routes of a built Flutter web app at a phone viewport, for visual comparison.
// Usage: node_modules/.bin/electron scripts/flutter-web-screens.cjs <build/web dir> <out dir> <route>=<name> [...]
// Serves the build from 127.0.0.1 (index.html for unknown paths, so routes load directly), opens each route in a
// sandboxed 375 x 812 window (VF_VIEWPORT=WIDTHxHEIGHT for another size) at device scale 2, waits until Flutter has painted and settled, and saves <name>.png.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const script = process.argv.findIndex((arg) => arg.endsWith('flutter-web-screens.cjs'));
const [root, out, ...routes] = process.argv.slice(script + 1);
if (!root || !out || !routes.length) {
  console.error('Usage: electron scripts/flutter-web-screens.cjs <build/web> <out> <route>=<name> ...');
  process.exit(2);
}
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.otf': 'font/otf', '.ttf': 'font/ttf', '.css': 'text/css', '.bin': 'application/octet-stream', '.frag': 'application/octet-stream' };
const base = path.resolve(root);
const server = http.createServer((request, response) => {
  const url = decodeURIComponent(new URL(request.url, 'http://x').pathname);
  let file = path.join(base, url);
  if (!file.startsWith(base) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(base, 'index.html');
  response.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(response);
});

app.commandLine.appendSwitch('force-device-scale-factor', '2');
// Each route gets a fresh window; closing one must not quit the app.
app.on('window-all-closed', () => {});
const viewport = (process.env.VF_VIEWPORT || '375x812').split('x').map(Number);
if (viewport.length !== 2 || viewport.some((value) => !(value >= 200 && value <= 3000))) throw new Error('VF_VIEWPORT must be WIDTHxHEIGHT between 200 and 3000.');
app.whenReady().then(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  fs.mkdirSync(out, { recursive: true });
  try {
    for (const entry of routes) {
      const [route, name] = entry.split('=');
      const window = new BrowserWindow({ width: viewport[0], height: viewport[1], useContentSize: true, show: false, webPreferences: { sandbox: true, backgroundThrottling: false } });
      // Flutter's router can replace the history entry while loading, which rejects loadURL; readiness is checked below.
      await window.loadURL(`${origin}${route}`).catch((error) => console.warn(`${route}: ${error.code}, checking whether it painted`));
      // Flutter has painted once its view exists; then wait for fonts and images to settle.
      const started = Date.now();
      while (Date.now() - started < 30000) {
        const ready = await window.webContents.executeJavaScript(`!!document.querySelector('flutter-view, flt-glass-pane')`);
        if (ready) break;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      if (!(await window.webContents.executeJavaScript(`!!document.querySelector('flutter-view, flt-glass-pane')`))) throw new Error(`${route} did not start Flutter.`);
      await new Promise((resolve) => setTimeout(resolve, 4000));
      const image = await window.webContents.capturePage();
      fs.writeFileSync(path.join(out, `${name}.png`), image.toPNG());
      console.log(`Captured ${route} as ${name}.png (${image.getSize().width} x ${image.getSize().height} px)`);
      window.destroy();
    }
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
