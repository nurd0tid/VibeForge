function cleanPath(value: string): string {
  const normalized = value.replaceAll('\\', '/');
  const prefix = normalized.startsWith('//') ? '//' : normalized.startsWith('/') ? '/' : '';
  const parts = normalized.slice(prefix.length).split('/');
  const clean: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') clean.pop();
    else clean.push(part);
  }
  return `${prefix}${clean.join('/')}`;
}
function encodeFilePath(value: string): string {
  const normalized = cleanPath(value);
  if (normalized.startsWith('//')) {
    const [host, ...parts] = normalized.slice(2).split('/');
    return `file://${host}/${parts.map(encodeURIComponent).join('/')}`;
  }
  if (/^[a-z]:\//i.test(normalized)) {
    const [drive, ...parts] = normalized.split('/');
    return `file:///${drive}/${parts.map(encodeURIComponent).join('/')}`;
  }
  return `file:///${normalized.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/')}`;
}

/** Resolve a browser address without mistaking a Windows path such as C:\\site\\index.html for a hostname. */
export function browserAddress(value: string, projectRoot?: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed;

  const absoluteWindows = /^[a-z]:[\\/]/i.test(trimmed);
  const uncPath = trimmed.startsWith('\\\\');
  const absolutePosix = trimmed.startsWith('/');
  const relativeFile = /^(?:\.\.?[\\/]|[^\s?#]+\.html?(?:[?#].*)?$)/i.test(trimmed);
  if (absoluteWindows || uncPath || absolutePosix) return encodeFilePath(trimmed);
  if (relativeFile && projectRoot) return encodeFilePath(`${projectRoot.replace(/[\\/]$/, '')}/${trimmed}`);

  const host = trimmed.split('/')[0]?.split('@').pop()?.split(':')[0] || '';
  const local = host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host.endsWith('.local') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
  return `${local ? 'http' : 'https'}://${trimmed}`;
}\n