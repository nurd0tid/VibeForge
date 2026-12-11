import fs from 'fs/promises';
import os from 'os';
import path from 'path';

const tokenFile = path.join(os.homedir(), '.vibeforge', 'github.json');

export async function readGithubToken() {
  try {
    const parsed = JSON.parse(await fs.readFile(tokenFile, 'utf8')) as { token?: unknown };
    return typeof parsed.token === 'string' ? parsed.token : '';
  } catch {
    return '';
  }
}

export async function writeGithubToken(token: string) {
  await fs.mkdir(path.dirname(tokenFile), { recursive: true });
  await fs.writeFile(tokenFile, JSON.stringify({ token }), { mode: 0o600 });
}

export async function clearGithubToken() {
  await fs.rm(tokenFile, { force: true });
}
