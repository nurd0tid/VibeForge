'use strict';
// The environment values a build or run gets with --dart-define-from-file. Values come from the Builder app on disk;
// private ones from a file that belongs to this computer, which git ignores and no answer to the page contains.
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const folder = path.join('.vibeforge', 'builder');
const privateName = 'private-values.json';
const valueName = /^[a-z][A-Za-z0-9]{0,63}$/;
const environmentId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

async function ownFolder(root) {
  let at = root;
  for (const part of folder.split(path.sep)) {
    at = path.join(at, part);
    const info = await fs.lstat(at).catch((error) => { if (error.code === 'ENOENT') return null; throw error; });
    if (!info) return null;
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`${path.relative(root, at)} must be a regular folder.`);
  }
  return at;
}
async function readJson(file, limit) {
  const info = await fs.lstat(file).catch((error) => { if (error.code === 'ENOENT') return null; throw error; });
  if (!info) return undefined;
  if (!info.isFile() || info.size > limit) throw new Error(`${path.basename(file)} cannot be read.`);
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { throw new Error(`${path.basename(file)} is damaged. It was left as it is.`); }
}
async function writePrivately(file, value) {
  const temp = path.join(path.dirname(file), `.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temp, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
    await fs.rename(temp, file);
  } finally { await fs.rm(temp, { force: true }); }
}
/** Files here that git must not take along. */
async function ignorePrivate(at) {
  const file = path.join(at, '.gitignore');
  const text = await fs.readFile(file, 'utf8').catch((error) => { if (error.code === 'ENOENT') return ''; throw error; });
  const missing = [privateName, '*.defines.json', '.*.tmp'].filter((line) => !text.split(/\r?\n/).includes(line));
  if (missing.length) await fs.writeFile(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);
}
const privateValues = async (at) => {
  const value = await readJson(path.join(at, privateName), 1024 * 1024) ?? {};
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
};

/** Set or clear one private value, or follow renamed ones; returns which values each environment has, never the values. */
async function changePrivate(root, { set, renames } = {}) {
  const at = await ownFolder(root);
  if (!at) throw new Error('This project has no Builder app yet.');
  const all = await privateValues(at);
  if (set) {
    if (!environmentId.test(set.environment) || !valueName.test(set.name) || (set.value !== null && (typeof set.value !== 'string' || set.value.length > 4096 || /[\r\n]/.test(set.value)))) throw new Error('A private value is one line of at most 4096 characters.');
    const own = { ...(Object.hasOwn(all, set.environment) ? all[set.environment] : {}) };
    if (set.value) own[set.name] = set.value; else delete own[set.name];
    all[set.environment] = own;
  }
  const moves = Object.entries(renames ?? {}).filter(([from, to]) => from !== to && valueName.test(from) && valueName.test(to));
  if (moves.length) for (const own of Object.values(all)) {
    const taken = moves.filter(([from]) => own[from] !== undefined).map(([from, to]) => [to, own[from]]);
    for (const [from] of moves) delete own[from];
    Object.assign(own, Object.fromEntries(taken));
  }
  if (set || moves.length) { await ignorePrivate(at); await writePrivately(path.join(at, privateName), all); }
  return Object.fromEntries(Object.entries(all).map(([id, values]) => [id, Object.keys(values ?? {})]));
}

/**
 * Write the values for one environment, readable by this user only, and return its file and name; undefined when the app
 * has no environments. A run takes only the private values, since the generated Dart already has the others and follows
 * changes to them with a hot restart.
 */
async function environmentDefines(root, { id, privateOnly = false } = {}) {
  const at = await ownFolder(root);
  const app = at && await readJson(path.join(at, 'app.vfapp.json'), 4 * 1024 * 1024);
  const list = Array.isArray(app?.environments) ? app.environments : [];
  if (!list.length) {
    if (id) throw new Error('The app has no environments any more. Save it and try again.');
    return undefined;
  }
  const chosen = list.find((entry) => entry?.id === (id ?? app.activeEnvironment));
  if (!chosen) throw new Error('This environment is no longer in the app.');
  const own = (await privateValues(at))[chosen.id] ?? {};
  const values = privateOnly ? {} : { VF_ENVIRONMENT: String(chosen.name) };
  const missing = [];
  for (const variable of app.environmentVariables ?? []) {
    if (!valueName.test(variable?.name)) continue;
    if (variable.private && own[variable.name] === undefined) { missing.push(variable.name); continue; }
    if (variable.private || !privateOnly) values[`VF_${variable.name}`] = String(variable.private ? own[variable.name] : chosen.values?.[variable.name] ?? '');
  }
  if (!Object.keys(values).length) return undefined;
  await ignorePrivate(at);
  const name = `${privateOnly ? 'run' : 'build'}.defines.json`;
  await writePrivately(path.join(at, name), values);
  return { file: path.join(at, name), name: String(chosen.name), missing, remove: () => fs.rm(path.join(at, name), { force: true }) };
}

module.exports = { changePrivate, environmentDefines };
