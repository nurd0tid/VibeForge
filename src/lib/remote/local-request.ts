export function isLocalWorkbenchRequest(request: Request) {
  try {
    const authority = request.headers.get('host');
    if (!authority) return false;
    const url = new URL(`http://${authority}`);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return false;
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) return false;
    if (request.headers.get('sec-fetch-site') === 'cross-site') return false;
    return request.headers.get('x-vibeforge-client') === 'workbench';
  } catch {
    return false;
  }
}

export function localWorkbenchOnly() {
  return Response.json({ error: 'Open this feature from the local VibeForge workbench.' }, { status: 403 });
}
