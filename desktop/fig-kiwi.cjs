// Track A — .fig container and Kiwi decoding, independent implementation.
// A .fig file is either a ZIP archive (canvas.fig, meta.json, thumbnail.png, images/<sha1>) or a bare canvas.fig.
// canvas.fig starts with "fig-kiwi", a little-endian uint32 format version, then length-prefixed chunks: the binary
// Kiwi schema and the message encoded with it, each deflate-raw or Zstandard compressed.
// Every read is bounds checked and every inflation is capped, so a hostile file fails with a clear error instead of
// exhausting memory. Nothing here touches the network or the filesystem.
const zlib = require('node:zlib');

const limits = {
  maxFileBytes: 256 * 1024 * 1024,
  maxEntryBytes: 256 * 1024 * 1024,
  maxTotalInflatedBytes: 512 * 1024 * 1024,
  maxEntries: 20_000,
  maxChunkBytes: 256 * 1024 * 1024,
  maxDefinitions: 4096,
  maxFields: 4096,
  maxArrayLength: 16 * 1024 * 1024,
  maxDepth: 64,
};

class FigFormatError extends Error {
  constructor(message, code = 'malformed') {
    super(message);
    this.code = code;
  }
}

// ---------------------------------------------------------------- ZIP (stored and deflated entries only)

const zipMagic = 0x04034b50;
const centralMagic = 0x02014b50;
const endMagic = 0x06054b50;

function isZip(bytes) {
  return bytes.length >= 4 && bytes.readUInt32LE(0) === zipMagic;
}

/** A safe entry name: relative, no drive letters, no `..` segments, no backslashes or NUL. */
function safeEntryName(name) {
  return name.length > 0 && name.length <= 512 && !name.startsWith('/') && !/^[a-z]:/i.test(name)
    && !name.includes('\\') && !name.includes('\0') && !name.split('/').some((part) => part === '..');
}

/** Read the central directory. Entries whose names are unsafe are listed as rejected, never extracted. */
function readZip(bytes, options = limits) {
  if (bytes.length < 22) throw new FigFormatError('The .fig archive is truncated.');
  let end = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 22 - 65_535); offset--) {
    if (bytes.readUInt32LE(offset) === endMagic) { end = offset; break; }
  }
  if (end < 0) throw new FigFormatError('The .fig archive has no central directory.');
  const count = bytes.readUInt16LE(end + 10);
  const size = bytes.readUInt32LE(end + 12);
  const start = bytes.readUInt32LE(end + 16);
  if (count === 0xffff || start === 0xffffffff) throw new FigFormatError('ZIP64 .fig archives are not supported yet.', 'unsupported');
  if (count > options.maxEntries) throw new FigFormatError('The .fig archive has too many entries.', 'tooLarge');
  if (start + size > end) throw new FigFormatError('The .fig archive directory is outside the file.');
  const entries = new Map();
  const rejected = [];
  let offset = start;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > end || bytes.readUInt32LE(offset) !== centralMagic) throw new FigFormatError('The .fig archive directory is damaged.');
    const flags = bytes.readUInt16LE(offset + 8);
    const method = bytes.readUInt16LE(offset + 10);
    const compressedSize = bytes.readUInt32LE(offset + 20);
    const uncompressedSize = bytes.readUInt32LE(offset + 24);
    const nameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const commentLength = bytes.readUInt16LE(offset + 32);
    const localOffset = bytes.readUInt32LE(offset + 42);
    if (offset + 46 + nameLength > end) throw new FigFormatError('The .fig archive directory is damaged.');
    const name = bytes.toString('utf8', offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue;
    if (!safeEntryName(name)) { rejected.push(name.slice(0, 200)); continue; }
    if (flags & 1) throw new FigFormatError('Encrypted .fig archives are not supported.', 'unsupported');
    entries.set(name, { name, method, compressedSize, uncompressedSize, localOffset });
  }
  return { entries, rejected };
}

