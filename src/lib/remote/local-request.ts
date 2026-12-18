/**
 * Whether a request comes from this app on this computer, judged by headers a web page cannot change. It stops pages in
 * other browser tabs (Origin, Sec-Fetch-Site) and names that resolve to this computer (Host). Scripts send no Origin.
 */
export function isSameAppRequest(headers: Headers) {
  try {
    const authority = headers.get('host');
    if (!authority) return false;
    const url = new URL(`http://${authority}`);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return false;
    const origin = headers.get('origin');
    if (origin && origin !== url.origin) return false;
    const site = headers.get('sec-fetch-site');
    return !site || site === 'same-origin' || site === 'none';
  } catch {
    return false;
  }
}

export function isLocalWorkbenchRequest(request: Request) {
  return isSameAppRequest(request.headers) && request.headers.get('x-vibeforge-client') === 'workbench';
}

export function localWorkbenchOnly() {
  return Response.json({ error: 'Open this feature from the local VibeForge workbench.' }, { status: 403 });
}
