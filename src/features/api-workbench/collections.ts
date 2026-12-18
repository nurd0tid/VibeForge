export const maxCollections = 30;
export const maxRequests = 100;

export const methods = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;
export type Method = typeof methods[number];
export type SavedRequest = { id: string; name: string; method: Method; endpoint: string };
export type Collection = { id: string; name: string; requests: SavedRequest[] };

const identifier = /^[a-zA-Z0-9_-]{1,100}$/;

export function collectionKey(project: string) {
  return `vibeforge-api-collections:v1:${project}`;
}

export function safeEndpoint(input: string, keepPath: boolean) {
  try {
    const url = new URL(input);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    const endpoint = keepPath ? url.origin + url.pathname : url.origin;
    return endpoint.length <= 1024 ? endpoint : null;
  } catch {
    return null;
  }
}

function isIdentity(value: unknown): value is { id: string; name: string } {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === 'string' && identifier.test(item.id)
    && typeof item.name === 'string' && item.name.length > 0 && item.name.length <= 80;
}

export function readCollections(stored: string | null): Collection[] {
  if (!stored || stored.length > 160 * 1024) return [];
  try {
    const value: unknown = JSON.parse(stored);
    if (!Array.isArray(value)) return [];
    const groups = new Map<string, Collection>();
    let remaining = maxRequests;
    for (const group of value) {
      if (groups.size >= maxCollections) break;
      if (!isIdentity(group) || groups.has(group.id) || !('requests' in group) || !Array.isArray(group.requests)) continue;
      const requests = new Map<string, SavedRequest>();
      for (const item of group.requests) {
        if (requests.size >= remaining) break;
        if (!isIdentity(item) || requests.has(item.id) || !('method' in item) || !methods.includes(item.method as Method)
          || !('endpoint' in item) || typeof item.endpoint !== 'string') continue;
        const endpoint = safeEndpoint(item.endpoint, true);
        if (endpoint) requests.set(item.id, { id: item.id, name: item.name, method: item.method as Method, endpoint });
      }
      remaining -= requests.size;
      groups.set(group.id, { id: group.id, name: group.name, requests: [...requests.values()] });
    }
    return [...groups.values()];
  } catch {
    return [];
  }
}