function readEntry(bytes, entry, budget, options = limits) {
  const at = entry.localOffset;
  if (at + 30 > bytes.length || bytes.readUInt32LE(at) !== zipMagic) throw new FigFormatError(`The archive entry ${entry.name} is damaged.`);
  const dataStart = at + 30 + bytes.readUInt16LE(at + 26) + bytes.readUInt16LE(at + 28);
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.length) throw new FigFormatError(`The archive entry ${entry.name} is outside the file.`);
  if (entry.uncompressedSize > options.maxEntryBytes || entry.uncompressedSize > budget.remaining) {
    throw new FigFormatError(`The archive entry ${entry.name} is larger than the import limit.`, 'tooLarge');
  }
  const raw = bytes.subarray(dataStart, dataEnd);
  let data;
  if (entry.method === 0) data = raw;
  else if (entry.method === 8) {
    try {
      data = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, Math.min(options.maxEntryBytes, budget.remaining)) });
    } catch {
      throw new FigFormatError(`The archive entry ${entry.name} could not be decompressed or exceeds the import limit.`, 'tooLarge');
    }
  } else throw new FigFormatError(`The archive entry ${entry.name} uses an unsupported compression method.`, 'unsupported');
  if (data.length !== entry.uncompressedSize) throw new FigFormatError(`The archive entry ${entry.name} has the wrong size.`);
  budget.remaining -= data.length;
  return data;
}

// ---------------------------------------------------------------- fig-kiwi container

const figPrelude = Buffer.from('fig-kiwi');
const zstdMagic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

function decompressChunk(chunk, budget, options = limits) {
  const max = Math.max(1, Math.min(options.maxChunkBytes, budget.remaining));
  let out;
  try {
    if (chunk.length >= 4 && chunk.subarray(0, 4).equals(zstdMagic)) {
      if (typeof zlib.zstdDecompressSync !== 'function') throw new FigFormatError('This runtime cannot read Zstandard compressed .fig data.', 'unsupported');
      out = zlib.zstdDecompressSync(chunk, { maxOutputLength: max });
    } else {
      out = zlib.inflateRawSync(chunk, { maxOutputLength: max });
    }
  } catch (error) {
    if (error instanceof FigFormatError) throw error;
    throw new FigFormatError('A .fig data chunk could not be decompressed or exceeds the import limit.', 'tooLarge');
  }
  budget.remaining -= out.length;
  return out;
}

/** Split canvas.fig into its version and decompressed chunks. */
function readCanvas(bytes, budget, options = limits) {
  if (bytes.length < 12 || !bytes.subarray(0, 8).equals(figPrelude)) {
    throw new FigFormatError('This is not a Figma design file (the fig-kiwi header is missing).', 'notFig');
  }
  const version = bytes.readUInt32LE(8);
  const chunks = [];
  let offset = 12;
  while (offset < bytes.length) {
    if (offset + 4 > bytes.length) throw new FigFormatError('The .fig data ends inside a chunk header.');
    const length = bytes.readUInt32LE(offset);
    offset += 4;
    if (offset + length > bytes.length) throw new FigFormatError('A .fig data chunk is truncated.');
    chunks.push(bytes.subarray(offset, offset + length));
    offset += length;
    if (chunks.length > 16) throw new FigFormatError('The .fig data has too many chunks.');
  }
  if (chunks.length < 2) throw new FigFormatError('The .fig data has no schema or no document.');
  return { version, schema: decompressChunk(chunks[0], budget, options), message: decompressChunk(chunks[1], budget, options) };
}

// ---------------------------------------------------------------- Kiwi

