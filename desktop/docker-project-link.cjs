// XWB-0001: links between a VibeForge project folder and Compose stacks, stored with the project in
// `.vibeforge/docker-stacks.json` so they survive reopening, moving or cloning the folder. A link names the exact
// target (VibeForge context id, Compose file relative to the project, Compose project name); nothing is inferred
// from matching container or stack names, and opening a link never changes the CLI's global Docker context.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const version = 1;
const relativeName = '.vibeforge/docker-stacks.json';
const contextPattern = /^(?:@?[A-Za-z0-9][A-Za-z0-9_.+-]{0,127}|vps:[0-9a-f-]{36})$/;
const composeProjectPattern = /^[a-z0-9][a-z0-9_-]{0,62}$/;

function projectRoot(folder) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Error('Open a project folder first.');
  const root = path.normalize(folder);
  let stat;
  try { stat = fs.statSync(root); } catch { throw new Error(`The project folder ${root} does not exist.`); }
  if (!stat.isDirectory()) throw new Error(`${root} is not a folder.`);
  return root;
}

/** Upgrades older or version-less files; unknown future versions are refused rather than rewritten. */
function migrate(data) {
  if (Array.isArray(data)) data = { stacks: data };
  if (!data || typeof data !== 'object') throw new Error('not an object');
  if (data.version !== undefined && data.version > version) throw new Error(`written by a newer VibeForge (version ${data.version})`);
  const stacks = (Array.isArray(data.stacks) ? data.stacks : []).flatMap((entry) => {
    const file = typeof entry?.file === 'string' ? entry.file.replace(/\\/g, '/') : '';
    const context = typeof entry?.context === 'string' ? entry.context : '';
    const composeProject = typeof entry?.composeProject === 'string' ? entry.composeProject : typeof entry?.project === 'string' ? entry.project : '';
    if (!file || file.startsWith('/') || file.split('/').includes('..') || !contextPattern.test(context) || !composeProjectPattern.test(composeProject)) return [];
    return [{
      id: typeof entry.id === 'string' && /^[0-9a-f-]{36}$/.test(entry.id) ? entry.id : randomUUID(),
      projectId: typeof entry.projectId === 'string' && entry.projectId ? entry.projectId : null,
      file, composeProject, context,
      linkedAt: typeof entry.linkedAt === 'string' ? entry.linkedAt : null,
    }];
  });
  return { version, stacks };
}

function readFile(root) {
  const file = path.join(root, relativeName);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return { version, stacks: [] };
    throw error;
  }
  try { return migrate(JSON.parse(text)); } catch (error) {
    throw new Error(`${relativeName} in this project cannot be read (${error.message}). Fix or remove it; VibeForge does not overwrite it.`);
  }
}

function writeFile(root, data) {
  const file = path.join(root, relativeName);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o644 });
  fs.renameSync(temp, file);
}

/** The linked stacks of a project folder, each with whether its Compose file still exists there. */
function listLinks(folder) {
  const root = projectRoot(folder);
  const data = readFile(root);
  return {
    folder: root, file: relativeName,
    stacks: data.stacks.map((entry) => ({ ...entry, absoluteFile: path.join(root, ...entry.file.split('/')), fileExists: fs.existsSync(path.join(root, ...entry.file.split('/'))) })),
  };
}

function linkStack(folder, { file, composeProject, context, projectId }) {
  const root = projectRoot(folder);
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('Choose a Compose file.');
  const relative = path.relative(root, path.normalize(file));
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Only a Compose file inside the project folder can be linked to the project.');
  if (!fs.existsSync(file)) throw new Error(`${relative} does not exist.`);
  if (typeof context !== 'string' || !contextPattern.test(context)) throw new Error('Choose a valid Docker context.');
  if (typeof composeProject !== 'string' || !composeProjectPattern.test(composeProject)) throw new Error('The Compose project needs a valid name (validate the file first).');
  const data = readFile(root);
  const posix = relative.split(path.sep).join('/');
  const existing = data.stacks.find((entry) => entry.file === posix && entry.context === context);
  const entry = { id: existing?.id ?? randomUUID(), projectId: typeof projectId === 'string' && projectId ? projectId : existing?.projectId ?? null, file: posix, composeProject, context, linkedAt: new Date().toISOString() };
  writeFile(root, { version, stacks: [...data.stacks.filter((item) => item.id !== entry.id), entry] });
  return entry;
}

function unlinkStack(folder, id) {
  const root = projectRoot(folder);
  const data = readFile(root);
  if (!data.stacks.some((entry) => entry.id === id)) throw new Error('That link is no longer in this project.');
  writeFile(root, { version, stacks: data.stacks.filter((entry) => entry.id !== id) });
  return { removed: id };
}

module.exports = { listLinks, linkStack, unlinkStack, migrate, relativeName };
