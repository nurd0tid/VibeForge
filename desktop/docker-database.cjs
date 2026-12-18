// XWB-0002: turn a PostgreSQL or MySQL/MariaDB container into a Database Workbench connection draft.
// Reads `docker container inspect` (image, published ports, environment) and never connects to anything itself.
// The password is taken from the container's own environment only; callers show it masked and save it through the
// normal connection-profile API after the user confirms.

const engines = [
  { engine: 'postgres', port: 5432, image: /(^|\/)(postgres|postgresql|postgis|timescaledb(-ha)?|pgvector|supabase\/postgres)(:|@|$)/i, env: /^POSTGRES_PASSWORD$/ },
  { engine: 'mysql', port: 3306, image: /(^|\/)(mysql|mariadb|percona(-server)?|mysql-server)(:|@|$)/i, env: /^(MYSQL|MARIADB)_(ROOT_)?PASSWORD$|^(MYSQL|MARIADB)_ALLOW_EMPTY(_ROOT)?_PASSWORD$/ },
];

const local = new Set(['', '0.0.0.0', '::', '127.0.0.1', '::1', 'localhost']);

function envMap(list) {
  const map = new Map();
  for (const entry of Array.isArray(list) ? list : []) {
    if (typeof entry !== 'string') continue;
    const at = entry.indexOf('=');
    if (at > 0) map.set(entry.slice(0, at), entry.slice(at + 1));
  }
  return map;
}

/** Host name the published port is reachable on, from the Docker endpoint the context uses. */
function hostFor(endpoint, hostIp) {
  if (/^(unix|npipe):\/\//.test(endpoint)) return local.has(hostIp) ? '127.0.0.1' : hostIp;
  if (endpoint.startsWith('tcp://')) {
    const host = new URL(endpoint.replace(/^tcp:/, 'http:')).hostname;
    return local.has(hostIp) ? host : hostIp;
  }
  return null; // ssh:// and others: the port is published on the remote host.
}

function databaseCandidate(container, endpoint, { vpsId } = {}) {
  const image = String(container?.Config?.Image ?? '');
  const env = envMap(container?.Config?.Env);
  const kind = engines.find((entry) => entry.image.test(image)) ?? engines.find((entry) => [...env.keys()].some((key) => entry.env.test(key)));
  const name = String(container?.Name ?? '').replace(/^\//, '');
  if (!kind) throw new Error(`${name || 'This container'} does not look like a PostgreSQL or MySQL server (image ${image || 'unknown'}).`);
  const ports = container?.NetworkSettings?.Ports ?? {};
  const bindings = (ports[`${kind.port}/tcp`] ?? []).filter((binding) => binding && binding.HostPort);
  const labels = container?.Config?.Labels ?? {};
  const compose = labels['com.docker.compose.project'] ? { project: labels['com.docker.compose.project'], service: labels['com.docker.compose.service'] ?? null } : null;
  if (container?.State?.Running === false) throw new Error(`Start ${name} first; it is ${container?.State?.Status ?? 'not running'}.`);
  if (!bindings.length) {
    throw new Error(container?.HostConfig?.NetworkMode === 'host'
      ? `${name} uses the host network; add a connection to port ${kind.port} on the Docker host instead.`
      : `${name} does not publish port ${kind.port}. Publish it (for example -p 127.0.0.1:${kind.port}:${kind.port}) to reach it from the Database Workbench.`);
  }
  const binding = bindings.find((entry) => entry.HostIp === '127.0.0.1') ?? bindings.find((entry) => local.has(entry.HostIp ?? '')) ?? bindings[0];
  // On a VPS engine the port is published on the server: connect through that VPS as an SSH tunnel.
  const host = vpsId ? (local.has(binding.HostIp ?? '') ? '127.0.0.1' : binding.HostIp) : hostFor(endpoint, binding.HostIp ?? '');
  if (!host) throw new Error(`${name} runs on a remote Docker host over SSH. Add a database connection that uses that server's VPS profile as an SSH tunnel to port ${binding.HostPort}.`);

  let username;
  let passwordKey = null;
  let database;
  if (kind.engine === 'postgres') {
    username = env.get('POSTGRES_USER') || 'postgres';
    passwordKey = env.has('POSTGRES_PASSWORD') ? 'POSTGRES_PASSWORD' : null;
    database = env.get('POSTGRES_DB') || username;
  } else {
    const prefix = env.has('MARIADB_USER') || env.has('MARIADB_ROOT_PASSWORD') || env.has('MARIADB_PASSWORD') ? 'MARIADB' : 'MYSQL';
    if (env.get(`${prefix}_USER`) && env.has(`${prefix}_PASSWORD`)) { username = env.get(`${prefix}_USER`); passwordKey = `${prefix}_PASSWORD`; }
    else { username = 'root'; passwordKey = env.has(`${prefix}_ROOT_PASSWORD`) ? `${prefix}_ROOT_PASSWORD` : null; }
    database = env.get(`${prefix}_DATABASE`) || '';
  }
  const fileKey = [...env.keys()].find((key) => /_PASSWORD_FILE$/.test(key));
  const emptyAllowed = [...env.keys()].some((key) => /ALLOW_EMPTY(_ROOT)?_PASSWORD$/.test(key) && /^(1|yes|true)$/i.test(env.get(key)));
  return {
    engine: kind.engine, host, port: Number(binding.HostPort), username, database, ...(vpsId ? { vpsId } : {}),
    password: passwordKey ? env.get(passwordKey) : '',
    passwordSource: passwordKey ?? (emptyAllowed ? 'empty password allowed by the image' : fileKey ? `${fileKey} (secret file; enter the password)` : 'not set in the environment; enter it'),
    passwordKnown: Boolean(passwordKey) || emptyAllowed,
    container: { id: String(container?.Id ?? ''), name, image }, compose,
    suggestedName: compose?.service ? `${compose.project} · ${compose.service}` : name,
  };
}

module.exports = { databaseCandidate };
