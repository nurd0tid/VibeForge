// Track C — API Workbench exchange formats: cURL command lines, Postman Collection v2.1 and Postman environments.
// Exports never contain secret environment values or literal credentials; imports report what they could not keep.
import {
  type ApiRequest, type Assertion, type AssertionKind, type Auth, type Collection, type Environment, type FolderNode, type KeyValue,
  type Method, type Part, type RequestNode, type TreeNode, assertionKinds, describeAssertion, emptyAuth, emptyBody, emptyGraphql, field, limits, methods,
  newId, newRequest, paramsFromUrl, urlWithParams, variablesIn,
} from './api-workbench-model.ts';

export const postmanSchema = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';

// ---------- cURL ----------

/** Split a shell command line like a POSIX shell would for quoting, without expanding anything. */
export function shellWords(input: string): string[] {
  const words: string[] = [];
  let current = '';
  let started = false;
  let index = 0;
  const source = input.replace(/\\\r?\n/g, ' ').replace(/\^\r?\n/g, ' ');
  while (index < source.length) {
    const char = source[index];
    if (/\s/.test(char)) {
      if (started) { words.push(current); current = ''; started = false; }
      index++;
    } else if (char === "'") {
      const end = source.indexOf("'", index + 1);
      if (end < 0) throw new Error('The command has an unclosed single quote.');
      current += source.slice(index + 1, end);
      started = true;
      index = end + 1;
    } else if (char === '$' && source[index + 1] === "'") {
      index += 2;
      while (index < source.length && source[index] !== "'") {
        if (source[index] === '\\' && index + 1 < source.length) {
          const next = source[index + 1];
          current += next === 'n' ? '\n' : next === 't' ? '\t' : next === 'r' ? '\r' : next;
          index += 2;
        } else current += source[index++];
      }
      if (source[index] !== "'") throw new Error('The command has an unclosed quote.');
      started = true;
      index++;
    } else if (char === '"') {
      index++;
      while (index < source.length && source[index] !== '"') {
        if (source[index] === '\\' && /["\\$`]/.test(source[index + 1] ?? '')) { current += source[index + 1]; index += 2; }
        else current += source[index++];
      }
      if (source[index] !== '"') throw new Error('The command has an unclosed double quote.');
      started = true;
      index++;
    } else if (char === '\\' && index + 1 < source.length) {
      current += source[index + 1];
      started = true;
      index += 2;
    } else {
      current += char;
      started = true;
      index++;
    }
  }
  if (started) words.push(current);
  return words;
}

const looksJson = (value: string) => {
  const trimmed = value.trim();
  if (!/^[[{]/.test(trimmed)) return false;
  try { JSON.parse(trimmed); return true; } catch { return false; }
};

export function parseCurl(command: string): { request: ApiRequest; warnings: string[] } {
  const words = shellWords(command.trim());
  if (words[0] !== 'curl') throw new Error('Paste a command that starts with curl.');
  const warnings: string[] = [];
  const request = newRequest({ name: 'Imported cURL request' });
  let method: string | null = null;
  let url = '';
  const data: string[] = [];
  const encoded: KeyValue[] = [];
  const parts: Part[] = [];
  let getMode = false;
  const ignored = new Set(['--compressed', '-s', '--silent', '-S', '--show-error', '-v', '--verbose', '-i', '--include', '-#', '--progress-bar', '--http1.1', '--http2']);
  const withValue = (index: number, flag: string) => {
    if (index + 1 >= words.length) throw new Error(`The option ${flag} needs a value.`);
    return words[index + 1];
  };
  for (let index = 1; index < words.length; index++) {
    let word = words[index];
    let inline: string | null = null;
    if (word.startsWith('--') && word.includes('=')) {
      inline = word.slice(word.indexOf('=') + 1);
      word = word.slice(0, word.indexOf('='));
    } else if (/^-[XHdFuAbem]./.test(word)) {
      inline = word.slice(2);
      word = word.slice(0, 2);
    }
    const value = () => {
      if (inline !== null) return inline;
      const next = withValue(index, word);
      index++;
      return next;
    };
    switch (word) {
      case '-X': case '--request': method = value().toUpperCase(); break;
      case '-H': case '--header': {
        const header = value();
        const colon = header.indexOf(':');
        if (colon <= 0) { warnings.push(`Skipped header “${header.slice(0, 40)}”.`); break; }
        request.headers.push(field(header.slice(0, colon).trim(), header.slice(colon + 1).trim()));
        break;
      }
      case '-d': case '--data': case '--data-raw': case '--data-binary': case '--data-ascii': {
        const body = value();
        if (body.startsWith('@') && word !== '--data-raw') warnings.push('Request bodies read from files (-d @file) were not imported.');
        else data.push(body);
        break;
      }
      case '--json': {
        data.push(value());
        request.headers.push(field('Content-Type', 'application/json'));
        break;
      }
      case '--data-urlencode': {
        const pair = value();
        const equals = pair.indexOf('=');
        encoded.push(equals >= 0 ? field(pair.slice(0, equals), pair.slice(equals + 1)) : field(pair, ''));
        break;
      }
      case '-F': case '--form': case '--form-string': {
        const pair = value();
        const equals = pair.indexOf('=');
        const name = equals >= 0 ? pair.slice(0, equals) : pair;
        const content = equals >= 0 ? pair.slice(equals + 1) : '';
        if (word !== '--form-string' && content.startsWith('@')) {
          const [file, ...options] = content.slice(1).split(';');
          const type = options.find((option) => option.startsWith('type='))?.slice(5) ?? '';
          parts.push({ ...field(name, ''), kind: 'file', fileName: file.split(/[\\/]/).pop() ?? file, contentType: type, size: 0 });
          warnings.push(`Choose the file for multipart field “${name}” again; files are never read from command lines.`);
        } else parts.push({ ...field(name, content), kind: 'text', fileName: '', contentType: '', size: 0 });
        break;
      }
      case '-u': case '--user': {
        const credentials = value();
        const colon = credentials.indexOf(':');
        request.auth = { ...emptyAuth(), type: 'basic', username: colon >= 0 ? credentials.slice(0, colon) : credentials, password: colon >= 0 ? credentials.slice(colon + 1) : '' };
        break;
      }
      case '-A': case '--user-agent': request.headers.push(field('User-Agent', value())); break;
      case '-b': case '--cookie': request.headers.push(field('Cookie', value())); break;
      case '-e': case '--referer': request.headers.push(field('Referer', value())); break;
      case '-m': case '--max-time': {
        const seconds = Number(value());
        if (Number.isFinite(seconds) && seconds > 0) request.timeoutMs = Math.min(300000, Math.max(100, Math.round(seconds * 1000)));
        break;
      }
      case '--url': url = value(); break;
      case '-G': case '--get': getMode = true; break;
      case '-I': case '--head': method = 'HEAD'; break;
      case '-L': case '--location': warnings.push('Redirects are shown, not followed (-L ignored).'); break;
      case '-k': case '--insecure': warnings.push('TLS certificate checks stay enabled (-k ignored).'); break;
      default:
        if (ignored.has(word)) break;
        if (word.startsWith('-')) { warnings.push(`Ignored unsupported option ${word}.`); break; }
        if (!url) url = word;
        else warnings.push(`Ignored extra argument “${word.slice(0, 40)}”.`);
    }
  }
  if (!url) throw new Error('The cURL command has no URL.');
  if (!/^[a-z]+:\/\//i.test(url) && !url.startsWith('{{')) url = `http://${url}`;
  if (getMode && (data.length || encoded.length)) {
    const extra = [...data, ...encoded.map(({ name, value }) => `${name}=${encodeURIComponent(value)}`)].join('&');
    url += (url.includes('?') ? '&' : '?') + extra;
  } else if (parts.length) {
    request.body = { ...emptyBody(), mode: 'multipart', parts };
  } else if (encoded.length) {
    for (const pair of data.join('&').split('&').filter(Boolean)) {
      const equals = pair.indexOf('=');
      encoded.unshift(field(decodeURIComponent(equals >= 0 ? pair.slice(0, equals) : pair), decodeURIComponent(equals >= 0 ? pair.slice(equals + 1) : '')));
    }
    request.body = { ...emptyBody(), mode: 'form', form: encoded };
  } else if (data.length) {
    const raw = data.join('&');
    const contentType = request.headers.find((header) => header.name.toLowerCase() === 'content-type')?.value.toLowerCase() ?? '';
    if (contentType.includes('json') || looksJson(raw)) request.body = { ...emptyBody(), mode: 'json', raw };
    else if ((!contentType || contentType.includes('x-www-form-urlencoded')) && /^[^=&\s]+=[^&]*(?:&[^=&\s]+=[^&]*)*$/.test(raw)) {
      request.body = { ...emptyBody(), mode: 'form', form: raw.split('&').map((pair) => {
        const equals = pair.indexOf('=');
        const decode = (value: string) => { try { return decodeURIComponent(value.replace(/\+/g, ' ')); } catch { return value; } };
        return field(decode(pair.slice(0, equals)), decode(pair.slice(equals + 1)));
      }) };
    } else request.body = { ...emptyBody(), mode: 'text', raw };
    if (request.body.mode === 'form') request.headers = request.headers.filter((header) => !(header.name.toLowerCase() === 'content-type' && header.value.toLowerCase().includes('x-www-form-urlencoded')));
  }
  const resolvedMethod = method ?? (getMode ? 'GET' : request.body.mode !== 'none' ? 'POST' : 'GET');
  if (!methods.includes(resolvedMethod as Method)) throw new Error(`The method ${resolvedMethod} is not supported.`);
  request.method = resolvedMethod as Method;
  if (request.method === 'GET' || request.method === 'HEAD') {
    if (request.body.mode !== 'none') warnings.push(`${request.method} requests send no body; the body was kept but will not be sent.`);
  }
  request.url = url;
  request.params = paramsFromUrl(url, []);
  const pathName = url.replace(/^[a-z]+:\/\/[^/?#]*/i, '').replace(/^\{\{[^}]+\}\}/, '').split(/[?#]/)[0];
  request.name = `${request.method} ${pathName || '/'}`;
  return { request, warnings };
}

const quote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

export function toCurl(request: ApiRequest): string {
  if (request.kind === 'websocket') return `# WebSocket requests cannot be sent with cURL.\n# URL: ${request.url}`;
  let url = urlWithParams(request.url, request.params);
  const auth = request.auth;
  if (auth.type === 'apikey' && auth.in === 'query' && auth.key) {
    const keep = (value: string) => encodeURIComponent(value).replace(/%7B%7B|%7D%7D/g, (match) => match === '%7B%7B' ? '{{' : '}}');
    url += `${url.includes('?') ? '&' : '?'}${keep(auth.key)}=${keep(auth.value)}`;
  }
  const graphql = request.kind === 'graphql';
  const lines = [`curl -X ${graphql ? 'POST' : request.method} ${quote(url)}`];
  for (const header of request.headers.filter((entry) => entry.enabled && entry.name)) lines.push(`-H ${quote(`${header.name}: ${header.value}`)}`);
  if (auth.type === 'bearer') lines.push(`-H ${quote(`Authorization: Bearer ${auth.token}`)}`);
  if (auth.type === 'basic') lines.push(`-u ${quote(`${auth.username}:${auth.password}`)}`);
  if (auth.type === 'apikey' && auth.in === 'header' && auth.key) lines.push(`-H ${quote(`${auth.key}: ${auth.value}`)}`);
  const body = request.body;
  if (graphql) {
    const variables = request.graphql.variables.trim();
    const payload = `{"query":${JSON.stringify(request.graphql.query)},"variables":${variables || 'null'}${request.graphql.operationName.trim() ? `,"operationName":${JSON.stringify(request.graphql.operationName.trim())}` : ''}}`;
    if (!request.headers.some((header) => header.enabled && header.name.toLowerCase() === 'content-type')) lines.push(`-H ${quote('Content-Type: application/json')}`);
    lines.push(`--data-raw ${quote(payload)}`);
  } else if (request.method !== 'GET' && request.method !== 'HEAD') {
    const hasType = request.headers.some((header) => header.enabled && header.name.toLowerCase() === 'content-type');
    if (body.mode === 'json') {
      if (!hasType) lines.push(`-H ${quote('Content-Type: application/json')}`);
      lines.push(`--data-raw ${quote(body.raw)}`);
    } else if (body.mode === 'text') {
      if (!hasType) lines.push(`-H ${quote('Content-Type: text/plain')}`);
      lines.push(`--data-raw ${quote(body.raw)}`);
    } else if (body.mode === 'form') {
      for (const entry of body.form.filter((item) => item.enabled && item.name)) lines.push(`--data-urlencode ${quote(`${entry.name}=${entry.value}`)}`);
    } else if (body.mode === 'multipart') {
      for (const part of body.parts.filter((item) => item.enabled && item.name)) {
        lines.push(part.kind === 'file' ? `-F ${quote(`${part.name}=@${part.fileName || 'file'}${part.contentType ? `;type=${part.contentType}` : ''}`)}` : `-F ${quote(`${part.name}=${part.value}`)}`);
      }
    }
  }
  return lines.join(' \\\n  ');
}

// ---------- Postman Collection v2.1 ----------

type Json = Record<string, unknown>;
const record = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const str = (value: unknown) => typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';

/** A literal (not {{variable}}) credential is dropped from exports. */
const literalSecret = (value: string) => Boolean(value) && !(variablesIn(value).length && value.replace(/\{\{[^}]+\}\}/g, '').trim() === '');
const sensitiveHeader = /^(?:authorization|proxy-authorization|cookie|x-api-key|api-key|x-auth-token)$/i;

function assertionScript(assertion: Assertion): string[] {
  const meta = `// vibeforge-assert ${JSON.stringify({ kind: assertion.kind, target: assertion.target, expected: assertion.expected, enabled: assertion.enabled })}`;
  const label = JSON.stringify(describeAssertion(assertion));
  const pathText = JSON.stringify(assertion.target.trim().replace(/^\$\.?/, ''));
  let expected: string;
  try { expected = JSON.stringify(JSON.parse(assertion.expected)); } catch { expected = JSON.stringify(assertion.expected); }
  const body = {
    status: `pm.response.to.have.status(${Number(assertion.expected) || 0})`,
    jsonEquals: `pm.expect(_.get(pm.response.json(), ${pathText})).to.eql(${expected})`,
    jsonExists: `pm.expect(_.has(pm.response.json(), ${pathText})).to.be.true`,
    headerContains: `pm.expect(pm.response.headers.get(${JSON.stringify(assertion.target)}) || "").to.include(${JSON.stringify(assertion.expected)})`,
    bodyContains: `pm.expect(pm.response.text()).to.include(${JSON.stringify(assertion.expected)})`,
    timeBelow: `pm.expect(pm.response.responseTime).to.be.below(${Number(assertion.expected) || 0})`,
  }[assertion.kind];
  const line = `pm.test(${label}, () => { ${body}; });`;
  return [meta, assertion.enabled ? line : `// ${line}`];
}

function exportUrl(request: ApiRequest) {
  const raw = urlWithParams(request.url, request.params);
  const query = request.params.filter((param) => param.name).map((param) => ({ key: param.name, value: param.value, ...(param.enabled ? {} : { disabled: true }) }));
  const result: Json = { raw };
  const match = raw.match(/^([a-z]+):\/\/([^/?#]*)([^?#]*)/i);
  if (match) {
    result.protocol = match[1];
    const [host, port] = match[2].split(/:(?=\d+$)/);
    result.host = host.split('.');
    if (port) result.port = port;
    result.path = match[3].split('/').filter(Boolean);
  } else if (raw.startsWith('{{')) {
    const [host, ...path] = raw.split('?')[0].split('/');
    result.host = [host];
    result.path = path.filter(Boolean);
  }
  if (query.length) result.query = query;
  return result;
}

function exportRequest(node: RequestNode, dropped: { count: number }): Json {
  const blank = (value: string) => {
    if (!literalSecret(value)) return value;
    dropped.count++;
    return '';
  };
  const auth = node.auth;
  const exportedAuth = auth.type === 'bearer' ? { type: 'bearer', bearer: [{ key: 'token', value: blank(auth.token), type: 'string' }] }
    : auth.type === 'basic' ? { type: 'basic', basic: [{ key: 'username', value: auth.username, type: 'string' }, { key: 'password', value: blank(auth.password), type: 'string' }] }
      : auth.type === 'apikey' ? { type: 'apikey', apikey: [{ key: 'key', value: auth.key, type: 'string' }, { key: 'value', value: blank(auth.value), type: 'string' }, { key: 'in', value: auth.in, type: 'string' }] }
        : { type: 'noauth' };
  const body = node.body;
  const exportedBody = node.kind === 'graphql' ? { mode: 'graphql', graphql: { query: node.graphql.query, variables: node.graphql.variables } }
    : node.kind === 'websocket' ? undefined
    : body.mode === 'json' || body.mode === 'text' ? { mode: 'raw', raw: body.raw, options: { raw: { language: body.mode === 'json' ? 'json' : 'text' } } }
    : body.mode === 'form' ? { mode: 'urlencoded', urlencoded: body.form.map((entry) => ({ key: entry.name, value: entry.value, type: 'text', ...(entry.enabled ? {} : { disabled: true }) })) }
      : body.mode === 'multipart' ? { mode: 'formdata', formdata: body.parts.map((part) => part.kind === 'file'
        ? { key: part.name, type: 'file', src: part.fileName, ...(part.contentType ? { contentType: part.contentType } : {}), ...(part.enabled ? {} : { disabled: true }) }
        : { key: part.name, value: part.value, type: 'text', ...(part.enabled ? {} : { disabled: true }) }) }
        : undefined;
  const item: Json = {
    name: node.name,
    request: {
      method: node.kind === 'graphql' ? 'POST' : node.kind === 'websocket' ? 'GET' : node.method,
      header: node.headers.filter((header) => header.name).map((header) => ({
        key: header.name, value: sensitiveHeader.test(header.name) ? blank(header.value) : header.value, type: 'text', ...(header.enabled ? {} : { disabled: true }),
      })),
      ...(auth.type !== 'none' ? { auth: exportedAuth } : {}),
      ...(exportedBody ? { body: exportedBody } : {}),
      url: exportUrl(node),
    },
    response: [],
  };
  // Postman ignores protocolProfileBehavior.vibeforge; VibeForge reads it back to restore GraphQL and WebSocket details.
  const extensions: Json = { timeoutMs: node.timeoutMs };
  if (node.kind === 'graphql') Object.assign(extensions, { kind: 'graphql', operationName: node.graphql.operationName });
  if (node.kind === 'websocket') Object.assign(extensions, { kind: 'websocket', protocols: node.websocket.protocols, message: node.websocket.message, messageFormat: node.websocket.messageFormat });
  item.protocolProfileBehavior = { vibeforge: extensions };
  if (node.tests.length) item.event = [{ listen: 'test', script: { type: 'text/javascript', exec: node.tests.flatMap(assertionScript) } }];
  return item;
}

function exportNodes(nodes: TreeNode[], dropped: { count: number }): Json[] {
  return nodes.map((node) => node.type === 'folder' ? { name: node.name, item: exportNodes(node.items, dropped) } : exportRequest(node, dropped));
}

export function toPostmanCollection(collection: Collection): { json: string; droppedCredentials: number } {
  const dropped = { count: 0 };
  const output = {
    info: { _postman_id: collection.id, name: collection.name, schema: postmanSchema },
    item: exportNodes(collection.items, dropped),
    variable: collection.variables.filter((variable) => variable.name).map((variable) => ({ key: variable.name, value: variable.value, type: 'string', ...(variable.enabled ? {} : { disabled: true }) })),
  };
  return { json: JSON.stringify(output, null, 2), droppedCredentials: dropped.count };
}

function readAuth(value: unknown, warnings: Set<string>): Auth | null {
  const auth = record(value);
  const type = str(auth.type);
  if (!type || type === 'inherit') return null;
  const entries = (key: string) => {
    const raw = auth[key];
    if (Array.isArray(raw)) return Object.fromEntries(raw.map((entry) => [str(record(entry).key), str(record(entry).value)]));
    return Object.fromEntries(Object.entries(record(raw)).map(([name, entry]) => [name, str(entry)]));
  };
  if (type === 'noauth') return emptyAuth();
  if (type === 'bearer') return { ...emptyAuth(), type: 'bearer', token: entries('bearer').token ?? '' };
  if (type === 'basic') {
    const values = entries('basic');
    return { ...emptyAuth(), type: 'basic', username: values.username ?? '', password: values.password ?? '' };
  }
  if (type === 'apikey') {
    const values = entries('apikey');
    return { ...emptyAuth(), type: 'apikey', key: values.key ?? '', value: values.value ?? '', in: values.in === 'query' ? 'query' : 'header' };
  }
  warnings.add(`Authorization type “${type}” is not supported yet; those requests use No auth.`);
  return emptyAuth();
}

function readAssertions(events: unknown, warnings: Set<string>): Assertion[] {
  const tests: Assertion[] = [];
  for (const event of list(events)) {
    const entry = record(event);
    const script = record(entry.script);
    const exec = Array.isArray(script.exec) ? script.exec.map(str) : str(script.exec).split('\n');
    if (entry.listen === 'prerequest' && exec.some((line) => line.trim())) { warnings.add('Pre-request scripts are not executed and were not imported.'); continue; }
    if (entry.listen !== 'test') continue;
    let custom = false;
    for (let index = 0; index < exec.length; index++) {
      const line = exec[index].trim();
      const meta = line.match(/^\/\/ vibeforge-assert (\{.*\})$/);
      if (meta) {
        try {
          const value = record(JSON.parse(meta[1]));
          if (assertionKinds.includes(value.kind as AssertionKind)) {
            tests.push({ id: newId(), kind: value.kind as AssertionKind, target: str(value.target), expected: str(value.expected), enabled: value.enabled !== false });
            index++; // The generated pm.test line belongs to this assertion.
            continue;
          }
        } catch { /* Fall through to the custom-script warning. */ }
      }
      const status = line.match(/pm\.response\.to\.have\.status\((\d{3})\)/);
      if (status) { tests.push({ id: newId(), kind: 'status', target: '', expected: status[1], enabled: true }); continue; }
      if (line && !/^\/\//.test(line) && !/^[});\s]*$/.test(line)) custom = true;
    }
    if (custom) warnings.add('Custom JavaScript test scripts are not executed; only status checks and VibeForge assertions were imported.');
  }
  return tests.slice(0, limits.tests);
}

function readUrl(value: unknown): { url: string; params: KeyValue[] } {
  if (typeof value === 'string') return { url: value, params: paramsFromUrl(value, []) };
  const url = record(value);
  let raw = str(url.raw);
  if (!raw) {
    const host = Array.isArray(url.host) ? url.host.map(str).join('.') : str(url.host);
    const pathText = Array.isArray(url.path) ? url.path.map(str).join('/') : str(url.path);
    raw = `${url.protocol ? `${str(url.protocol)}://` : ''}${host}${url.port ? `:${str(url.port)}` : ''}${pathText ? `/${pathText}` : ''}`;
  }
  const query = list(url.query).map((entry) => {
    const item = record(entry);
    return field(str(item.key), str(item.value), item.disabled !== true);
  });
  if (query.length) {
    const params = query.slice(0, limits.fields);
    return { url: urlWithParams(raw, params), params };
  }
  return { url: raw, params: paramsFromUrl(raw, []) };
}

function readItem(value: unknown, inherited: Auth | null, warnings: Set<string>, depth: number, budget: { left: number }): TreeNode | null {
  if (budget.left-- <= 0) { warnings.add(`Only the first ${limits.nodes} items were imported.`); return null; }
  const item = record(value);
  const name = str(item.name).slice(0, 120) || 'Untitled';
  if (Array.isArray(item.item)) {
    if (depth >= limits.depth) { warnings.add(`Folders nested deeper than ${limits.depth} levels were skipped.`); return null; }
    const folderAuth = readAuth(item.auth, warnings) ?? inherited;
    if (list(item.event).length && readAssertions(item.event, warnings).length) warnings.add('Folder-level tests were not imported.');
    const folder: FolderNode = { type: 'folder', id: newId(), name, items: [] };
    for (const child of item.item) {
      const node = readItem(child, folderAuth, warnings, depth + 1, budget);
      if (node) folder.items.push(node);
    }
    return folder;
  }
  const source = typeof item.request === 'string' ? { url: item.request } : record(item.request);
  const method = str(source.method || 'GET').toUpperCase();
  if (!methods.includes(method as Method)) { warnings.add(`Skipped “${name}”: method ${method} is not supported.`); return null; }
  const { url, params } = readUrl(source.url);
  const request = newRequest({ name, method: method as Method, url, params });
  request.headers = list(source.header).slice(0, limits.fields).map((entry) => {
    const header = record(entry);
    return field(str(header.key), str(header.value), header.disabled !== true);
  });
  request.auth = readAuth(source.auth, warnings) ?? inherited ?? emptyAuth();
  const body = record(source.body);
  const mode = str(body.mode);
  if (mode === 'raw') {
    const language = str(record(record(body.options).raw).language);
    const raw = str(body.raw);
    request.body = { ...emptyBody(), mode: language === 'json' || (!language && looksJson(raw)) ? 'json' : 'text', raw };
  } else if (mode === 'urlencoded') {
    request.body = { ...emptyBody(), mode: 'form', form: list(body.urlencoded).slice(0, limits.fields).map((entry) => {
      const pair = record(entry);
      return field(str(pair.key), str(pair.value), pair.disabled !== true);
    }) };
  } else if (mode === 'formdata') {
    request.body = { ...emptyBody(), mode: 'multipart', parts: list(body.formdata).slice(0, limits.fields).map((entry) => {
      const pair = record(entry);
      const file = pair.type === 'file';
      if (file) warnings.add('Multipart files must be chosen again before sending.');
      const src = Array.isArray(pair.src) ? str(pair.src[0]) : str(pair.src);
      return { ...field(str(pair.key), file ? '' : str(pair.value), pair.disabled !== true), kind: file ? 'file' : 'text', fileName: file ? src.split(/[\\/]/).pop() ?? '' : '', contentType: str(pair.contentType), size: 0 };
    }) };
  } else if (mode === 'graphql') {
    const graphql = record(body.graphql);
    request.kind = 'graphql';
    request.method = 'POST';
    request.graphql = { ...emptyGraphql(), query: str(graphql.query), variables: typeof graphql.variables === 'string' ? graphql.variables : graphql.variables ? JSON.stringify(graphql.variables, null, 2) : '' };
  } else if (mode && mode !== 'none') {
    warnings.add(`Body mode “${mode}” is not supported yet; those bodies were not imported.`);
  }
  request.tests = readAssertions(item.event, warnings);
  const vibeforge = record(record(item.protocolProfileBehavior).vibeforge);
  const timeout = Number(vibeforge.timeoutMs);
  if (Number.isInteger(timeout) && timeout >= 100 && timeout <= 300000) request.timeoutMs = timeout;
  if (request.kind === 'graphql') request.graphql.operationName = str(vibeforge.operationName).slice(0, 256);
  if (vibeforge.kind === 'websocket' || /^wss?:\/\//i.test(url)) {
    request.kind = 'websocket';
    request.method = 'GET';
    request.body = emptyBody();
    request.websocket = { protocols: str(vibeforge.protocols).slice(0, 2048), message: str(vibeforge.message), messageFormat: vibeforge.messageFormat === 'json' ? 'json' : 'text' };
  }
  return { ...request, type: 'request' };
}

export function parsePostmanCollection(text: string): { collection: Collection; warnings: string[] } {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('The file is not valid JSON.'); }
  const root = record(value);
  const info = record(root.info);
  if (!str(info.schema).includes('/collection/v2.')) throw new Error('Choose a Postman Collection v2.0 or v2.1 file.');
  const warnings = new Set<string>();
  const inherited = readAuth(root.auth, warnings);
  if (list(root.event).length) warnings.add('Collection-level scripts were not imported.');
  const budget = { left: limits.nodes };
  const items: TreeNode[] = [];
  for (const item of list(root.item)) {
    const node = readItem(item, inherited, warnings, 1, budget);
    if (node) items.push(node);
  }
  const variables = list(root.variable).slice(0, limits.variables).map((entry) => {
    const variable = record(entry);
    return field(str(variable.key), str(variable.value), variable.disabled !== true);
  }).filter((variable) => variable.name);
  return { collection: { id: newId(), name: str(info.name).slice(0, 120) || 'Imported collection', items, variables }, warnings: [...warnings] };
}

// ---------- Postman environments ----------

export function toPostmanEnvironment(environment: Environment): string {
  return JSON.stringify({
    id: environment.id,
    name: environment.name,
    values: environment.variables.filter((variable) => variable.name).map((variable) => ({
      key: variable.name, value: variable.secret ? '' : variable.value, type: variable.secret ? 'secret' : 'default', enabled: variable.enabled,
    })),
    _postman_variable_scope: 'environment',
  }, null, 2);
}

/** Secret values from an imported file are returned separately so the caller can store them encrypted. */
export function parsePostmanEnvironment(text: string): { environment: Environment; secretValues: Map<string, string> } {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('The file is not valid JSON.'); }
  const root = record(value);
  if (!Array.isArray(root.values) || !str(root.name)) throw new Error('Choose a Postman environment file.');
  const secretValues = new Map<string, string>();
  const variables = root.values.slice(0, limits.variables).map((entry) => {
    const item = record(entry);
    const secret = item.type === 'secret';
    const variable = { id: newId(), name: str(item.key).slice(0, 64), value: secret ? '' : str(item.value), enabled: item.enabled !== false, secret };
    if (secret && str(item.value)) secretValues.set(variable.id, str(item.value));
    return variable;
  }).filter((variable) => variable.name);
  return { environment: { id: newId(), name: str(root.name).slice(0, 120), variables }, secretValues };
}

export type ImportResult =
  | { kind: 'collection'; collection: Collection; warnings: string[] }
  | { kind: 'environment'; environment: Environment; secretValues: Map<string, string>; warnings: string[] }
  | { kind: 'request'; request: ApiRequest; warnings: string[] };

/** Recognize a pasted or chosen import by its content. */
export function detectImport(text: string): ImportResult {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('Paste a cURL command or choose a Postman file.');
  if (/^curl\s/.test(trimmed)) {
    const { request, warnings } = parseCurl(trimmed);
    return { kind: 'request', request, warnings };
  }
  let value: unknown;
  try { value = JSON.parse(trimmed); } catch { throw new Error('Paste a cURL command or a Postman collection or environment JSON file.'); }
  const root = record(value);
  if (record(root.info).schema) {
    const { collection, warnings } = parsePostmanCollection(trimmed);
    return { kind: 'collection', collection, warnings };
  }
  if (Array.isArray(root.values)) {
    const { environment, secretValues } = parsePostmanEnvironment(trimmed);
    return { kind: 'environment', environment, secretValues, warnings: [] };
  }
  throw new Error('This JSON is neither a Postman collection nor a Postman environment.');
}
