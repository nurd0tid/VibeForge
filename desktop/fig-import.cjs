// Track A — genuine .fig import for Design Studio.
// The renderer hands over a file the user picked (its path comes from Electron's webUtils in the preload, never from
// page script). The file is read read-only, hashed, then decoded and mapped in a worker thread so the window stays
// responsive; the worker can be cancelled at any point. The resulting editable document is validated by the visual
// engine before anything is written, then saved through the design workbench like any other design.
const { createHash } = require('node:crypto');
const { constants } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

const MAX_FIG_BYTES = 256 * 1024 * 1024;
const jobPattern = /^[A-Za-z0-9-]{8,64}$/;

/** Decode and map in this thread. Used by the worker and by tests. */
function convert(bytes, source, onProgress = () => {}) {
  const { openFig } = require('./fig-kiwi.cjs');
  const { mapFigma } = require('./fig-map.cjs');
  const opened = openFig(bytes, { onProgress });
  onProgress('mapping');
  const result = mapFigma(opened, source);
  return { ...result, thumbnail: opened.thumbnail };
}

if (!isMainThread && workerData?.figImport) {
  const post = (message) => parentPort.postMessage(message);
  try {
    const bytes = Buffer.from(workerData.bytes.buffer, workerData.bytes.byteOffset, workerData.bytes.byteLength);
    const result = convert(bytes, workerData.source, (phase) => post({ type: 'progress', phase }));
    const documentJson = JSON.stringify(result.document);
    post({
      type: 'done', documentJson, report: result.report,
      images: result.images.map((image) => ({ sha256: image.sha256, mediaType: image.mediaType, bytes: image.bytes })),
    });
  } catch (error) {
    post({ type: 'error', code: error?.code ?? 'failed', message: error instanceof Error ? error.message : 'The .fig file could not be imported.' });
  }
}

/** Read a regular file read-only, with a size limit. The original is never written. */
async function readOriginal(file) {
  if (typeof file !== 'string' || !file || file.length > 4096 || !path.isAbsolute(file)) throw new Error('Choose a .fig file to import.');
  if (!/\.fig$/i.test(file)) throw new Error('Choose a Figma design file with the .fig extension.');
  const info = await fs.stat(file).catch(() => null);
  if (!info || !info.isFile()) throw new Error('The chosen .fig file could not be found.');
  if (info.size > MAX_FIG_BYTES) throw Object.assign(new Error('This .fig file is larger than the 256 MB import limit.'), { code: 'tooLarge' });
  if (info.size < 12) throw Object.assign(new Error('This file is too small to be a Figma design file.'), { code: 'notFig' });
  const handle = await fs.open(file, constants.O_RDONLY);
  try {
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(size);
    let count = 0;
    while (count < size) {
      const { bytesRead } = await handle.read(buffer, count, size - count, count);
      if (!bytesRead) break;
      count += bytesRead;
    }
    if (count !== size) throw new Error('The .fig file changed while it was being read.');
    return buffer;
  } finally {
    await handle.close();
  }
}

/**
 * Main-process side. `importDocument(location, name, documentJson, images)` is the design workbench's validated
 * writer. `send(sender, progress)` delivers progress events to the page that started the import.
 */
function makeFigImport({ importDocument, spawn = (data) => new Worker(__filename, { workerData: data }) } = {}) {
  const jobs = new Map();

  async function run(request, progress) {
    const { jobId, filePath, location } = request;
    if (typeof jobId !== 'string' || !jobPattern.test(jobId)) throw new Error('Start the import again.');
    if (jobs.size) throw new Error('Another .fig import is running. Wait for it or cancel it.');
    const job = { cancelled: false, worker: null };
    jobs.set(jobId, job);
    try {
      progress({ phase: 'reading' });
      const bytes = await readOriginal(filePath);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      if (job.cancelled) return { cancelled: true };
      const source = { fileName: path.basename(filePath), path: filePath, sha256, byteLength: bytes.length, importedAt: new Date().toISOString() };
      const shared = new Uint8Array(new SharedArrayBuffer(bytes.length));
      shared.set(bytes);
      const result = await new Promise((resolve, reject) => {
        const worker = spawn({ figImport: true, bytes: shared, source });
        job.worker = worker;
        let settled = false;
        worker.on('message', (message) => {
          if (message.type === 'progress') progress({ phase: message.phase });
          else if (message.type === 'done') { settled = true; resolve(message); }
          else if (message.type === 'error') { settled = true; reject(Object.assign(new Error(message.message), { code: message.code })); }
        });
        worker.on('error', (error) => { if (!settled) { settled = true; reject(Object.assign(new Error('The .fig importer stopped unexpectedly.'), { cause: error })); } });
        worker.on('exit', () => { if (!settled) { settled = true; resolve(null); } });
      });
      if (job.cancelled || !result) return { cancelled: true };
      progress({ phase: 'saving' });
      const view = await importDocument(location, result.report.name, result.documentJson, result.images.map((image) => ({ ...image, bytes: Buffer.from(image.bytes) })));
      return { view, report: result.report };
    } finally {
      jobs.delete(jobId);
    }
  }

  return {
    async handle(request, progress = () => {}) {
      if (!request || typeof request !== 'object') return { error: 'Choose a .fig import action.' };
      if (request.action === 'cancel') {
        const job = jobs.get(request.jobId);
        if (job) {
          job.cancelled = true;
          await job.worker?.terminate();
        }
        return { data: { cancelled: Boolean(job) } };
      }
      if (request.action !== 'import') return { error: 'Choose a .fig import action.' };
      try {
        return { data: await run(request, progress) };
      } catch (error) {
        const known = error instanceof Error && !(typeof error.code === 'string' && /^E[A-Z]+$/.test(error.code));
        return { error: known ? error.message : 'The .fig file could not be read.', code: typeof error?.code === 'string' && !/^E[A-Z]+$/.test(error.code) ? error.code : 'failed' };
      }
    },
  };
}

module.exports = { makeFigImport, convert, readOriginal, MAX_FIG_BYTES };