class Reader {
  constructor(bytes) {
    this.bytes = bytes;
    this.index = 0;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  byte() {
    if (this.index >= this.bytes.length) throw new FigFormatError('The .fig document ended unexpectedly.');
    return this.bytes[this.index++];
  }
  varUint() {
    let value = 0;
    let shift = 0;
    let byte;
    do {
      byte = this.byte();
      value |= (byte & 127) << shift;
      shift += 7;
    } while (byte & 128 && shift < 35);
    return value >>> 0;
  }
  varInt() {
    const value = this.varUint() | 0;
    return value & 1 ? ~(value >>> 1) : value >>> 1;
  }
  varUint64() {
    let value = 0n;
    let shift = 0n;
    let byte;
    do {
      byte = this.byte();
      value |= BigInt(byte & 127) << shift;
      shift += 7n;
    } while (byte & 128 && shift < 70n);
    return value;
  }
  varInt64() {
    const value = this.varUint64();
    return value & 1n ? ~(value >> 1n) : value >> 1n;
  }
  varFloat() {
    const first = this.byte();
    if (first === 0) return 0;
    if (this.index + 3 > this.bytes.length) throw new FigFormatError('The .fig document ended unexpectedly.');
    let bits = first | (this.bytes[this.index] << 8) | (this.bytes[this.index + 1] << 16) | (this.bytes[this.index + 2] << 24);
    this.index += 3;
    bits = (bits << 23) | (bits >>> 9);
    scratch.setInt32(0, bits, true);
    return scratch.getFloat32(0, true);
  }
  string() {
    const end = this.bytes.indexOf(0, this.index);
    if (end < 0) throw new FigFormatError('The .fig document has an unterminated string.');
    const text = utf8.decode(this.bytes.subarray(this.index, end));
    this.index = end + 1;
    return text;
  }
  byteArray(options) {
    const length = this.varUint();
    if (length > options.maxArrayLength || this.index + length > this.bytes.length) throw new FigFormatError('A .fig byte array is outside the document.');
    const out = this.bytes.subarray(this.index, this.index + length);
    this.index += length;
    return out;
  }
}
const scratch = new DataView(new ArrayBuffer(4));
const utf8 = new TextDecoder('utf-8');

const builtins = ['bool', 'byte', 'int', 'uint', 'float', 'string', 'int64', 'uint64'];
const kinds = ['ENUM', 'STRUCT', 'MESSAGE'];

/** Decode a binary Kiwi schema into definitions. */
function decodeSchema(bytes, options = limits) {
  const reader = new Reader(bytes);
  const count = reader.varUint();
  if (count > options.maxDefinitions) throw new FigFormatError('The .fig schema is too large.');
  const definitions = [];
  for (let index = 0; index < count; index++) {
    const name = reader.string();
    const kind = kinds[reader.byte()];
    if (!kind) throw new FigFormatError('The .fig schema has an unknown definition kind.');
    const fieldCount = reader.varUint();
    if (fieldCount > options.maxFields) throw new FigFormatError('The .fig schema is too large.');
    const fields = [];
    for (let field = 0; field < fieldCount; field++) {
      const fieldName = reader.string();
      const type = reader.varInt();
      const isArray = Boolean(reader.byte() & 1);
      const value = reader.varUint();
      fields.push({ name: fieldName, type, isArray, value });
    }
    definitions.push({ name, kind, fields });
  }
  for (const definition of definitions) {
    for (const field of definition.fields) {
      if (definition.kind === 'ENUM') continue;
      if (field.type < 0) {
        if (!builtins[~field.type]) throw new FigFormatError('The .fig schema uses an unknown field type.');
        field.typeName = builtins[~field.type];
      } else {
        if (field.type >= definitions.length) throw new FigFormatError('The .fig schema references a missing type.');
        field.typeName = definitions[field.type].name;
      }
    }
  }
  const byName = new Map(definitions.map((definition) => [definition.name, definition]));
  for (const definition of definitions) {
    definition.byValue = new Map(definition.fields.map((field) => [field.value, field]));
  }
  return { definitions, byName };
}

/** Decode a message of `rootName` (Figma uses "Message") from `bytes` with `schema`. */
function decodeMessage(schema, bytes, rootName = 'Message', options = limits) {
  const reader = new Reader(bytes);
  const root = schema.byName.get(rootName);
  if (!root || root.kind !== 'MESSAGE') throw new FigFormatError('The .fig schema has no document message.', 'unsupported');
  let budget = 50_000_000; // decoded values; bounds work on adversarial input

  function value(field, depth) {
    if (--budget < 0) throw new FigFormatError('The .fig document is too large to import.', 'tooLarge');
    switch (field.typeName) {
      case 'bool': return reader.byte() !== 0;
      case 'byte': return reader.byte();
      case 'int': return reader.varInt();
      case 'uint': return reader.varUint();
      case 'float': return reader.varFloat();
      case 'string': return reader.string();
      case 'int64': return reader.varInt64();
      case 'uint64': return reader.varUint64();
      default: return definition(schema.byName.get(field.typeName), depth + 1);
    }
  }
  function fieldValue(field, depth) {
    if (!field.isArray) return value(field, depth);
    if (field.typeName === 'byte') return reader.byteArray(options);
    const length = reader.varUint();
    if (length > options.maxArrayLength || length > reader.bytes.length - reader.index) {
      throw new FigFormatError('A .fig array is longer than the document.');
    }
    const out = new Array(length);
    for (let index = 0; index < length; index++) out[index] = value(field, depth);
    return out;
  }
  function definition(type, depth) {
    if (depth > options.maxDepth) throw new FigFormatError('The .fig document is nested too deeply.');
    if (type.kind === 'ENUM') {
      const raw = reader.varUint();
      return type.byValue.get(raw)?.name ?? raw;
    }
    const out = {};
    if (type.kind === 'STRUCT') {
      for (const field of type.fields) out[field.name] = fieldValue(field, depth);
      return out;
    }
    for (;;) {
      const index = reader.varUint();
      if (index === 0) return out;
      const field = type.byValue.get(index);
      if (!field) throw new FigFormatError('The .fig document uses a field its schema does not define.');
      out[field.name] = fieldValue(field, depth);
    }
  }
  return definition(root, 0);
}

/**
 * Open a .fig file's bytes. Returns the container pieces; never throws for unknown extra ZIP entries.
 * `onProgress(phase)` is called between stages.
 */
function openFig(bytes, { onProgress = () => {}, options = limits } = {}) {
  if (!Buffer.isBuffer(bytes)) bytes = Buffer.from(bytes);
  if (bytes.length > options.maxFileBytes) throw new FigFormatError('This .fig file is larger than the 256 MB import limit.', 'tooLarge');
  const budget = { remaining: options.maxTotalInflatedBytes };
  let canvas = bytes;
  let meta = null;
  let thumbnail = null;
  const images = new Map();
  const rejected = [];
  if (isZip(bytes)) {
    onProgress('unpacking');
    const zip = readZip(bytes, options);
    rejected.push(...zip.rejected);
    const canvasEntry = zip.entries.get('canvas.fig');
    if (!canvasEntry) throw new FigFormatError('The archive has no canvas.fig document.', 'notFig');
    canvas = readEntry(bytes, canvasEntry, budget, options);
    const metaEntry = zip.entries.get('meta.json');
    if (metaEntry && metaEntry.uncompressedSize <= 1024 * 1024) {
      try { meta = JSON.parse(readEntry(bytes, metaEntry, budget, options).toString('utf8')); } catch { meta = null; }
    }
    const thumbEntry = zip.entries.get('thumbnail.png');
    if (thumbEntry && thumbEntry.uncompressedSize <= 16 * 1024 * 1024) thumbnail = readEntry(bytes, thumbEntry, budget, options);
    for (const entry of zip.entries.values()) {
      const match = /^images\/([0-9a-f]{40})$/i.exec(entry.name);
      // Images are read lazily by digest; only the directory entry is kept here.
      if (match) images.set(match[1].toLowerCase(), entry);
    }
    const readImage = (hash) => {
      const entry = images.get(hash);
      if (!entry) return null;
      return readEntry(bytes, entry, budget, options);
    };
    onProgress('decompressing');
    const parts = readCanvas(canvas, budget, options);
    onProgress('decoding');
    const schema = decodeSchema(parts.schema, options);
    const message = decodeMessage(schema, parts.message, 'Message', options);
    return { container: 'zip', version: parts.version, schema, message, meta, thumbnail, imageHashes: [...images.keys()], readImage, rejected };
  }
  onProgress('decompressing');
  const parts = readCanvas(canvas, budget, options);
  onProgress('decoding');
  const schema = decodeSchema(parts.schema, options);
  const message = decodeMessage(schema, parts.message, 'Message', options);
  return { container: 'raw', version: parts.version, schema, message, meta, thumbnail, imageHashes: [], readImage: () => null, rejected };
}

module.exports = { openFig, decodeSchema, decodeMessage, readZip, readCanvas, safeEntryName, FigFormatError, limits };
