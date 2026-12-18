// XWB-0004: a bounded, redacted excerpt of a container's logs for the user to attach to an agent message.
// Runs in the main process: the container's raw secret environment values are used here to redact exact matches and
// never reach the renderer. Nothing is sent anywhere; the renderer shows the excerpt and the user decides.

const maxBytes = 64 * 1024;
const maxTail = 5000;
const secretKey = /pass|secret|token|key|credential|auth|private|cert|salt|session|cookie|dsn|signature|api_?key/i;
const ansi = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

const patterns = [
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, () => '[redacted private key]'],
  ['authorization header', /\b(authorization|proxy-authorization)(["']?\s*[:=]\s*["']?)(bearer|basic|token|digest)\s+[^\s"',;]+/gi, (m, key, sep, scheme) => `${key}${sep}${scheme} [redacted]`],
  ['bearer token', /\b(bearer)\s+[A-Za-z0-9._~+/=-]{12,}/gi, (m, scheme) => `${scheme} [redacted]`],
  ['URL password', /\b([a-z][a-z0-9+.-]*:\/\/[^:/@\s]+:)[^@/\s]+@/gi, (m, prefix) => `${prefix}[redacted]@`],
  ['JWT', /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, () => '[redacted JWT]'],
  ['AWS access key', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g, () => '[redacted AWS key]'],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{30,}\b/g, () => '[redacted GitHub token]'],
  ['Slack token', /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g, () => '[redacted Slack token]'],
  ['API key', /\b(sk|rk|pk)-(?:live-|test-|proj-|ant-)?[A-Za-z0-9_-]{20,}\b|\bAIza[0-9A-Za-z_-]{35}\b/g, () => '[redacted API key]'],
  // key=value, key: value, "key": "value" where the key looks secret.
  ['secret field', /((?:^|[\s{,;&?"'])["']?[A-Za-z0-9_.-]*(?:pass(?:word|wd)?|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential|auth|session|cookie|signature)[A-Za-z0-9_.-]*["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;&"'}]+)/gi,
    (m, prefix, value) => (/^(\[redacted|(bearer|basic|token|digest)$)/i.test(value.replace(/^["']/, '')) ? m : `${prefix}${value.startsWith('"') ? '"[redacted]"' : value.startsWith("'") ? "'[redacted]'" : '[redacted]'}`)],
];

/** Redacts `text`; `secrets` are exact values (from the container's secret-looking environment) replaced first. */
function redactLogText(text, secrets = []) {
  const counts = {};
  const bump = (kind, n = 1) => { if (n) counts[kind] = (counts[kind] ?? 0) + n; };
  let out = String(text).replace(ansi, '');
  for (const { name, value } of [...secrets].filter((entry) => entry.value && entry.value.length >= 4).sort((a, b) => b.value.length - a.value.length)) {
    const parts = out.split(value);
    bump(`value of ${name}`, parts.length - 1);
    out = parts.join(`[redacted ${name}]`);
  }
  for (const [kind, pattern, replace] of patterns) {
    out = out.replace(pattern, (...args) => {
      const next = replace(...args);
      if (next !== args[0]) bump(kind);
      return next;
    });
  }
  return { text: out, counts };
}

/** Secret-looking variables of a container's environment, with their raw values (main process only). */
function secretValues(env) {
  return (Array.isArray(env) ? env : []).flatMap((entry) => {
    const at = String(entry).indexOf('=');
    if (at < 1) return [];
    const name = entry.slice(0, at);
    const value = entry.slice(at + 1);
    const urlPassword = /^[a-z][a-z0-9+.-]*:\/\/[^:/@\s]+:([^@/\s]+)@/i.exec(value)?.[1];
    if (secretKey.test(name)) return [{ name, value }];
    return urlPassword ? [{ name, value: urlPassword }] : [];
  });
}

/** Keep matching lines, then the newest lines that fit in `maxBytes`. */
function excerpt(lines, { filter, limit = maxBytes } = {}) {
  const needle = typeof filter === 'string' && filter.trim() ? filter.trim().toLowerCase() : null;
  const kept = needle ? lines.filter((line) => line.toLowerCase().includes(needle)) : lines;
  const picked = [];
  let bytes = 0;
  for (let index = kept.length - 1; index >= 0; index--) {
    const size = Buffer.byteLength(kept[index], 'utf8') + 1;
    if (bytes + size > limit) break;
    picked.unshift(kept[index]);
    bytes += size;
  }
  return { lines: picked, matched: kept.length, truncated: picked.length < kept.length };
}

/**
 * Reads the last `tail` lines of a container's stdout and stderr (`docker logs`), keeps lines containing `filter`,
 * caps the result at 64 KB (newest lines kept) and redacts secrets. Returns the excerpt and what was redacted.
 */
function makeLogShare({ spawn, executable, baseEnv, endpoint, json }) {
  return async function logExcerpt(context, id, { tail = 500, filter = '', since } = {}) {
    const count = Math.min(Math.max(Math.trunc(Number(tail)) || 500, 1), maxTail);
    if (typeof filter !== 'string' || filter.length > 200) throw new Error('Use a filter of at most 200 characters.');
    if (since !== undefined && !/^\d{1,6}[smh]$/.test(String(since))) throw new Error('Choose a time window such as 15m or 2h.');
    const host = await endpoint(context);
    const [container] = await json(context, ['container', 'inspect', id]);
    if (!container?.Id) throw new Error('That container is no longer in the selected context.');
    const name = String(container.Name ?? '').replace(/^\//, '');
    const raw = await new Promise((resolve, reject) => {
      const child = spawn(executable(), ['--host', host, 'container', 'logs', '--timestamps', '--tail', String(count), ...(since ? ['--since', String(since)] : []), container.Id],
        { env: baseEnv(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      const chunks = [];
      let size = 0;
      const take = (chunk) => { if (size < 8 * 1024 * 1024) { chunks.push(chunk); size += chunk.length; } };
      const timer = setTimeout(() => child.kill(), 30000);
      child.stdout.on('data', take);
      child.stderr.on('data', take);
      child.on('error', (error) => { clearTimeout(timer); reject(error); });
      child.on('close', (code) => {
        clearTimeout(timer);
        const text = Buffer.concat(chunks).toString('utf8');
        if (code !== 0 && !text.trim()) reject(new Error(`docker logs exited with ${code}.`)); else resolve(text);
      });
    });
    // Timestamps make the interleaved stdout and stderr lines sortable into one timeline.
    const lines = raw.split(/\r?\n/).filter(Boolean).sort((a, b) => (a.slice(0, 35) < b.slice(0, 35) ? -1 : a.slice(0, 35) > b.slice(0, 35) ? 1 : 0));
    const picked = excerpt(lines, { filter });
    const redacted = redactLogText(picked.lines.join('\n'), secretValues(container.Config?.Env));
    return {
      container: { id: container.Id, name, image: container.Config?.Image ?? '' },
      text: redacted.text, lines: picked.lines.length, matched: picked.matched, read: lines.length, truncated: picked.truncated,
      bytes: Buffer.byteLength(redacted.text, 'utf8'), redactions: redacted.counts, tail: count, filter: filter.trim(), since: since ?? null,
    };
  };
}

module.exports = { makeLogShare, redactLogText, secretValues, excerpt, maxBytes };
