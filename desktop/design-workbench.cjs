const { execFile } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { constants } = require('node:fs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { copyLayers, pasteLayers } = require('./design-clipboard.cjs');
const { installItems, installedOf, libraryChanges, packLibrary, publishChanges } = require('./design-library.cjs');
const { mergeDesigns } = require('./design-merge.cjs');
const { makeSnapshotHistory } = require('./snapshot-history.cjs');

const documentName = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,63}$/u;
const documentFile = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}--([\p{L}\p{N}][\p{L}\p{N} _-]{0,63})\.vfdesign\.json$/u;
const externalName = /\.vfdesign\.json$/i;
const maxRecent = 20;
const maxDocumentBytes = 4 * 1024 * 1024;
const maxMessageBytes = 10 * 1024 * 1024;
// Keep this aligned with the Figma importer. Large embedded assets must survive
// import, persistence, and subsequent reads without being rejected downstream.
const maxImageBytes = 24 * 1024 * 1024;
const digest = /^[\da-f]{64}$/;

/** The image type from its leading bytes; anything else is refused, whatever its name or claimed type. */
function imageType(bytes) {
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length > 6 && ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('latin1'))) return 'image/gif';
  if (bytes.length > 12 && bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

function nativeCore(binary, request) {
  return new Promise((resolve, reject) => {
    const input = JSON.stringify({ ...request, protocolVersion: 1 });
    if (Buffer.byteLength(input) > maxMessageBytes) {
      reject(new Error('The visual edit exceeds the current document size limit.'));
      return;
    }
    const child = execFile(binary, [], {
      timeout: 5000, maxBuffer: 16 * 1024 * 1024, windowsHide: true, cwd: path.dirname(binary),
    }, (error, stdout) => {
      let result;
      try { result = JSON.parse(stdout); } catch {}
      if (result?.ok === true && !error) resolve(result);
      else if (result?.ok === false && typeof result.error?.message === 'string') reject(new Error(result.error.message));
      else if (error?.code === 'ENOENT') reject(new Error('The visual engine is missing. Reinstall VibeForge or run pnpm visual:build in a source checkout.'));
      else reject(new Error('The visual engine could not finish this document operation.'));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

async function documentFolder(projectPath, create = false, directories = ['.vibeforge', 'design']) {
  if (typeof projectPath !== 'string' || projectPath.length > 4096 || !path.isAbsolute(projectPath)) {
    throw new Error('Open a project folder to use Design Studio.');
  }
  let folder = await fs.realpath(projectPath);
  for (const directory of directories) {
    folder = path.join(folder, directory);
    if (create) await fs.mkdir(folder, { mode: 0o700 }).catch((error) => {
      if (error.code !== 'EEXIST') throw error;
    });
    const info = await fs.lstat(folder).catch((error) => {
      if (!create && error.code === 'ENOENT') return null;
      throw error;
    });
    if (!info) return null;
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('The project design folder must be a regular directory.');
  }
  return folder;
}

async function readDocument(file) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Open a regular VibeForge design file.');
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const { size } = await handle.stat();
    if (size > maxDocumentBytes) throw new Error('This document is larger than the current design file limit.');
    const buffer = Buffer.alloc(size + 1);
    let count = 0;
    while (count < buffer.length) {
      const { bytesRead } = await handle.read(buffer, count, buffer.length - count, count);
      if (!bytesRead) break;
      count += bytesRead;
    }
    if (count !== size) throw new Error('The design file changed while it was being read.');
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size));
    } catch {
      throw new Error('The design file is not valid UTF-8.');
    }
  } finally {
    await handle.close();
  }
}

async function saveDocument(file, document, previous) {
  if (typeof document !== 'string') throw new Error('The visual engine did not return a design document.');
  const content = document + '\n';
  if (Buffer.byteLength(content) > maxDocumentBytes) throw new Error('The document exceeds the current design file limit.');
  const temp = path.join(path.dirname(file), `.${randomUUID()}.tmp`);
  try {
    const handle = await fs.open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(content, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (previous !== undefined && await readDocument(file) !== previous) throw new Error('This design changed. Reopen it before editing.');
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {});
  }
}

/**
 * What turns one list of layers into another: the layers that are new or differ, and the run of IDs that replaces
 * `removed` of them from position `at`. Nothing when that would save little.
 */
function sceneChanges(before, after) {
  const known = new Map(before.map((node) => [node.id, node]));
  const nodes = after.filter((node) => { const old = known.get(node.id); return !old || JSON.stringify(old) !== JSON.stringify(node); });
  if (nodes.length * 2 > after.length) return undefined;
  let at = 0, tail = 0;
  while (at < before.length && at < after.length && before[at].id === after[at].id) at++;
  while (tail < before.length - at && tail < after.length - at && before.at(-1 - tail).id === after.at(-1 - tail).id) tail++;
  return { nodes, at, removed: before.length - at - tail, ids: after.slice(at, after.length - tail).map((node) => node.id) };
}

/** Stands in for the system clipboard where there is none. */
function memoryClipboard() {
  let [text, image] = ['', null];
  return {
    readText: () => text, writeText: (value) => { [text, image] = [value, null]; },
    readImage: () => image, writeImage: (bytes) => { [text, image] = ['', { bytes, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }]; },
  };
}

/**
 * Design documents live in one of three places:
 * - `library`: the local design library in the app profile (drafts), which needs no software project;
 * - `project`: `<project>/.vibeforge/design`, as before;
 * - `file`: any `.vfdesign.json` the user chose in a native Open or Save As dialog, or reopened from Recent.
 * The renderer never grants itself file access: external paths are accepted only after a dialog or from the
 * recent list kept in the profile.
 */
function makeDesignWorkbench(getBinary, invoke = nativeCore, { getUserData, chooseOpenFile, chooseSaveFile, clipboard = memoryClipboard() } = {}) {
  const writing = new Set();
  // Undo history is per editor session. Snapshots are restored by the engine's validated restore action.
  const histories = makeSnapshotHistory();
  const historyFor = (file, documentJson) => histories.get(file, documentJson);
  const granted = new Set();
  // Four requests run at a time; opening a design asks for more at once (its images, comments, branch), so the rest wait.
  let active = 0;
  const waiting = [];

  // The last scene an editor was given, so that the answer to its next edit can hold just the layers that changed.
  let shown;
  function view(result, id, history, location, known) {
    const { version, revision, name, pages, variables, styles } = result.document;
    const before = known && shown?.stamp === known ? shown.nodes : undefined;
    shown = { stamp: randomUUID(), nodes: result.scene.nodes };
    const changes = before && sceneChanges(before, result.scene.nodes);
    return {
      id, document: { version, revision, name, pages, ...(variables ? { variables } : {}), ...(styles ? { styles } : {}) },
      ...(changes ? { changes } : { scene: result.scene }), stamp: shown.stamp,
      history: histories.flags(history), ...(location ? { location } : {}),
    };
  }

  const recentPath = () => path.join(getUserData(), 'design-recent.json');
  async function readRecent() {
    if (!getUserData) return [];
    const text = await fs.readFile(recentPath(), 'utf8').catch((error) => (error.code === 'ENOENT' ? '[]' : Promise.reject(error)));
    let rows;
    try { rows = JSON.parse(text); } catch { rows = []; }
    return Array.isArray(rows) ? rows.filter((row) => row && typeof row.id === 'string' && typeof row.name === 'string' && row.location && typeof row.location.kind === 'string').slice(0, maxRecent) : [];
  }
  const sameRow = (row, location, id) => row.id === id && row.location.kind === location.kind && row.location.path === location.path;
  // Changes to the list run one after another, so two quick ones cannot lose each other's rows.
  let recentQueue = Promise.resolve();
  function changeRecent(change) {
    if (!getUserData) return Promise.resolve();
    const next = recentQueue.then(async () => {
      const rows = change(await readRecent());
      if (!rows) return;
      const file = recentPath();
      const temp = `${file}.${randomUUID()}.tmp`;
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(temp, JSON.stringify(rows.slice(0, maxRecent)) + '\n', { mode: 0o600 });
      await fs.rename(temp, file);
    });
    recentQueue = next.catch(() => {});
    return next;
  }
  // `pageId` is the page that was open last; it survives opening the design again and restarting the app.
  const remember = (location, id, name) => changeRecent((rows) => {
    const before = rows.find((row) => sameRow(row, location, id));
    return [{ location, id, name, openedAt: new Date().toISOString(), ...(before?.pageId ? { pageId: before.pageId } : {}) }, ...rows.filter((row) => row !== before)];
  });
  const rememberPage = (location, id, pageId) => changeRecent((rows) => {
    const row = rows.find((entry) => sameRow(entry, location, id));
    if (!row || row.pageId === pageId) return undefined;
    row.pageId = pageId;
    return rows;
  });
  async function lastPage(location, id) { return (await readRecent()).find((row) => sameRow(row, location, id))?.pageId; }
  // Keeps a recent entry's name current after an edit renames the document, without reordering.
  async function renamed(location, id, name) {
    await changeRecent((rows) => {
      const row = rows.find((item) => sameRow(item, location, id));
      if (!row || row.name === name) return undefined;
      row.name = name;
      return rows;
    });
  }
  async function forget(location, id) {
    await changeRecent((rows) => rows.filter((row) => !sameRow(row, location, id)));
  }

  // Normalizes a request into a location; `projectPath` alone is the original project form.
  function locationOf(request) {
    const location = request.location ?? { kind: 'project', path: request.projectPath };
    if (!location || typeof location !== 'object') throw new Error('Choose where the design is stored.');
    if (location.kind === 'library') {
      if (!getUserData) throw new Error('The local design library is unavailable.');
      return { kind: 'library' };
    }
    if (location.kind === 'project' || location.kind === 'file') {
      if (typeof location.path !== 'string') throw new Error(location.kind === 'project' ? 'Open a project folder to use Design Studio.' : 'Choose a design file.');
      return { kind: location.kind, path: location.path };
    }
    throw new Error('Choose where the design is stored.');
  }
  async function folderOf(location, create) {
    if (location.kind === 'library') {
      if (create) await fs.mkdir(path.join(getUserData(), 'designs'), { recursive: true, mode: 0o700 });
      return documentFolder(getUserData(), create, ['designs']);
    }
    return documentFolder(location.path, create);
  }
  // An external file is usable only after a dialog granted it in this session, or when it is on the recent list.
  async function externalFile(location) {
    const target = location.path;
    if (target.length > 4096 || !path.isAbsolute(target) || !externalName.test(target)) throw new Error('Choose a .vfdesign.json design file.');
    if (!granted.has(target) && !(await readRecent()).some((row) => row.location.kind === 'file' && row.location.path === target)) {
      throw new Error('Open this design file with Open… first.');
    }
    granted.add(target);
    return target;
  }

  async function openFile(file, id, location) {
    const documentJson = await readDocument(file);
    const result = await invoke(getBinary(), { action: 'inspect', documentJson });
    await remember(location, id, result.document.name).catch(() => {});
    const pageId = await lastPage(location, id).catch(() => undefined);
    return { ...view(result, id, historyFor(file, documentJson.trimEnd()), location), ...(result.document.pages.some((page) => page.id === pageId) ? { lastPage: pageId } : {}) };
  }

  // Images live next to their document, named by content digest: `<folder>/assets/` for the library and
  // projects, `<file>.assets/` for a design file.
  async function assetFolder(location, id, create) {
    const base = location.kind === 'file' ? `${await sourceFile(location, id)}.assets` : await (async () => {
      const folder = await folderOf(location, false);
      if (!folder) throw new Error('Select a saved design document.');
      await sourceFile(location, id, folder);
      return path.join(folder, 'assets');
    })();
    if (create) await fs.mkdir(base, { mode: 0o700 }).catch((error) => { if (error.code !== 'EEXIST') throw error; });
    const info = await fs.lstat(base).catch((error) => (error.code === 'ENOENT' && !create ? null : Promise.reject(error)));
    if (!info) return null;
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('The design image folder must be a regular directory.');
    return base;
  }
  /** Store an image once per folder, whatever its file was called. `expect` puts back one particular image and no other. */
  async function putImage(location, id, data, expect) {
    if (typeof data !== 'string' || data.length > Math.ceil(maxImageBytes / 3) * 4 + 4) throw new Error('Choose a PNG, JPEG, GIF or WebP image up to 24 MB.');
    const bytes = Buffer.from(data, 'base64');
    const mediaType = imageType(bytes);
    if (!mediaType || bytes.length > maxImageBytes) throw new Error('Choose a PNG, JPEG, GIF or WebP image up to 24 MB.');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (expect !== undefined && expect !== sha256) throw new Error('This is a different image from the one that is missing. Choose the original file, or use Replace to change the image.');
    const folder = await assetFolder(location, id, true);
    const target = path.join(folder, sha256);
    // A damaged copy is written again, so placing or restoring the image repairs it.
    const intact = await fs.lstat(target).then(async (info) => info.isFile() && info.size === bytes.length && createHash('sha256').update(await fs.readFile(target)).digest('hex') === sha256, () => false);
    if (!intact) {
      const temp = path.join(folder, `.${randomUUID()}.tmp`);
      try {
        await fs.writeFile(temp, bytes, { mode: 0o600, flag: 'wx' });
        await fs.rename(temp, target);
      } finally {
        await fs.rm(temp, { force: true }).catch(() => {});
      }
    }
    return { sha256, mediaType, byteLength: bytes.length };
  }
  async function getImage(location, id, sha256) {
    if (typeof sha256 !== 'string' || !digest.test(sha256)) throw new Error('Choose a design image.');
    const folder = await assetFolder(location, id, false);
    const file = folder && path.join(folder, sha256);
    const info = file && await fs.lstat(file).catch(() => null);
    if (!info || !info.isFile() || info.size > maxImageBytes) throw new Error('This design image is missing. Place it again.');
    const bytes = await fs.readFile(file);
    const mediaType = imageType(bytes);
    if (!mediaType || createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error('This design image is damaged. Place it again.');
    return { mediaType, data: bytes.toString('base64') };
  }

  async function sourceFile(location, id, directory) {
    if (location.kind === 'file') {
      const file = await externalFile(location);
      if (id !== file) throw new Error('Select a saved design document.');
      return file;
    }
    const folder = directory === undefined ? await folderOf(location, false) : directory;
    if (!folder || typeof id !== 'string' || !documentFile.test(id)) throw new Error('Select a saved design document.');
    return path.join(folder, id);
  }

  async function run(request) {
    if (!request || typeof request !== 'object') throw new Error('Choose a design document operation.');
    const { action, id, name, operations, revision } = request;
    if (action === 'recent') {
      const rows = await readRecent();
      const present = [];
      for (const row of rows) {
        const file = row.location.kind === 'file' ? row.location.path
          : row.location.kind === 'library' ? path.join(getUserData(), 'designs', row.id)
            : typeof row.location.path === 'string' ? path.join(row.location.path, '.vibeforge', 'design', row.id) : '';
        if (file && await fs.lstat(file).then((info) => info.isFile(), () => false)) present.push(row);
      }
      return present;
    }
    if (action === 'open-file') {
      if (!chooseOpenFile) throw new Error('Opening design files needs VibeForge Desktop.');
      const chosen = await chooseOpenFile();
      if (!chosen) return null;
      if (!externalName.test(chosen)) throw new Error('Choose a .vfdesign.json design file.');
      granted.add(chosen);
      const location = { kind: 'file', path: chosen };
      return openFile(chosen, chosen, location);
    }
    const location = locationOf(request);
    if (action === 'save-as') {
      if (!chooseSaveFile) throw new Error('Saving design files needs VibeForge Desktop.');
      const source = await sourceFile(location, id);
      const documentJson = await readDocument(source);
      const result = await invoke(getBinary(), { action: 'inspect', documentJson });
      const chosen = await chooseSaveFile(`${result.document.name}.vfdesign.json`);
      if (!chosen) return null;
      const target = externalName.test(chosen) ? chosen : `${chosen}.vfdesign.json`;
      if (path.resolve(target) === path.resolve(source)) throw new Error('Choose a different file to save a copy.');
      await saveDocument(target, documentJson.trimEnd());
      granted.add(target);
      const next = { kind: 'file', path: target };
      return openFile(target, target, next);
    }
    if (location.kind === 'file') {
      if (action === 'list' || action === 'create') throw new Error('Choose the design library or a project.');
    }
    const directory = location.kind === 'file' ? null : await folderOf(location, action === 'create');
    if (action === 'list') {
      const documents = [];
      if (directory) {
        for await (const file of await fs.opendir(directory)) {
          const matched = file.isFile() && documentFile.exec(file.name);
          if (matched) documents.push({ id: file.name, name: await nameOf(path.join(directory, file.name), matched[1]) });
        }
      }
      return documents.sort((left, right) => left.name.localeCompare(right.name));
    }
    if (action === 'create') {
      const label = typeof name === 'string' ? name.trim().normalize('NFC') : '';
      if (!documentName.test(label)) throw new Error('Use 1–64 letters, numbers, spaces, dashes or underscores for the name.');
      const id = `${randomUUID()}--${label}.vfdesign.json`;
      const result = await invoke(getBinary(), { action: 'create', name: label, includeDocumentJson: true });
      const file = path.join(directory, id);
      await saveDocument(file, result.documentJson);
      await remember(location, id, label).catch(() => {});
      return view(result, id, historyFor(file, result.documentJson), location);
    }
    if (action === 'deleted') {
      const names = directory ? await fs.readdir(path.join(directory, deletedFolder)).catch(() => []) : [];
      return Promise.all(names.flatMap((file) => {
        const matched = documentFile.exec(file);
        return matched ? [nameOf(path.join(directory, deletedFolder, file), matched[1]).then((name) => ({ id: file, name }))] : [];
      }));
    }
    if (['rename-document', 'delete-document', 'restore-document', 'erase-document', 'move-document'].includes(action)) return manage(request, location, directory);
    if (action === 'remember-page') {
      if (typeof request.pageId !== 'string' || request.pageId.length > 128) throw new Error('Choose a page.');
      await rememberPage(location, id, request.pageId);
      return null;
    }
    if (action === 'copy-image') {
      const bytes = Buffer.from(typeof request.data === 'string' && request.data.length <= Math.ceil(maxImageBytes / 3) * 4 + 4 ? request.data : '', 'base64');
      if (imageType(bytes) !== 'image/png') throw new Error('The image is too large to copy.');
      clipboard.writeImage(bytes);
      return null;
    }
    if (action === 'copy-layers' || action === 'paste') return copyPaste(request, location, await sourceFile(location, id, directory));
    if (action === 'remove-recent') {
      await forget(location, id);
      return null;
    }
    // Track A (.fig import): the import record kept in a document imported from a .fig file.
    if (action === 'import-report') {
      const parsed = JSON.parse(await readDocument(await sourceFile(location, id, directory)));
      return parsed?.extensions?.['vibeforge.figImport'] ?? null;
    }
    if (action === 'put-image') return putImage(location, id, request.data, request.expect);
    if (action === 'get-image') return getImage(location, id, request.sha256);
    if (['versions', 'save-version', 'delete-version', 'branch-version', 'comments', 'put-comments'].includes(action)) {
      return sidecars(request, location, await sourceFile(location, id, directory));
    }
    if (['branch-info', 'branch-review', 'branch-apply'].includes(action)) return branches(request, location, await sourceFile(location, id, directory));
    if (['libraries', 'publish-review', 'publish-library', 'unpublish-library', 'library-add', 'library-review', 'library-update'].includes(action)) return libraries(request, location, await sourceFile(location, id, directory));
    if (action === 'restore-version') return restoreVersion(request, location, await sourceFile(location, id, directory));
    if (!['open', 'apply', 'undo', 'redo'].includes(action)) throw new Error('Choose a design document operation.');
    const file = await sourceFile(location, id, directory);
    if (action === 'open') return openFile(file, id, location);
    if (!Number.isSafeInteger(revision) || revision < 0) throw new Error('Send an edit with a valid document revision.');
    if (action === 'apply' && (!Array.isArray(operations) || operations.length < 1 || operations.length > 100)) {
      throw new Error('Send an edit with a valid document revision.');
    }
    if (writing.has(file)) throw new Error('This design is saving. Wait for the current edit to finish.');
    writing.add(file);
    try {
      const documentJson = await readDocument(file);
      const history = historyFor(file, documentJson.trimEnd());
      if (action === 'apply') {
        const result = await invoke(getBinary(), {
          action: 'apply', documentJson, operations, expectedRevision: revision, includeDocumentJson: true,
        });
        await saveDocument(file, result.documentJson, documentJson);
        // A follow-up of the edit just made (text boxes measured for it) belongs to the same undo step.
        if (request.amend === true && history.undo.length && !history.redo.length) history.current = result.documentJson;
        else histories.edited(history, result.documentJson);
        await renamed(location, id, result.document.name).catch(() => {});
        return view(result, id, history, location, request.known);
      }
      const snapshotJson = histories.peek(history, action);
      if (snapshotJson === undefined) throw new Error(action === 'undo' ? 'There is nothing to undo.' : 'There is nothing to redo.');
      const result = await invoke(getBinary(), {
        action: 'restore', documentJson, snapshotJson, expectedRevision: revision, includeDocumentJson: true,
      });
      await saveDocument(file, result.documentJson, documentJson);
      histories.moved(history, action, result.documentJson);
      await renamed(location, id, result.document.name).catch(() => {});
      return view(result, id, history, location, request.known);
    } finally {
      writing.delete(file);
    }
  }

  // Names shown in lists come from the documents, so a design keeps its file when it is renamed.
  const names = new Map();
  async function nameOf(file, fallback) {
    try {
      const { mtimeMs, size } = await fs.stat(file);
      const known = names.get(file);
      if (known?.mtimeMs === mtimeMs && known.size === size) return known.name;
      const { name } = JSON.parse(await readDocument(file));
      if (typeof name !== 'string' || !name) return fallback;
      names.set(file, { mtimeMs, size, name });
      return name;
    } catch { return fallback; }
  }

  /**
   * Rename, delete, restore and move a design of the library or a project. A deleted design waits in `.deleted` beside
   * the others, with its versions, comments and branch record, until it is restored or erased.
   */
  const deletedFolder = '.deleted';
  const companions = ['', '.versions', '.comments.json', '.branch.json'];
  async function moveFiles(from, to) {
    if (await fs.lstat(to).then(() => true, () => false)) throw new Error('A design with this identity is already there.');
    for (const suffix of [...companions].reverse()) {
      await fs.rename(from + suffix, to + suffix).catch(async (error) => {
        if (error.code === 'ENOENT' && suffix) return;
        // Another disk: copy, then remove.
        if (error.code !== 'EXDEV') throw error;
        await fs.cp(from + suffix, to + suffix, { recursive: true, errorOnExist: true });
        await fs.rm(from + suffix, { recursive: true, force: true });
      });
    }
  }
  async function manage(request, location, directory) {
    const { action, id } = request;
    if (location.kind === 'file') throw new Error('Manage a design file in Finder or File Explorer.');
    if (!directory || typeof id !== 'string' || !documentFile.test(id)) throw new Error('Select a saved design document.');
    const file = path.join(directory, id);
    const bin = path.join(directory, deletedFolder);
    if (action === 'restore-document') { await moveFiles(path.join(bin, id), file); return null; }
    if (action === 'erase-document') {
      await fs.access(path.join(bin, id));
      for (const suffix of companions) await fs.rm(path.join(bin, id) + suffix, { recursive: true, force: true });
      return null;
    }
    if (writing.has(file)) throw new Error('This design is saving. Wait for the current edit to finish.');
    writing.add(file);
    try {
      const documentJson = await readDocument(file);
      if (action === 'rename-document') {
        const next = label(request.name, '');
        if (!next) throw new Error('Type a name for the design.');
        const history = historyFor(file, documentJson.trimEnd());
        const result = await invoke(getBinary(), { action: 'apply', documentJson, operations: [{ type: 'renameDocument', name: next }], expectedRevision: JSON.parse(documentJson).revision, includeDocumentJson: true });
        await saveDocument(file, result.documentJson, documentJson);
        histories.edited(history, result.documentJson);
        await renamed(location, id, next).catch(() => {});
        return { id, name: next };
      }
      if (action === 'delete-document') {
        await fs.mkdir(bin, { mode: 0o700 }).catch((error) => { if (error.code !== 'EEXIST') throw error; });
        await moveFiles(file, path.join(bin, id));
        await forget(location, id).catch(() => {});
        return null;
      }
      const target = locationOf({ location: request.target });
      if (target.kind === 'file' || (target.kind === location.kind && target.path === location.path)) throw new Error('Choose another place for this design.');
      const destination = await folderOf(target, true);
      // Images the design or one of its versions shows.
      const texts = [documentJson, ...await Promise.all((await fs.readdir(versionsOf(file)).catch(() => [])).filter((entry) => versionName.test(entry)).map((entry) => fs.readFile(path.join(versionsOf(file), entry), 'utf8')))];
      const wanted = new Set(texts.flatMap((text) => text.match(/\b[\da-f]{64}\b/g) ?? []));
      const images = [];
      for (const sha256 of wanted) { const image = await getImage(location, id, sha256).catch(() => null); if (image) images.push(Buffer.from(image.data, 'base64')); }
      await moveFiles(file, path.join(destination, id));
      for (const bytes of images) await putImage(target, id, bytes.toString('base64'));
      // Branches of this design follow it.
      for (const folder of new Set([directory, destination])) {
        for (const entry of (await fs.readdir(folder)).filter((name) => name.endsWith('.branch.json'))) {
          const branch = await fs.readFile(path.join(folder, entry), 'utf8').then(JSON.parse).catch(() => null);
          if (branch?.source?.id === id && branch.source.location?.kind === location.kind && branch.source.location.path === location.path) await atomicJson(path.join(folder, entry), { ...branch, source: { location: target, id } });
        }
      }
      await changeRecent((rows) => rows.map((row) => (sameRow(row, location, id) ? { ...row, location: target } : row))).catch(() => {});
      return { id, location: target };
    } finally {
      writing.delete(file);
    }
  }

  // The layers copied last. The system clipboard holds their names, so a later copy elsewhere replaces them.
  let copied;
  async function copyPaste(request, location, file) {
    const { action, id, revision, pageId, parentId, index, remove, at } = request;
    if (action === 'copy-layers') {
      if (!Array.isArray(request.ids)) throw new Error('Select a layer to copy.');
      const clip = copyLayers(JSON.parse(await readDocument(file)), request.ids, request.at);
      const images = new Map();
      for (const sha256 of Object.keys(clip.assets)) { const image = await getImage(location, id, sha256).catch(() => null); if (image) images.set(sha256, image.data); }
      const text = clip.roots.map((root) => clip.nodes[root.id].text ?? clip.nodes[root.id].name).join('\n');
      clipboard.writeText(text);
      copied = { ...clip, images, marker: clipboard.readText() };
      return { count: clip.roots.length };
    }
    const spot = { x: Number.isFinite(at?.x) ? at.x : 0, y: Number.isFinite(at?.y) ? at.y : 0 };
    const origin = { x: Number.isFinite(request.origin?.x) ? request.origin.x : 0, y: Number.isFinite(request.origin?.y) ? request.origin.y : 0 };
    // Some automation and older packaged preload bridges expose text-only clipboard access. Pasting text must
    // remain a valid operation in that environment; an absent readImage is simply treated as no image.
    const image = typeof clipboard.readImage === 'function' ? clipboard.readImage() : null;
    const text = typeof clipboard.readText === 'function' ? clipboard.readText() : '';
    let clip = copied && text === copied.marker && (text || !image) ? copied : undefined;
    const images = new Map(clip?.images);
    let positions;
    if (clip) {
      const size = request.within;
      positions = clip.roots.map((root) => {
        // `over` puts the copy at a place; otherwise it keeps its place on the canvas, or the middle of a frame it would miss.
        const [left, top] = ['x', 'y'].map((axis) => Math.min(...clip.roots.map((entry) => entry[axis])));
        if (request.over) return { x: spot.x - origin.x + root.x - left, y: spot.y - origin.y + root.y - top };
        const place = { x: root.x - origin.x, y: root.y - origin.y };
        const node = clip.nodes[root.id];
        const fits = !size || (place.x + node.width > 0 && place.y + node.height > 0 && place.x < size.width && place.y < size.height);
        return fits ? place : { x: Math.round((size.width - node.width) / 2), y: Math.round((size.height - node.height) / 2) };
      });
    } else if (image?.bytes) {
      const asset = await putImage(location, id, image.bytes.toString('base64'));
      const { width, height } = image;
      clip = { roots: [{ id: 'image' }], nodes: { image: { kind: 'rectangle', name: 'Image', x: 0, y: 0, width, height, assetId: asset.sha256 } }, styles: {}, collections: {}, variables: {}, assets: { [asset.sha256]: asset } };
      positions = [{ x: Math.round(spot.x - origin.x - (request.over ? 0 : width / 2)), y: Math.round(spot.y - origin.y - (request.over ? 0 : height / 2)) }];
    } else if (text.trim()) {
      clip = { roots: [{ id: 'text' }], nodes: { text: { kind: 'text', name: text.trim().split('\n')[0].slice(0, 64), x: 0, y: 0, width: 200, height: 24, text: text.slice(0, 20_000), fill: '#e8eaf2', textResize: 'autoWidth' } }, styles: {}, collections: {}, variables: {}, assets: {} };
      positions = [{ x: Math.round(spot.x - origin.x), y: Math.round(spot.y - origin.y) }];
    } else throw new Error('Copy layers, text or an image first.');
    if (writing.has(file)) throw new Error('This design is saving. Wait for the current edit to finish.');
    writing.add(file);
    try {
      const documentJson = await readDocument(file);
      const document = JSON.parse(documentJson);
      if (document.revision !== revision) throw new Error('This design changed. Try again.');
      for (const [, data] of images) await putImage(location, id, data);
      const pasted = pasteLayers(document, clip, { pageId, parentId, index, positions, remove: Array.isArray(remove) ? remove : [] });
      return { ...await saveEdited(file, documentJson, pasted.document, location, id, revision), pasted: pasted.ids };
    } finally {
      writing.delete(file);
    }
  }

  /**
   * Local version history and comments live beside a design, never inside it, so they are not part of undo and do
   * not change the document: `<design>.versions/<time>-<random>.json` holds named snapshots, and
   * `<design>.comments.json` the comment threads anchored to layers. Nothing leaves the machine.
   */
  const versionName = /^(\d{13})-([\da-f]{8})\.json$/;
  const maxVersions = 200;
  const versionsOf = (file) => `${file}.versions`;
  const branchOf = (file) => `${file}.branch.json`;
  const commentsOf = (file) => `${file}.comments.json`;
  const label = (value, fallback, max = 64) => {
    const text = typeof value === 'string' ? value.trim().normalize('NFC') : '';
    if (!text) return fallback;
    if (text.length > max || /[\u0000-\u001f]/.test(text)) throw new Error(`Use a name of up to ${max} characters.`);
    return text;
  };
  async function atomicJson(file, value) {
    const temp = path.join(path.dirname(file), `.${randomUUID()}.tmp`);
    try {
      await fs.writeFile(temp, JSON.stringify(value) + '\n', { mode: 0o600, flag: 'wx' });
      await fs.rename(temp, file);
    } finally {
      await fs.rm(temp, { force: true }).catch(() => {});
    }
  }
  async function listVersions(file) {
    const folder = versionsOf(file);
    const names = await fs.readdir(folder).catch((error) => (error.code === 'ENOENT' ? [] : Promise.reject(error)));
    const rows = [];
    for (const entry of names.filter((name) => versionName.test(name)).sort().reverse()) {
      try {
        const saved = JSON.parse(await fs.readFile(path.join(folder, entry), 'utf8'));
        rows.push({ id: entry, name: saved.name, created: saved.created, revision: saved.revision, auto: Boolean(saved.auto) });
      } catch { /* a damaged version is skipped */ }
    }
    return rows;
  }
  async function readVersion(file, version) {
    if (typeof version !== 'string' || !versionName.test(version)) throw new Error('Choose a saved version.');
    const saved = JSON.parse(await fs.readFile(path.join(versionsOf(file), version), 'utf8').catch(() => { throw new Error('This version is missing.'); }));
    if (!saved || typeof saved.document !== 'object') throw new Error('This version is damaged.');
    return saved;
  }
  async function saveVersion(file, name, auto = false, current) {
    const documentJson = current ?? await readDocument(file);
    const document = JSON.parse(documentJson);
    const folder = versionsOf(file);
    await fs.mkdir(folder, { mode: 0o700 }).catch((error) => { if (error.code !== 'EEXIST') throw error; });
    const existing = (await fs.readdir(folder)).filter((entry) => versionName.test(entry)).sort();
    // Automatic versions make room for themselves; named versions are kept until the user deletes them.
    if (existing.length >= maxVersions) {
      if (!auto) throw new Error(`This design has ${maxVersions} versions. Delete older ones first.`);
      await fs.rm(path.join(folder, existing[0]), { force: true });
    }
    const id = `${Date.now()}-${randomUUID().slice(0, 8)}`;
    await atomicJson(path.join(folder, `${id}.json`), { name, created: new Date().toISOString(), revision: document.revision, auto, document });
    return `${id}.json`;
  }
  const author = () => {
    try { return os.userInfo().username || 'You'; } catch { return 'You'; }
  };
  function validComments(threads) {
    if (!Array.isArray(threads) || threads.length > 500) throw new Error('Keep up to 500 comment threads.');
    const id = (value) => typeof value === 'string' && /^[\w-]{1,64}$/.test(value);
    return threads.map((thread) => {
      if (!thread || !id(thread.id) || !Array.isArray(thread.messages) || thread.messages.length < 1 || thread.messages.length > 200) throw new Error('A comment thread needs 1 to 200 messages.');
      if (thread.nodeId !== undefined && (typeof thread.nodeId !== 'string' || thread.nodeId.length > 128)) throw new Error('A comment is anchored to a layer.');
      if (thread.pageId !== undefined && (typeof thread.pageId !== 'string' || thread.pageId.length > 128)) throw new Error('A comment belongs to a page.');
      for (const at of [thread.x, thread.y]) if (at !== undefined && (!Number.isFinite(at) || Math.abs(at) > 1e7)) throw new Error('A comment pin needs a position on the canvas.');
      return {
        id: thread.id, ...(thread.nodeId ? { nodeId: thread.nodeId } : {}), ...(thread.pageId ? { pageId: thread.pageId } : {}), ...(thread.x !== undefined && thread.y !== undefined ? { x: thread.x, y: thread.y } : {}), resolved: Boolean(thread.resolved),
        messages: thread.messages.map((message) => {
          if (!message || !id(message.id) || typeof message.text !== 'string' || !message.text.trim() || message.text.length > 4000) throw new Error('A comment is 1 to 4000 characters.');
          return { id: message.id, text: message.text, author: typeof message.author === 'string' && message.author ? message.author.slice(0, 64) : author(), created: typeof message.created === 'string' ? message.created.slice(0, 40) : new Date().toISOString() };
        }),
      };
    });
  }
  async function sidecars(request, location, file) {
    const { action } = request;
    if (action === 'versions') return listVersions(file);
    if (action === 'save-version') {
      await saveVersion(file, label(request.name, 'Untitled version'));
      return listVersions(file);
    }
    if (action === 'delete-version') {
      await readVersion(file, request.version);
      await fs.rm(path.join(versionsOf(file), request.version), { force: true });
      return listVersions(file);
    }
    if (action === 'branch-version') {
      // A branch is a new design started from a version, beside the original (external files branch into Drafts).
      const saved = request.version === undefined ? { document: JSON.parse(await readDocument(file)) } : await readVersion(file, request.version);
      const name = label(request.name, '', 64);
      if (!documentName.test(name)) throw new Error('Name the branch with 1–64 letters, numbers, spaces, dashes or underscores.');
      const target = location.kind === 'file' ? { kind: 'library' } : location;
      const directory = await folderOf(target, true);
      const id = `${randomUUID()}--${name}.vfdesign.json`;
      if (location.kind === 'file') {
        const source = `${file}.assets`;
        for (const entry of await fs.readdir(source).catch(() => [])) {
          if (!digest.test(entry)) continue;
          const image = await getImage(location, request.id, entry).catch(() => null);
          if (image) await putImage(target, id, image.data).catch(() => {});
        }
      }
      const result = await invoke(getBinary(), { action: 'inspect', documentJson: JSON.stringify({ ...saved.document, name, revision: 0 }), includeDocumentJson: true });
      const branched = path.join(directory, id);
      await saveDocument(branched, result.documentJson);
      await atomicJson(branchOf(branched), { source: { location, id: request.id }, created: new Date().toISOString(), base: JSON.parse(result.documentJson) });
      await remember(target, id, name).catch(() => {});
      return { id, name, location: target };
    }
    if (action === 'comments') {
      const text = await fs.readFile(commentsOf(file), 'utf8').catch((error) => (error.code === 'ENOENT' ? '{"threads":[]}' : Promise.reject(error)));
      try { return { threads: validComments(JSON.parse(text).threads ?? []), author: author() }; } catch { return { threads: [], author: author() }; }
    }
    const threads = validComments(request.threads);
    await atomicJson(commentsOf(file), { threads });
    return { threads, author: author() };
  }
  /**
   * A branch remembers the design it came from and the state both shared (`<design>.branch.json`). Its changes are
   * merged into that design, or that design's into it, after a review of both. The state being replaced is kept as an
   * automatic version and the merge can be undone. Afterwards the merged side becomes the shared state.
   */
  async function readBranch(file) {
    const text = await fs.readFile(branchOf(file), 'utf8').catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
    if (text === null) return null;
    let branch;
    try { branch = JSON.parse(text); } catch { throw new Error('The branch record of this design is damaged.'); }
    if (!branch?.source?.location || typeof branch.source.id !== 'string' || !Array.isArray(branch.base?.pages) || typeof branch.base.nodes !== 'object') throw new Error('The branch record of this design is damaged.');
    return branch;
  }
  async function branches(request, location, file) {
    const { action, id, direction, revision, sourceRevision } = request;
    const branch = await readBranch(file);
    if (!branch) {
      if (action === 'branch-info') return null;
      throw new Error('This design is not a branch.');
    }
    const source = { location: locationOf({ location: branch.source.location }), id: branch.source.id };
    const opened = await (async () => {
      const at = await sourceFile(source.location, source.id);
      return { file: at, json: await readDocument(at) };
    })().catch((error) => { if (action === 'branch-info') return null; throw error.code ? new Error('The design this branch came from is missing.') : error; });
    if (action === 'branch-info') return { source, name: opened ? JSON.parse(opened.json).name : undefined, created: branch.created };
    if (!['merge', 'update'].includes(direction)) throw new Error('Choose to merge the branch or to update it.');
    const choices = {};
    for (const [key, choice] of Object.entries(request.choices ?? {})) if (choice === 'theirs' || choice === 'ours') choices[key] = choice;
    const branchJson = await readDocument(file);
    const main = { ...opened, ...source };
    const own = { file, json: branchJson, location, id };
    const [target, origin] = direction === 'merge' ? [main, own] : [own, main];
    const [targetDocument, originDocument] = [JSON.parse(target.json), JSON.parse(origin.json)];
    // Undoing a merge right away also takes back the shared state it set, so the branch can be merged again.
    const sameDesign = (document) => createHash('sha256').update(JSON.stringify({ ...document, revision: 0 })).digest('hex');
    const last = branch.last?.direction === direction && branch.last.before === sameDesign(targetDocument) ? branch.last : undefined;
    const base = last?.base ?? branch.base;
    const merged = mergeDesigns(base, targetDocument, originDocument, choices);
    const restore = () => invoke(getBinary(), {
      action: 'restore', documentJson: target.json, snapshotJson: JSON.stringify(merged.document), settle: true, expectedRevision: targetDocument.revision, includeDocumentJson: true,
    });
    if (action === 'branch-review') {
      const before = await invoke(getBinary(), { action: 'inspect', documentJson: target.json });
      const after = await restore().then((result) => ({ nodes: result.scene.nodes }), (error) => ({ problem: error.message }));
      return {
        source: { ...source, name: JSON.parse(main.json).name }, changes: merged.changes, before: before.scene.nodes, after: after.nodes ?? [], ...(after.problem ? { problem: after.problem } : {}),
        revision: JSON.parse(branchJson).revision, sourceRevision: JSON.parse(main.json).revision,
      };
    }
    if (JSON.parse(branchJson).revision !== revision || JSON.parse(main.json).revision !== sourceRevision) throw new Error('One of the designs changed since this review. Review the changes again.');
    if (!merged.changes.length) throw new Error('There is nothing to merge.');
    if (writing.has(file) || writing.has(main.file)) throw new Error('This design is saving. Wait for the current edit to finish.');
    writing.add(file).add(main.file);
    try {
      const history = historyFor(target.file, target.json.trimEnd());
      const result = await restore();
      // Images the merged design shows come along when the two designs are stored in different places.
      for (const sha256 of Object.keys(merged.document.assets ?? {})) {
        if (await getImage(target.location, target.id, sha256).then(() => true, () => false)) continue;
        const image = await getImage(origin.location, origin.id, sha256).catch(() => null);
        if (image) await putImage(target.location, target.id, image.data);
      }
      await saveVersion(target.file, `Before merging “${originDocument.name}”`.slice(0, 64), true, target.json);
      await saveDocument(target.file, result.documentJson, target.json);
      histories.edited(history, result.documentJson);
      await atomicJson(branchOf(file), { ...branch, base: originDocument, merged: new Date().toISOString(), last: { direction, before: sameDesign(targetDocument), base } });
      return view(result, target.id, history, target.location);
    } finally {
      writing.delete(file);
      writing.delete(main.file);
    }
  }
  /**
   * Local libraries live in the profile: `design-libraries/<id>/v<n>.json` holds version n and `assets/` its images.
   * The ID follows from the design that publishes, so publishing again adds a version to the same library.
   */
  const libraryId = /^[\da-f]{12}$/;
  // This file beside its versions takes a library back: nothing is erased, and publishing again goes on counting.
  const unpublished = 'unpublished.json';
  const librariesRoot = () => { if (!getUserData) throw new Error('Local libraries need VibeForge Desktop.'); return path.join(getUserData(), 'design-libraries'); };
  const libraryOf = (file) => createHash('sha256').update(`library|${file}`).digest('hex').slice(0, 12);
  async function readLibrary(id) {
    if (typeof id !== 'string' || !libraryId.test(id)) throw new Error('Choose a library.');
    const folder = path.join(librariesRoot(), id);
    const files = await fs.readdir(folder).catch(() => []);
    const versions = files.flatMap((name) => /^v(\d{1,6})\.json$/.exec(name)?.[1] ?? []).map(Number).sort((a, b) => b - a);
    if (!versions.length) return null;
    const saved = JSON.parse(await readDocument(path.join(folder, `v${versions[0]}.json`)));
    if (saved.id !== id || !Array.isArray(saved.pack?.items)) throw new Error('This library is damaged. Publish it again.');
    return { ...saved, folder, unpublished: files.includes(unpublished) };
  }
  async function saveEdited(file, documentJson, next, location, id, revision) {
    const history = historyFor(file, documentJson.trimEnd());
    const result = await invoke(getBinary(), { action: 'restore', documentJson, snapshotJson: JSON.stringify(next), settle: true, expectedRevision: revision, includeDocumentJson: true });
    await saveDocument(file, result.documentJson, documentJson);
    histories.edited(history, result.documentJson);
    return view(result, id, history, location);
  }
  async function libraries(request, location, file) {
    const { action, id, revision } = request;
    const documentJson = await readDocument(file);
    const document = JSON.parse(documentJson);
    const ownId = libraryOf(file);
    if (action === 'libraries') {
      const names = (await fs.readdir(librariesRoot()).catch(() => [])).filter((name) => libraryId.test(name));
      // Libraries this design took items from are listed even when their files are gone.
      const used = Object.keys(document.extensions ?? {}).flatMap((key) => /^vibeforge\.library\.([\da-f]{12})$/.exec(key)?.[1] ?? []);
      const rows = [];
      for (const each of new Set([...names, ...used])) {
        const saved = await readLibrary(each).catch(() => null);
        const library = saved?.unpublished ? null : saved;
        if (saved?.unpublished && !used.includes(each)) continue;
        const installed = Object.fromEntries(Object.entries(installedOf(document, each)).map(([key, entry]) => [key, entry.version]));
        rows.push(library
          ? { id: each, name: library.name, version: library.version, created: library.created, description: library.description, own: each === ownId, items: library.pack.items.map(({ key, kind, name, id: item }) => ({ key, kind, name, id: item })), installed, updates: libraryChanges(document, each, library.pack).filter((change) => change.change === 'changed').length }
          : { id: each, name: document.extensions?.[`vibeforge.library.${each}`]?.name ?? 'Library', missing: true, ...(saved ? { unpublished: true } : {}), own: false, items: [], installed, updates: 0 });
      }
      return rows.sort((a, b) => a.name.localeCompare(b.name));
    }
    if (action === 'unpublish-library') {
      const library = await readLibrary(ownId);
      if (!library || library.unpublished) throw new Error('This design is not published.');
      await atomicJson(path.join(library.folder, unpublished), { at: new Date().toISOString() });
      return { id: ownId, name: library.name, version: library.version };
    }
    if (action === 'publish-review' || action === 'publish-library') {
      const last = await readLibrary(ownId);
      const previous = last?.unpublished ? null : last;
      const pack = packLibrary(document, ownId);
      const changes = publishChanges(pack, previous?.pack);
      if (action === 'publish-review') return { name: document.name, version: last?.version ?? 0, items: pack.items.length, changes, revision: document.revision };
      if (revision !== document.revision) throw new Error('This design changed. Review what is published again.');
      if (!pack.items.length) throw new Error('Create a component, a style or a variable collection first.');
      if (!changes.length) throw new Error('Nothing changed since the last version.');
      const folder = path.join(librariesRoot(), ownId);
      await fs.mkdir(path.join(folder, 'assets'), { recursive: true, mode: 0o700 });
      for (const sha256 of Object.keys(pack.assets)) {
        const image = await getImage(location, id, sha256);
        await fs.writeFile(path.join(folder, 'assets', sha256), Buffer.from(image.data, 'base64'), { mode: 0o600 });
      }
      const version = (last?.version ?? 0) + 1;
      const content = JSON.stringify({ id: ownId, name: document.name, version, created: new Date().toISOString(), description: label(request.description, '', 500), pack });
      if (Buffer.byteLength(content) > maxDocumentBytes) throw new Error('This library is larger than the current design file limit.');
      // A published version is written once and never replaced.
      await fs.writeFile(path.join(folder, `v${version}.json`), content, { mode: 0o400, flag: 'wx' });
      await fs.rm(path.join(folder, unpublished), { force: true });
      return { id: ownId, name: document.name, version };
    }
    const library = await readLibrary(request.libraryId);
    if (!library) throw new Error('This library is no longer on this computer. The items this design took from it keep working.');
    if (library.unpublished) throw new Error('This library was unpublished. The items this design took from it keep working.');
    if (library.id === ownId) throw new Error('This design publishes that library.');
    const changes = libraryChanges(document, library.id, library.pack);
    if (action === 'library-review') {
      const before = await invoke(getBinary(), { action: 'inspect', documentJson });
      const keys = changes.filter((change) => change.change === 'changed').map((change) => change.key);
      const after = await invoke(getBinary(), { action: 'restore', documentJson, snapshotJson: JSON.stringify(installItems(document, library, library.pack, keys)), settle: true, expectedRevision: document.revision });
      return { id: library.id, name: library.name, version: library.version, description: library.description, changes, before: before.scene.nodes, after: after.scene.nodes, revision: document.revision };
    }
    const keys = Array.isArray(request.keys) ? request.keys.filter((key) => library.pack.items.some((item) => item.key === key)) : [];
    if (!keys.length) throw new Error('Choose what to take from the library.');
    if (!Number.isSafeInteger(revision) || revision !== document.revision) throw new Error('This design changed. Try again.');
    if (action === 'library-update' && request.version !== library.version) throw new Error('A newer version was published. Review the update again.');
    if (writing.has(file)) throw new Error('This design is saving. Wait for the current edit to finish.');
    writing.add(file);
    try {
      const next = installItems(document, library, library.pack, keys);
      for (const sha256 of Object.keys(library.pack.assets)) {
        if (!next.assets?.[sha256] || document.assets?.[sha256]) continue;
        const bytes = await fs.readFile(path.join(library.folder, 'assets', sha256));
        if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error('An image of this library is damaged. Publish it again.');
        await putImage(location, id, bytes.toString('base64'));
      }
      return await saveEdited(file, documentJson, next, location, id, revision);
    } finally {
      writing.delete(file);
    }
  }
  async function restoreVersion(request, location, file) {
    const { id, revision } = request;
    if (!Number.isSafeInteger(revision) || revision < 0) throw new Error('Send an edit with a valid document revision.');
    const saved = await readVersion(file, request.version);
    if (writing.has(file)) throw new Error('This design is saving. Wait for the current edit to finish.');
    writing.add(file);
    try {
      const documentJson = await readDocument(file);
      const history = historyFor(file, documentJson.trimEnd());
      const result = await invoke(getBinary(), {
        action: 'restore', documentJson, snapshotJson: JSON.stringify(saved.document), expectedRevision: revision, includeDocumentJson: true,
      });
      // Keep the state being replaced, so a restore can itself be reverted from the version list.
      await saveVersion(file, `Before restoring “${saved.name}”`, true, documentJson);
      await saveDocument(file, result.documentJson, documentJson);
      histories.edited(history, result.documentJson);
      await renamed(location, id, result.document.name).catch(() => {});
      return view(result, id, history, location);
    } finally {
      writing.delete(file);
    }
  }

  /**
   * Track A (.fig import): save an imported document as a new design in the library or a project. Images are stored
   * first (content addressed, so a failed import leaves no half-written design); the document is validated by the
   * visual engine and written last, atomically.
   */
  async function importDocument(request, name, documentJson, images = []) {
    const target = request?.kind === 'file' ? { kind: 'library' } : locationOf({ location: request });
    const label = typeof name === 'string' ? name.trim().normalize('NFC') : '';
    if (!documentName.test(label)) throw new Error('The imported design needs a name of 1–64 letters, numbers, spaces, dashes or underscores.');
    const directory = await folderOf(target, true);
    const id = `${randomUUID()}--${label}.vfdesign.json`;
    for (const image of images) {
      const stored = await putImage(target, id, Buffer.from(image.bytes).toString('base64'));
      if (stored.sha256 !== image.sha256) throw new Error('An imported image changed while it was being saved.');
    }
    const result = await invoke(getBinary(), { action: 'inspect', documentJson, includeDocumentJson: true });
    const file = path.join(directory, id);
    await saveDocument(file, result.documentJson);
    await remember(target, id, label).catch(() => {});
    return view(result, id, historyFor(file, result.documentJson), target);
  }

  return {
    importDocument,
    async handle(request) {
      if (active < 4) active++;
      else if (waiting.length >= 500) return { error: 'The design workbench is busy. Try again in a moment.' };
      // A finished request hands its place to the one that waited longest.
      else await new Promise((resolve) => waiting.push(resolve));
      try {
        return { data: await run(request) };
      } catch (error) {
        const systemError = typeof error?.code === 'string';
        return { error: systemError || !(error instanceof Error) ? 'The project design file could not be accessed.' : error.message };
      } finally {
        const next = waiting.shift();
        if (next) next(); else active--;
      }
    },
  };
}

module.exports = { makeDesignWorkbench };
