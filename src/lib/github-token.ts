import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { isSealed, open, sealFor, secretBoxAvailable, writePrivateFile } from './secret-box.ts';

/** The isolated test server never reads the account's own token: it uses a file in its throwaway data folder. */
const isolatedData = process.env.VIBEFORGE_E2E_ISOLATED === '1' ? process.env.VIBEFORGE_DATA_DIR || path.join(os.tmpdir(), 'vibeforge-no-github') : '';
export const tokenFile = isolatedData ? path.join(isolatedData, 'github.json') : path.join(os.homedir(), '.vibeforge', 'github.json');

export async function readGithubToken() {
  try {
    const parsed = JSON.parse(await fs.readFile(tokenFile, 'utf8')) as { token?: unknown };
    if (typeof parsed.token !== 'string') return '';
    const token = open(parsed.token) ?? '';
    // P0-SEC-0002: a token saved before encryption is rewritten sealed.
    if (token && !isSealed(parsed.token) && secretBoxAvailable()) await writeGithubToken(token);
    return token;
  } catch {
    return '';
  }
}

export async function writeGithubToken(token: string) {
  writePrivateFile(tokenFile, JSON.stringify({ token: sealFor(tokenFile)(token) }));
}

export async function clearGithubToken() {
  await fs.rm(tokenFile, { force: true });
}
