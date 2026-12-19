// Standing rule: no test may reach an OS credential store (Keychain, Credential Manager, libsecret), an SSH agent, or
// the user's real docker/ssh/git configuration. `isolateCredentials()` rewrites an environment so none is reachable;
// `assertCredentialIsolation()` fails fast when one still is. Use both before starting fixtures or Electron.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import path from 'node:path';

const helperPattern = /^(?:docker-credential-|git-credential-(?!cache$|store$))/;
const realDockerConfig = path.join(os.homedir(), '.docker');

function helpersIn(folder) {
  try { return readdirSync(folder).filter((name) => helperPattern.test(name)); } catch { return []; }
}

function which(name, folders) {
  // Windows Docker Desktop ships both a POSIX wrapper named `docker` and the
  // real `docker.exe`. A Node child process resolves PATHEXT entries, not the
  // extensionless shell wrapper, so prefer the executable when building the
  // isolated shim.
  const names = process.platform === 'win32' && !path.extname(name)
    ? [`${name}.exe`, `${name}.cmd`, name]
    : [name];
  for (const folder of folders) {
    for (const candidate of names) {
      const file = path.join(folder, candidate);
      if (existsSync(file)) return file;
    }
  }
  return null;
}

/**
 * Returns `{ env, cleanup }`: a copy of `base` without credential helpers on PATH (tools the tests need, such as
 * docker, are linked into a private folder first), without SSH agent variables, and with git's global and system
 * config disabled. `dockerConfig` must be a throwaway folder; the user's ~/.docker is refused.
 * `keepAll` links every other tool of the removed folders (for real-tool probes such as Setup), each only where it was
 * the first match on the original PATH, so tool resolution is unchanged except for the credential helpers.
 */
export function isolateCredentials(base = process.env, { dockerConfig, keep = ['docker'], keepAll = false } = {}) {
  const folders = String(base.PATH ?? base.Path ?? '').split(path.delimiter).filter(Boolean);
  const shim = mkdtempSync(path.join(os.tmpdir(), 'vf-cred-guard-'));
  for (const name of keep) {
    const found = which(name, folders);
    if (found && !helperPattern.test(path.basename(found))) symlinkSync(found, path.join(shim, path.basename(found)));
  }
  if (keepAll) {
    for (const folder of folders.filter((entry) => helpersIn(entry).length > 0)) {
      let names = [];
      try { names = readdirSync(folder); } catch { /* unreadable folder */ }
      for (const name of names) {
        if (helperPattern.test(name) || existsSync(path.join(shim, name)) || which(name, folders) !== path.join(folder, name)) continue;
        symlinkSync(path.join(folder, name), path.join(shim, name));
      }
    }
  }
  const env = { ...base, PATH: [shim, ...folders.filter((folder) => helpersIn(folder).length === 0)].join(path.delimiter) };
  for (const key of ['SSH_AUTH_SOCK', 'SSH_AGENT_PID', 'SSH_ASKPASS', 'GIT_ASKPASS', 'DOCKER_HOST', 'DOCKER_CONTEXT']) delete env[key];
  Object.assign(env, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', VIBEFORGE_DOCKER_CREDS_STORE: 'none' });
  // Secrets VibeForge stores are encrypted with a per-run key instead of the OS-held safeStorage key.
  if (!/^[0-9a-f]{64}$/i.test(env.VIBEFORGE_E2E_SECRET_KEY ?? '')) env.VIBEFORGE_E2E_SECRET_KEY = randomBytes(32).toString('hex');
  // Without a fixture config, an empty throwaway one keeps the CLI away from ~/.docker.
  env.DOCKER_CONFIG = dockerConfig ?? path.join(shim, 'docker-config');
  return { env, cleanup: () => rmSync(shim, { recursive: true, force: true }) };
}

/** Throws with every violation found in `env` (defaults to this process). */
export function assertCredentialIsolation(env = process.env) {
  const problems = [];
  for (const folder of String(env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    const helpers = helpersIn(folder);
    if (helpers.length) problems.push(`credential helper on PATH: ${path.join(folder, helpers[0])}`);
  }
  if (env.SSH_AUTH_SOCK) problems.push('SSH_AUTH_SOCK is set (an SSH agent is reachable)');
  if (!env.DOCKER_CONFIG) problems.push('DOCKER_CONFIG is not set, so the CLI would read ~/.docker');
  else if (path.resolve(env.DOCKER_CONFIG) === realDockerConfig) problems.push('DOCKER_CONFIG points at the real ~/.docker');
  else {
    const config = (() => { try { return JSON.parse(readFileSync(path.join(env.DOCKER_CONFIG, 'config.json'), 'utf8')); } catch { return {}; } })();
    if (config.credsStore || config.credHelpers) problems.push('the test Docker config names a credential store or helper');
  }
  if (env.GIT_CONFIG_GLOBAL !== '/dev/null' || env.GIT_CONFIG_NOSYSTEM !== '1') problems.push('git global/system config is not disabled');
  if (env.VIBEFORGE_DOCKER_CREDS_STORE !== 'none') problems.push('VIBEFORGE_DOCKER_CREDS_STORE is not none');
  if (!/^[0-9a-f]{64}$/i.test(env.VIBEFORGE_E2E_SECRET_KEY ?? '') && env.VIBEFORGE_DISABLE_OS_SECRET_STORE !== '1') problems.push('no VIBEFORGE_E2E_SECRET_KEY, so Electron safeStorage (the OS keychain) would encrypt stored secrets');
  if (problems.length) throw new Error(`Credential isolation failed:\n- ${problems.join('\n- ')}`);
}

/** Applies isolation to this process (for scripts that launch Electron, which inherits it) and asserts it. */
export function isolateThisProcess(options) {
  const { env, cleanup } = isolateCredentials(process.env, options);
  for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
  Object.assign(process.env, env);
  assertCredentialIsolation(process.env);
  return cleanup;
}
