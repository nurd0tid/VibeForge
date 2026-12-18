'use strict';
// Versions and branches of a Builder app, as files under .vibeforge/builder. The app file always holds the branch being
// edited; the other branches keep their app in their own file. Nothing here touches the generated Dart: the next
// generation merges it with hand edits as usual.
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const maxVersions = 200;
const maxBranches = 50;
const maxFileBytes = 64 * 1024 * 1024;
const versionFolder = '.vibeforge/builder/versions';
const branchFolder = '.vibeforge/builder/branches';
const versionFile = /^(\d{13}-[0-9a-f]{8})\.json$/;
const branchId = /^(?:main|[0-9a-f-]{36})$/;
const main = { id: 'main', name: 'Main' };

const cleanName = (value, what) => {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!name || name.length > 80) throw new Error(`Give the ${what} a name of 1 to 80 characters.`);
  return name;
};
/** The same app gives the same digest at any revision. */
const digest = (document) => createHash('sha256').update(JSON.stringify({ ...document, revision: 0 })).digest('hex');

function makeFlutterVersions({ safePath, readText, writeAtomic }) {
  const write = async (root, relative, content) => writeAtomic((await safePath(root, relative, true)).file, content);
  const read = async (root, relative, what) => {
    const { file, missing } = await safePath(root, relative, false);
    const text = missing ? undefined : await readText(file, maxFileBytes);
    if (text === undefined) return undefined;
    try { return JSON.parse(text); } catch { throw new Error(`${what} is damaged. Its file was left as it is.`); }
  };

  // --- Versions: a line of details, then the app, so a list reads only the first line of each file.
  async function names(root) {
    const { file, missing } = await safePath(root, `${versionFolder}/x`, false);
    const list = missing ? [] : await fs.readdir(path.dirname(file)).catch((error) => { if (error.code === 'ENOENT') return []; throw error; });
    return list.filter((name) => versionFile.test(name)).sort().reverse();
  }
  async function details(root, name) {
    const { file } = await safePath(root, `${versionFolder}/${name}`, false);
    const info = await fs.lstat(file);
    if (!info.isFile()) return null;
    const handle = await fs.open(file, 'r');
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(256 * 1024), 0, 256 * 1024, 0);
      const end = buffer.subarray(0, bytesRead).indexOf(10);
      const meta = JSON.parse(buffer.toString('utf8', 0, end < 0 ? bytesRead : end));
      return { id: versionFile.exec(name)[1], name: String(meta.name), auto: meta.auto === true, created: Number(meta.created), branch: String(meta.branch ?? 'Main'), pages: Number(meta.pages), widgets: Number(meta.widgets), ...(meta.merge && { merge: meta.merge }) };
    } catch { return { id: versionFile.exec(name)[1], name: 'Damaged version', auto: false, created: Number(name.slice(0, 13)), branch: '', damaged: true }; } finally { await handle.close(); }
  }
  async function saveVersion(root, document, { name, auto = false, merge }) {
    const existing = await names(root);
    // Automatic versions make room; a version somebody named is never removed for them.
    const all = existing.length >= maxVersions ? await Promise.all(existing.map((entry) => details(root, entry))) : [];
    const extra = existing.length - maxVersions + 1;
    if (extra > 0) {
      const removable = existing.filter((_, index) => all[index]?.auto).reverse().slice(0, extra);
      if (removable.length < extra) throw new Error(`An app keeps at most ${maxVersions} versions. Delete one first.`);
      for (const entry of removable) await fs.rm((await safePath(root, `${versionFolder}/${entry}`, false)).file, { force: true });
    }
    const created = Math.max(Date.now(), Number(existing[0]?.slice(0, 13) ?? 0) + 1);
    const id = `${created}-${randomUUID().slice(0, 8)}`;
    const meta = { name, auto, created, branch: (await current(root)).name, pages: document.pages?.length, widgets: Object.keys(document.widgets ?? {}).length, ...(merge && { merge }) };
    await write(root, `${versionFolder}/${id}.json`, `${JSON.stringify(meta)}\n${JSON.stringify(document)}`);
    return id;
  }
  async function readVersion(root, id) {
    if (typeof id !== 'string' || !versionFile.test(`${id}.json`)) throw new Error('Choose a saved version.');
    const { file, missing } = await safePath(root, `${versionFolder}/${id}.json`, false);
    const text = missing ? undefined : await readText(file, maxFileBytes);
    if (text === undefined) throw new Error('This version no longer exists.');
    const end = text.indexOf('\n');
    try {
      return { name: String(JSON.parse(text.slice(0, end)).name), document: JSON.parse(text.slice(end + 1)) };
    } catch { throw new Error('This version is damaged. Its file was left as it is.'); }
  }
  async function deleteVersion(root, id) {
    if (typeof id !== 'string' || !versionFile.test(`${id}.json`)) throw new Error('Choose a saved version.');
    await fs.rm((await safePath(root, `${versionFolder}/${id}.json`, false)).file, { force: true });
  }

  // --- Branches: an index, and a file per branch with the app it started from and, while another is edited, its own app.
  const indexFile = `${branchFolder}/index.json`;
  async function index(root) {
    const value = await read(root, indexFile, 'The list of branches') ?? { current: 'main', branches: [] };
    const valid = Array.isArray(value.branches) && value.branches.every((entry) => entry && branchId.test(entry.id) && entry.id !== 'main' && typeof entry.name === 'string' && branchId.test(entry.from))
      && (value.current === 'main' || value.branches.some((entry) => entry.id === value.current));
    if (!valid) throw new Error('The list of branches is damaged. Its file was left as it is.');
    return value;
  }
  /** The index, after finishing or taking back a switch that was interrupted before the app file was written. */
  async function settled(root, document) {
    const value = await index(root);
    if (!value.switching) return value;
    const { from, sha256 } = value.switching;
    delete value.switching;
    if (digest(document) !== sha256) value.current = from;
    await write(root, indexFile, JSON.stringify(value));
    return value;
  }
  const find = (value, id) => (id === 'main' ? main : value.branches.find((entry) => entry.id === id)) ?? (() => { throw new Error('This branch no longer exists.'); })();
  const current = async (root) => { const value = await index(root); return find(value, value.current); };
  const branch = async (root, id) => await read(root, `${branchFolder}/${id}.json`, 'This branch') ?? {};
  const store = (root, id, value) => write(root, `${branchFolder}/${id}.json`, JSON.stringify(value));

  async function list(root, document) {
    const value = await settled(root, document);
    return {
      versions: (await Promise.all((await names(root)).map((name) => details(root, name)))).filter(Boolean),
      current: value.current,
      branches: [main, ...value.branches].map(({ id, name, from, created }) => ({ id, name, ...(from && { from }), ...(created && { created }) })),
    };
  }
  /** A branch starts as the app is now, and the app file becomes that branch. */
  async function createBranch(root, document, name) {
    const value = await settled(root, document);
    const title = cleanName(name, 'branch');
    if (value.branches.length >= maxBranches) throw new Error(`An app can have at most ${maxBranches} branches. Delete one first.`);
    if ([main, ...value.branches].some((entry) => entry.name.toLowerCase() === title.toLowerCase())) throw new Error(`There is already a branch named ${title}.`);
    const id = randomUUID();
    await store(root, value.current, { ...await branch(root, value.current), document });
    await store(root, id, { base: document });
    value.branches.push({ id, name: title, from: value.current, created: Date.now() });
    value.current = id;
    await write(root, indexFile, JSON.stringify(value));
    return id;
  }
  /** Park the app being edited and return the other branch's app; `finish` runs after the app file was written. */
  async function switchBranch(root, document, id) {
    const value = await settled(root, document);
    find(value, id);
    if (id === value.current) throw new Error('This branch is already open.');
    const { document: next } = await branch(root, id);
    if (!next) throw new Error('The app of this branch is missing.');
    const from = value.current;
    await store(root, from, { ...await branch(root, from), document });
    value.current = id;
    value.switching = { from, sha256: digest(next) };
    await write(root, indexFile, JSON.stringify(value));
    return { document: next, finish: async () => { delete value.switching; await write(root, indexFile, JSON.stringify(value)); } };
  }
  async function deleteBranch(root, document, id) {
    const value = await settled(root, document);
    const entry = find(value, id);
    if (id === 'main') throw new Error('The main branch cannot be deleted.');
    if (id === value.current) throw new Error('Open another branch before deleting this one.');
    const child = value.branches.find((other) => other.from === id);
    if (child) throw new Error(`${child.name} was made from ${entry.name}. Merge or delete ${child.name} first.`);
    const { document: last } = await branch(root, id);
    // The branch's work stays available as a version.
    if (last) await saveVersion(root, last, { name: `Deleted branch ${entry.name}`, auto: true });
    value.branches = value.branches.filter((other) => other !== entry);
    await write(root, indexFile, JSON.stringify(value));
    await fs.rm((await safePath(root, `${branchFolder}/${id}.json`, false)).file, { force: true });
  }
  /** The branch that records the common version of two branches: the one made from the other. */
  const link = (value, id) => {
    const [own, other] = [find(value, value.current), find(value, id)];
    if (other.from === own.id) return other.id;
    if (own.from === other.id) return own.id;
    throw new Error(`${other.name} and ${own.name} were not made from each other. Merge through the branch between them.`);
  };
  /** What a merge of another branch into this one compares: their last common version and the other branch's app. */
  async function mergeSource(root, document, id) {
    const value = await settled(root, document);
    if (id === value.current) throw new Error('Choose another branch to merge.');
    const { base } = await branch(root, link(value, id));
    const { document: theirs } = await branch(root, id);
    if (!base || !theirs) throw new Error('The branch has no saved app to merge.');
    return { base, theirs, theirsDigest: digest(theirs), name: find(value, id).name };
  }
  /** After a merge was saved, the merged branch's app is the new common version. The old one returns with `follow`. */
  async function merged(root, id, before, after) {
    const value = await index(root);
    const holder = link(value, id);
    const own = await branch(root, holder);
    const { document: theirs } = id === holder ? own : await branch(root, id);
    const record = { into: value.current, before: digest(before), after: digest(after), was: own.base, base: theirs };
    await store(root, holder, { ...own, base: theirs, merges: [...(own.merges ?? []), record].slice(-5) });
  }
  /** Undo, redo or a restored version may take a merge back or bring it again; the common version follows. */
  async function follow(root, document) {
    const value = await index(root);
    if (!value.branches.length) return;
    const now = digest(document);
    for (const { id } of value.branches) {
      const own = await branch(root, id);
      const record = (own.merges ?? []).findLast((entry) => entry.into === value.current && (entry.before === now || entry.after === now));
      if (!record) continue;
      const base = record.before === now ? record.was : record.base;
      if (digest(base) !== digest(own.base)) await store(root, id, { ...own, base });
    }
  }
  return { list, saveVersion, readVersion, deleteVersion, createBranch, switchBranch, deleteBranch, mergeSource, merged, follow, cleanName, current };
}

module.exports = { makeFlutterVersions };
