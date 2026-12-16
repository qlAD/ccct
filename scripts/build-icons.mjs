#!/usr/bin/env node
/**
 * Generate Tauri application icons (src-tauri/icons/*.png) from the same geometry
 * as public/favicon.svg. Pure Node (zlib only), no image tooling needed.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '..', 'src-tauri', 'icons');

const TARGETS = [
  { file: '32x32.png', size: 32 },
  { file: '128x128.png', size: 128 },
  { file: '128x128@2x.png', size: 256 },
  { file: 'icon.png', size: 512 },
];

const SS = 4; // supersampling factor

const COLORS = {
  bg: [0x0f, 0x1f, 0x2d, 255],
  white: [0xf7, 0xfa, 0xfb, 255],
  blue: [0x24, 0x46, 0xd8, 255],
};

// Geometry in a 64×64 design space.
// stroke-linecap="square" extends lines by half stroke width (2.5).
const rects = [
  { x: 11.5, y: 17.5, w: 27, h: 5, color: 'white' },
  { x: 11.5, y: 29.5, w: 41, h: 5, color: 'white' },
  { x: 11.5, y: 41.5, w: 31, h: 5, color: 'white' },
  { x: 36, y: 14, w: 12, h: 12, color: 'blue' },
  { x: 44, y: 38, w: 12, h: 12, color: 'blue' },
  { x: 20, y: 26, w: 12, h: 12, color: 'white' },
];

function inRoundedRect(px, py, x, y, w, h, r) {
  if (px < x || py < y || px >= x + w || py >= y + h) return false;
  const cx = Math.min(Math.max(px, x + r), x + w - r);
  const cy = Math.min(Math.max(py, y + r), y + h - r);
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy <= r * r;
}

function renderIcon(size) {
  const W = size * SS;
  const UNIT = W / 64;
  const hi = new Uint8Array(W * W * 4);
  for (let y = 0; y < W; y++) {
    const uy = (y + 0.5) / UNIT;
    for (let x = 0; x < W; x++) {
      const ux = (x + 0.5) / UNIT;
      if (!inRoundedRect(ux, uy, 0, 0, 64, 64, 10)) continue;
      let color = COLORS.bg;
      for (const r of rects) {
        if (ux >= r.x && ux < r.x + r.w && uy >= r.y && uy < r.y + r.h) color = COLORS[r.color];
      }
      const i = (y * W + x) * 4;
      hi[i] = color[0];
      hi[i + 1] = color[1];
      hi[i + 2] = color[2];
      hi[i + 3] = 255;
    }
  }

  // Box-filter downsample with premultiplied alpha.
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const i = ((y * SS + sy) * W + (x * SS + sx)) * 4;
          const alpha = hi[i + 3] / 255;
          r += hi[i] * alpha;
          g += hi[i + 1] * alpha;
          b += hi[i + 2] * alpha;
          a += hi[i + 3];
        }
      }
      const n = SS * SS;
      const alpha = a / n;
      const o = (y * size + x) * 4;
      const alphaSum = a / 255 || 1;
      out[o] = Math.round(r / alphaSum);
      out[o + 1] = Math.round(g / alphaSum);
      out[o + 2] = Math.round(b / alphaSum);
      out[o + 3] = Math.round(alpha);
    }
  }
  return out;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(pixels, size) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0;
    pixels.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const t of TARGETS) {
  const png = encodePng(renderIcon(t.size), t.size);
  const out = path.join(OUT_DIR, t.file);
  fs.writeFileSync(out, png);
  console.log(`已生成 src-tauri/icons/${t.file}（${t.size}×${t.size}，${(png.length / 1024).toFixed(1)} KB）`);
}
