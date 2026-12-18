// Encode a CDP screencast recording (frames/ + frames.json written by electron-cdp.mjs with VF_RECORD) to WebM.
// Usage: node_modules/.bin/electron scripts/recording-encoder.cjs <recording-dir> <out.webm> [maxPauseSeconds=3]
// Frames are replayed at their capture times onto a canvas and recorded with Chromium's MediaRecorder (VP9), so the
// video runs at real speed. Pauses where nothing changed on screen longer than maxPause are shortened to maxPause.
// This runs only the bundled Electron on local files; nothing is downloaded.
const { app, BrowserWindow } = require('electron');
const path = require('node:path');

const script = process.argv.findIndex((arg) => arg.endsWith('recording-encoder.cjs'));
const [dir, out, maxPause = '3'] = process.argv.slice(script + 1);
if (!dir || !out) {
  console.error('Usage: electron scripts/recording-encoder.cjs <recording-dir> <out.webm> [maxPauseSeconds]');
  process.exit(2);
}

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } });
  await window.loadURL('data:text/html,<canvas></canvas>');
  const script = `(${encode.toString()})(${JSON.stringify(path.resolve(dir))}, ${JSON.stringify(path.resolve(out))}, ${Number(maxPause)})`;
  try {
    console.log(await window.webContents.executeJavaScript(script));
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});

// Runs in the hidden renderer.
async function encode(dir, out, maxPause) {
  const fs = require('node:fs');
  const path = require('node:path');
  const frames = JSON.parse(fs.readFileSync(path.join(dir, 'frames.json'), 'utf8'));
  if (!frames.length) throw new Error('The recording has no frames.');
  const load = async (frame) => createImageBitmap(new Blob([fs.readFileSync(path.join(dir, 'frames', frame.file))], { type: 'image/jpeg' }));
  const first = await load(frames[0]);
  const canvas = document.querySelector('canvas');
  // Even dimensions for the encoder.
  canvas.width = first.width - (first.width % 2);
  canvas.height = first.height - (first.height % 2);
  const context = canvas.getContext('2d');
  const stream = canvas.captureStream(30);
  const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp9', videoBitsPerSecond: 2_500_000 });
  const chunks = [];
  recorder.ondataavailable = (event) => event.data.size && chunks.push(event.data);
  const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
  recorder.start(1000);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let shortened = 0;
  const started = performance.now();
  let clock = 0;
  for (let index = 0; index < frames.length; index++) {
    const image = index === 0 ? first : await load(frames[index]);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    const next = frames[index + 1];
    let gap = next ? next.time - frames[index].time : 1;
    if (gap > maxPause) { shortened += gap - maxPause; gap = maxPause; }
    if (gap < 0) gap = 0;
    clock += gap * 1000;
    const wait = started + clock - performance.now();
    if (wait > 0) await sleep(wait);
  }
  recorder.stop();
  await stopped;
  const blob = new Blob(chunks, { type: 'video/webm' });
  fs.writeFileSync(out, Buffer.from(await blob.arrayBuffer()));
  const span = frames.at(-1).time - frames[0].time;
  return `Wrote ${out}: ${frames.length} frames, ${(clock / 1000).toFixed(1)} s of video from ${span.toFixed(1)} s captured (${shortened.toFixed(1)} s of unchanged screen shortened), ${(blob.size / 1e6).toFixed(1)} MB.`;
}
