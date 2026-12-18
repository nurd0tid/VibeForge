// Minimal POSIX ustar/GNU tar reading and writing for Docker archives (`docker cp ... -`, volume backups).
// Reading streams headers and file bytes without buffering whole archives; writing is used by test fixtures.
const { createHash } = require('node:crypto');
const path = require('node:path');

const block = 512;

function octal(buffer, start, length) {
  const text = buffer.toString('latin1', start, start + length).replace(/\0.*$/s, '').trim();
  return text ? parseInt(text, 8) : 0;
}

function text(buffer, start, length) {
  return buffer.toString('utf8', start, start + length).replace(/\0.*$/s, '');
}

const typeNames = { 0: 'file', '': 'file', 5: 'directory', 2: 'symlink', 1: 'hardlink', 3: 'character', 4: 'block', 6: 'fifo' };

/**
 * Incremental tar parser. `onEntry(entry)` gets { name, type, size, mode, mtime, linkname } for each entry and
 * `onData(entry, chunk)` its bytes. Handles GNU long names (`L`/`K`) and pax `path`/`linkpath` headers.
 */
function createTarParser({ onEntry = () => {}, onData = () => {}, onEnd = () => {} } = {}) {
  let pending = Buffer.alloc(0);
  let current = null;
  let remaining = 0;
  let padding = 0;
  let longName = null;
  let longLink = null;
  let pax = null;
  let collect = null;
  let ended = false;
  let zeroBlocks = 0;

  function header(buf) {
    if (buf.every((byte) => byte === 0)) { zeroBlocks++; if (zeroBlocks >= 2) { ended = true; onEnd(); } return; }
    zeroBlocks = 0;
    const sum = octal(buf, 148, 8);
    let check = 0;
    for (let index = 0; index < block; index++) check += index >= 148 && index < 156 ? 32 : buf[index];
    if (sum !== check) throw new Error('The archive is damaged (tar header checksum mismatch).');
    const flag = String.fromCharCode(buf[156] || 48);
    const size = octal(buf, 124, 12);
    const prefix = text(buf, 345, 155);
    let name = text(buf, 0, 100);
    if (prefix) name = `${prefix}/${name}`;
    const entry = { name, type: typeNames[flag === '0' ? 0 : flag] ?? `type-${flag}`, size, mode: octal(buf, 100, 8), mtime: octal(buf, 136, 12), linkname: text(buf, 157, 100) };
    if (flag === 'L' || flag === 'K' || flag === 'x' || flag === 'g') {
      collect = { flag, chunks: [] };
      current = null;
    } else {
      if (longName !== null) { entry.name = longName; longName = null; }
      if (longLink !== null) { entry.linkname = longLink; longLink = null; }
      if (pax) {
        if (pax.path) entry.name = pax.path;
        if (pax.linkpath) entry.linkname = pax.linkpath;
        if (pax.size) entry.size = Number(pax.size);
        pax = null;
      }
      collect = null;
      current = entry;
      onEntry(entry);
    }
    remaining = size;
    padding = (block - (size % block)) % block;
  }

  function finishCollect() {
    const data = Buffer.concat(collect.chunks);
    if (collect.flag === 'L') longName = data.toString('utf8').replace(/\0.*$/s, '');
    else if (collect.flag === 'K') longLink = data.toString('utf8').replace(/\0.*$/s, '');
    else if (collect.flag === 'x') {
      pax = {};
      let offset = 0;
      const raw = data.toString('utf8');
      while (offset < raw.length) {
        const space = raw.indexOf(' ', offset);
        if (space < 0) break;
        const length = Number(raw.slice(offset, space));
        if (!length) break;
        const record = raw.slice(space + 1, offset + length - 1);
        const equals = record.indexOf('=');
        pax[record.slice(0, equals)] = record.slice(equals + 1);
        offset += length;
      }
    }
    collect = null;
  }

  return {
    write(chunk) {
      if (ended) return;
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      while (!ended) {
        if (remaining > 0) {
          if (!pending.length) return;
          const take = Math.min(remaining, pending.length);
          const piece = pending.subarray(0, take);
          if (collect) collect.chunks.push(piece); else if (current) onData(current, piece);
          pending = pending.subarray(take);
          remaining -= take;
          if (remaining === 0 && collect) finishCollect();
          continue;
        }
        if (padding > 0) {
          const take = Math.min(padding, pending.length);
          pending = pending.subarray(take);
          padding -= take;
          if (padding > 0) return;
          continue;
        }
        if (pending.length < block) return;
        const buf = pending.subarray(0, block);
        pending = pending.subarray(block);
        header(buf);
        if (remaining === 0 && collect) finishCollect();
      }
    },
    end() { if (!ended) onEnd(); ended = true; },
  };
}

