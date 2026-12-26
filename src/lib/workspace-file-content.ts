/** Keep binary files out of the text editor instead of decoding their bytes as UTF-8. */
export function decodeWorkspaceFile(bytes: Uint8Array): { content: string; isBinary: boolean; size?: number } {
  const probe = bytes.subarray(0, Math.min(bytes.byteLength, 8192));
  if (probe.includes(0)) return { content: '', isBinary: true, size: bytes.byteLength };
  return { content: new TextDecoder('utf-8').decode(bytes), isBinary: false };
}
