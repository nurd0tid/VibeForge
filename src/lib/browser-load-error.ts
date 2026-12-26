/** Plain-language reasons for a page the Workspace browser could not open, from Chromium network error codes. */
export interface BrowserLoadError { title: string; detail: string }

const local = (url: string) => {
  try { return /^(localhost|.*\.localhost|127(?:\.\d+){3}|\[::1\])$/i.test(new URL(url).hostname); } catch { return false; }
};
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return url; } };
const localFilePath = (url: string) => {
  try {
    const path = decodeURIComponent(new URL(url).pathname);
    return path.replace(/^\/([a-z]:\/)/i, '$1').replaceAll('/', '\\');
  } catch { return url; }
};

/** Returns null for an aborted load (-3), which a new address or a download causes and is not a failure. */
export function describeLoadError(code: number, url: string, online = true): BrowserLoadError | null {
  if (code === -3) return null;
  try {
    if (new URL(url).protocol === 'file:') {
      const path = localFilePath(url);
      if (code === -6) return { title: 'Local file not found', detail: `VibeForge could not find ${path}. Check the path and try again.` };
      if (code === -10 || code === -11) return { title: 'Local file access was blocked', detail: `VibeForge could not read ${path}. Check Windows file permissions.` };
      return { title: 'Local file did not load', detail: `VibeForge could not open ${path}. Check the file and try again.` };
    }
  } catch { /* continue with network error handling */ }
  const host = hostOf(url);
  if (local(url)) {
    if (code === -102) return { title: `Nothing is running at ${host}`, detail: 'Start the server or container that uses this port, then try again. No internet connection is needed.' };
    return { title: `${host} did not answer`, detail: 'The local server was reached but the page did not load. Check its log, then try again.' };
  }
  const offlineCode = [-106, -21, -105, -137, -109, -130].includes(code);
  if (!online || code === -106) return { title: 'You are offline', detail: `${host} needs an internet connection. Your local project and files keep working.` };
  if (offlineCode) return { title: `${host} could not be reached`, detail: 'Check the address, your internet connection and any proxy or VPN, then try again. Your local project and files keep working.' };
  if (code === -20 || code === -10 || code === -22) return { title: `${host} was blocked`, detail: 'A network rule on this computer stopped the request. Your local project and files keep working.' };
  if (code <= -200 && code > -300) return { title: `The certificate of ${host} is not trusted`, detail: 'VibeForge did not open the page because its identity could not be verified.' };
  if (code === -7 || code === -118) return { title: `${host} took too long to answer`, detail: 'Check your internet connection, then try again.' };
  return { title: `${host} did not load`, detail: 'Check the address and your internet connection, then try again.' };
}