/** Tar archive bytes for `entries` ({ name, type: 'file'|'directory'|'symlink', content?, mode?, linkname? }). */
function createTar(entries) {
  const parts = [];
  for (const entry of entries) {
    const content = entry.type === 'file' ? Buffer.from(entry.content ?? '') : Buffer.alloc(0);
    const header = Buffer.alloc(block);
    let name = entry.name;
    let prefix = '';
    if (Buffer.byteLength(name) > 100) {
      const cut = name.lastIndexOf('/', 154);
      prefix = name.slice(0, cut);
      name = name.slice(cut + 1);
    }
    header.write(name, 0, 100, 'utf8');
    header.write(((entry.mode ?? (entry.type === 'directory' ? 0o755 : 0o644)) & 0o7777).toString(8).padStart(7, '0'), 100, 8, 'latin1');
    header.write('0000000', 108, 8, 'latin1');
    header.write('0000000', 116, 8, 'latin1');
    header.write(content.length.toString(8).padStart(11, '0'), 124, 12, 'latin1');
    header.write(Math.floor((entry.mtime ?? 1765000000)).toString(8).padStart(11, '0'), 136, 12, 'latin1');
    header.write(entry.type === 'directory' ? '5' : entry.type === 'symlink' ? '2' : '0', 156, 1, 'latin1');
    if (entry.linkname) header.write(entry.linkname, 157, 100, 'utf8');
    header.write('ustar\u000000', 257, 8, 'latin1');
    if (prefix) header.write(prefix, 345, 155, 'utf8');
    header.fill(32, 148, 156);
    let sum = 0;
    for (const byte of header) sum += byte;
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'latin1');
    parts.push(header, content, Buffer.alloc((block - (content.length % block)) % block));
  }
  parts.push(Buffer.alloc(block * 2));
  return Buffer.concat(parts);
}

/** Reads a whole archive buffer: entries with sha256 of file contents (and the bytes, when `content` is set). */
function readTar(buffer, { content = false } = {}) {
  const entries = [];
  const hashes = new Map();
  const chunks = new Map();
  const parser = createTarParser({
    onEntry: (entry) => { entries.push(entry); if (entry.type === 'file') { hashes.set(entry, createHash('sha256')); chunks.set(entry, []); } },
    onData: (entry, chunk) => { hashes.get(entry)?.update(chunk); if (content) chunks.get(entry)?.push(Buffer.from(chunk)); },
  });
  parser.write(buffer);
  parser.end();
  return entries.map((entry) => ({ ...entry, sha256: hashes.get(entry)?.digest('hex'), ...(content && entry.type === 'file' && { content: Buffer.concat(chunks.get(entry)) }) }));
}

/**
 * Whether an archive entry stays inside `root` (a single top-level folder name such as `v`): no absolute paths,
 * no `..`, and links that do not point outside the tree.
 */
function safeEntry(entry, root) {
  const name = entry.name.replace(/\/+$/, '');
  if (!name || name.startsWith('/') || /^[A-Za-z]:/.test(name)) return false;
  const normal = path.posix.normalize(name);
  if (normal.startsWith('..') || normal.split('/').includes('..')) return false;
  if (normal !== root && !normal.startsWith(`${root}/`)) return false;
  if (entry.type === 'symlink' || entry.type === 'hardlink') {
    if (!entry.linkname || entry.linkname.startsWith('/')) return false;
    const target = entry.type === 'hardlink' ? path.posix.normalize(entry.linkname) : path.posix.normalize(path.posix.join(path.posix.dirname(normal), entry.linkname));
    if (target.startsWith('..') || (target !== root && !target.startsWith(`${root}/`))) return false;
  }
  return ['file', 'directory', 'symlink', 'hardlink'].includes(entry.type);
}

module.exports = { createTarParser, createTar, readTar, safeEntry };
