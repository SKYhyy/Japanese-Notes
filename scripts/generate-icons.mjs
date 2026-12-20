import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { deflateSync } from 'node:zlib'

const COLORS = {
  background: [14, 17, 16],
  surface: [22, 26, 24],
  ink: [236, 233, 225],
  accent: [216, 117, 80],
}

const crcTable = new Uint32Array(256)
for (let index = 0; index < 256; index += 1) {
  let value = index
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  }
  crcTable[index] = value >>> 0
}

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii')
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])))
  return Buffer.concat([length, typeBuffer, data, checksum])
}

function roundedRectDistance(x, y, cx, cy, halfWidth, halfHeight, radius) {
  const dx = Math.abs(x - cx) - (halfWidth - radius)
  const dy = Math.abs(y - cy) - (halfHeight - radius)
  return (
    Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) +
    Math.min(Math.max(dx, dy), 0) -
    radius
  )
}

const ICON_SCALE = 0.88

function scaleX(value) {
  return 256 + (value - 256) * ICON_SCALE
}

function scaleY(value) {
  return 256 + (value - 256) * ICON_SCALE
}

function insideCapsule(x, y, x1, y1, x2, y2, width) {
  const dx = x2 - x1
  const dy = y2 - y1
  const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(x - (x1 + dx * t), y - (y1 + dy * t)) <= width / 2
}

const bookmarkPoints = [
  [scaleX(302), scaleY(99)],
  [scaleX(356), scaleY(99)],
  [scaleX(356), scaleY(303)],
  [scaleX(329), scaleY(277)],
  [scaleX(302), scaleY(303)],
]

function insidePolygon(x, y, points) {
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i]
    const [xj, yj] = points[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside
    }
  }
  return inside
}

function sampleColor(x, y) {
  if (roundedRectDistance(x, y, 256, 256, 198, 198, 112) > 0) {
    return COLORS.background
  }
  let color = COLORS.surface
  if (
    roundedRectDistance(
      x,
      y,
      256,
      scaleY(263),
      120 * ICON_SCALE,
      150 * ICON_SCALE,
      40 * ICON_SCALE,
    ) <= 0
  ) {
    color = COLORS.ink
  }
  if (
    insideCapsule(
      x,
      y,
      scaleX(184),
      scaleY(345),
      scaleX(266),
      scaleY(345),
      18 * ICON_SCALE,
    ) ||
    insideCapsule(
      x,
      y,
      scaleX(184),
      scaleY(381),
      scaleX(240),
      scaleY(381),
      18 * ICON_SCALE,
    )
  ) {
    color = COLORS.surface
  }
  if (insidePolygon(x, y, bookmarkPoints)) {
    color = COLORS.accent
  }
  return color
}

function renderPng(size) {
  const samples = 4
  const scale = 512 / size
  const scanlineLength = size * 4 + 1
  const pixels = Buffer.alloc(scanlineLength * size)

  for (let y = 0; y < size; y += 1) {
    const rowStart = y * scanlineLength
    pixels[rowStart] = 0
    for (let x = 0; x < size; x += 1) {
      const totals = [0, 0, 0]
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const logicalX = (x + (sx + 0.5) / samples) * scale
          const logicalY = (y + (sy + 0.5) / samples) * scale
          const color = sampleColor(logicalX, logicalY)
          totals[0] += color[0]
          totals[1] += color[1]
          totals[2] += color[2]
        }
      }
      const offset = rowStart + 1 + x * 4
      const count = samples * samples
      pixels[offset] = Math.round(totals[0] / count)
      pixels[offset + 1] = Math.round(totals[1] / count)
      pixels[offset + 2] = Math.round(totals[2] / count)
      pixels[offset + 3] = 255
    }
  }

  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8
  header[9] = 6
  header[10] = 0
  header[11] = 0
  header[12] = 0

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const outputDir = resolve('public')
mkdirSync(outputDir, { recursive: true })
for (const [name, size] of [
  ['icon-192-bookmark.png', 192],
  ['icon-512-bookmark.png', 512],
  ['apple-touch-icon-bookmark.png', 180],
]) {
  writeFileSync(resolve(outputDir, name), renderPng(size))
}
console.log('Generated PWA icons in public/.')
