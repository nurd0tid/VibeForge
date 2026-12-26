'use strict';

/** Allow web pages and local files in the isolated Workspace browser, never the app's privileged local origin. */
function workspaceGuestUrl(value, appUrl) {
  try {
    const next = new URL(value);
    if (next.protocol === 'about:') return next.href === 'about:blank';
    if (next.protocol === 'file:') return Boolean(next.pathname) && !next.username && !next.password;
    return (next.protocol === 'http:' || next.protocol === 'https:') && next.origin !== new URL(appUrl).origin;
  } catch {
    return false;
  }
}

module.exports = { workspaceGuestUrl };
