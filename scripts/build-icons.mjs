#!/usr/bin/env node
// Generate Tauri PNG icons (pure Node + zlib) — a warm rounded tile with the CCCT spark.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src-tauri', 'icons')
const TARGETS = [
  ['32x32.png', 32],
  ['128x128.png', 128],
  ['128x128@2x.png', 256],
  ['icon.png', 512],
]
const SS = 4
const BG = [0xd7, 0x74, 0x53, 255]
const FG = [0xfd, 0xf3, 0xe7, 255]
// 8-point spark drawn in a 64x64 design space.
const SPOKES = [
  [31, 9, 2.2, 46, 'v'],
  [31, 9, 2.2, 46, 'h'],
  [31, 9, 2.0, 40, 'd1'],
  [31, 9, 2.0, 40, 'd2'],
]
function inRounded(px, py, x, y, w, h, r) {
  if (px < x || py < y || px >= x + w || py >= y + h) return false
  const cx = Math.min(Math.max(px, x + r), x + w - r)
  const cy = Math.min(Math.max(py, y + r), y + h - r)
  const dx = px - cx
  const dy = py - cy
  return dx * dx + dy * dy <= r * r
}
function inSpoke(px, py, s) {
  const dx = px - 32
  const dy = py - 32
  const u = s === 'v' ? dx : s === 'h' ? dy : s === 'd1' ? (dx + dy) / Math.SQRT2 : (dx - dy) / Math.SQRT2
  const v = s === 'v' ? dy : s === 'h' ? dx : s === 'd1' ? (dx - dy) / Math.SQRT2 : (dx + dy) / Math.SQRT2
  return Math.abs(u) <= 2.6 && Math.abs(v) <= 17
}
function render(size) {
  const W = size * SS
  const UNIT = W / 64
  const hi = new Uint8Array(W * W * 4)
  for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) {
      const ux = (x + 0.5) / UNIT
      const uy = (y + 0.5) / UNIT
      if (!inRounded(ux, uy, 0, 0, 64, 64, 13)) continue
      let color = BG
      if (SPOKES.some(([, , , , s]) => inSpoke(ux, uy, s)) && Math.hypot(ux - 32, uy - 32) < 23)
        color = FG
      const i = (y * W + x) * 4
      hi[i] = color[0]
      hi[i + 1] = color[1]
      hi[i + 2] = color[2]
      hi[i + 3] = 255
    }
  }
  const out = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const i = ((y * SS + sy) * W + (x * SS + sx)) * 4
          r += hi[i]
          g += hi[i + 1]
          b += hi[i + 2]
          a += hi[i + 3]
        }
      }
      const n = SS * SS
      const o = (y * size + x) * 4
      const as = a || 1
      out[o] = Math.round(r / (as / 255))
      out[o + 1] = Math.round(g / (as / 255))
      out[o + 2] = Math.round(b / (as / 255))
      out[o + 3] = Math.round(a / n)
    }
  }
  return out
}
const table = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (buf) => {
  let c = 0xffffffff
  for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const t = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])))
  return Buffer.concat([len, t, data, crc])
}
function png(pixels, size) {
  const stride = size * 4 + 1
  const raw = Buffer.alloc(stride * size)
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0
    pixels.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
fs.mkdirSync(OUT, { recursive: true })
for (const [name, size] of TARGETS) {
  const data = png(render(size), size)
  fs.writeFileSync(path.join(OUT, name), data)
  console.log(`已生成 src-tauri/icons/${name}（${size}×${size}，${(data.length / 1024).toFixed(1)} KB）`)
}

// Windows resource icon: ICO container with embedded PNG images (Vista+).
const icoSizes = [16, 24, 32, 48, 64, 128, 256]
const icoImages = icoSizes.map((size) => ({ size, data: png(render(size), size) }))
const icoHeader = Buffer.alloc(6)
icoHeader.writeUInt16LE(0, 0)
icoHeader.writeUInt16LE(1, 2)
icoHeader.writeUInt16LE(icoImages.length, 4)
let offset = 6 + 16 * icoImages.length
const entries = []
for (const { size, data } of icoImages) {
  const entry = Buffer.alloc(16)
  entry[0] = size >= 256 ? 0 : size
  entry[1] = size >= 256 ? 0 : size
  entry[2] = 0
  entry[3] = 0
  entry.writeUInt16LE(1, 4)
  entry.writeUInt16LE(32, 6)
  entry.writeUInt32LE(data.length, 8)
  entry.writeUInt32LE(offset, 12)
  entries.push(entry)
  offset += data.length
}
const ico = Buffer.concat([icoHeader, ...entries, ...icoImages.map((img) => img.data)])
fs.writeFileSync(path.join(OUT, 'icon.ico'), ico)
console.log(`已生成 src-tauri/icons/icon.ico（${icoSizes.join('/')}，${(ico.length / 1024).toFixed(1)} KB）`)
