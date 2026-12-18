// Small PNG images drawn in code for Builder GUI tests: no stock photos or third-party artwork.
import zlib from 'node:zlib';

/** An RGBA PNG of `width` x `height`, each pixel from `pixel(x, y)` as [r, g, b, a] in 0–255. */
export function pngImage(width, height, pixel) {
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    rows[row] = 0;
    for (let x = 0; x < width; x++) rows.set(pixel(x, y).map((value) => Math.max(0, Math.min(255, Math.round(value)))), row + 1 + x * 4);
  }
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * An original, simple avatar: a head and shoulders in `figure` on a round `background`, transparent outside the
 * circle, drawn with 4x4 supersampling so the edges are smooth.
 */
export function avatarPng(size = 128, background = [220, 227, 255], figure = [0, 56, 255]) {
  const inside = (x, y) => {
    const u = x / size;
    const v = y / size;
    if ((u - 0.5) ** 2 + (v - 0.5) ** 2 > 0.25) return 0;
    const head = (u - 0.5) ** 2 + (v - 0.4) ** 2 <= 0.17 ** 2;
    const shoulders = (u - 0.5) ** 2 / 0.32 ** 2 + (v - 0.98) ** 2 / 0.36 ** 2 <= 1;
    return head || shoulders ? 2 : 1;
  };
  return pngImage(size, size, (x, y) => {
    const totals = [0, 0, 0];
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) totals[inside(x + (sx + 0.5) / 4, y + (sy + 0.5) / 4)]++;
    const covered = totals[1] + totals[2];
    if (!covered) return [0, 0, 0, 0];
    const mix = (channel) => (background[channel] * totals[1] + figure[channel] * totals[2]) / covered;
    return [mix(0), mix(1), mix(2), (covered / 16) * 255];
  });
}
