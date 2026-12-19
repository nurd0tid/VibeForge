// DK-CTX-0005: where the Next server's SSH tunnel (src/lib/remote/docker-ssh.ts) exposes a VPS's Docker engine.
// The Docker Workbench resolves the context `vps:<profile id>` to this socket and checks it before using it.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const vpsContext = /^vps:([0-9a-f-]{36})$/i;

function dockerSshSocket(vpsId, platform = process.platform, uid = process.getuid?.() ?? 0) {
  if (!/^[0-9a-f-]{36}$/i.test(vpsId)) throw new Error('Select a saved VPS.');
  return platform === 'win32' ? `\\\\.\\pipe\\vibeforge-docker-ssh-${vpsId}` : `/tmp/vf-dssh-${uid}/${vpsId}.sock`;
}

/** The endpoint for an open tunnel, or an explanation. Refuses a socket folder this user does not own privately. */
function vpsEndpoint(context, platform = process.platform) {
  const id = vpsContext.exec(context)?.[1];
  if (!id) return null;
  const socket = dockerSshSocket(id.toLowerCase(), platform);
  if (platform === 'win32') {
    if (!fs.existsSync(socket)) throw new Error('Connect to this VPS Docker engine first.');
    return { endpoint: `npipe:////./pipe/vibeforge-docker-ssh-${id.toLowerCase()}`, vpsId: id.toLowerCase() };
  }
  let folder;
  let entry;
  try { folder = fs.lstatSync(path.dirname(socket)); entry = fs.lstatSync(socket); } catch { throw new Error('Connect to this VPS Docker engine first.'); }
  if (!folder.isDirectory() || folder.uid !== process.getuid?.() || (folder.mode & 0o077) !== 0 || !entry.isSocket() || entry.uid !== process.getuid?.()) {
    throw new Error(`${path.dirname(socket)} is not a private folder of this user; VibeForge will not use it.`);
  }
  return { endpoint: `unix://${socket}`, vpsId: id.toLowerCase() };
}

/** Open tunnels, as Docker Workbench targets. */
function listVpsTargets(platform = process.platform) {
  if (platform === 'win32') {
    let names = [];
    try { names = fs.readdirSync(os.tmpdir()); } catch { return []; }
    return names.filter((name) => /^vibeforge-docker-ssh-[0-9a-f-]{36}\.json$/i.test(name)).flatMap((name) => {
      const context = `vps:${name.slice('vibeforge-docker-ssh-'.length, -'.json'.length)}`;
      try { return [{ context, ...vpsEndpoint(context, platform) }]; } catch { return []; }
    });
  }
  const folder = path.dirname(dockerSshSocket('00000000-0000-0000-0000-000000000000', platform));
  let names = [];
  try { names = fs.readdirSync(folder); } catch { return []; }
  return names.filter((name) => /^[0-9a-f-]{36}\.sock$/.test(name)).flatMap((name) => {
    const context = `vps:${name.slice(0, -5)}`;
    try { return [{ context, ...vpsEndpoint(context, platform) }]; } catch { return []; }
  });
}

module.exports = { dockerSshSocket, vpsEndpoint, listVpsTargets, vpsContext };
