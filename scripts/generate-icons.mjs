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

function insideAccentLine(x, y) {
  const clampedX = Math.min(Math.max(x, 148), 364)
  return Math.hypot(x - clampedX, y - 256) <= 15
}

function sampleColor(x, y) {
  if (roundedRectDistance(x, y, 256, 256, 198, 198, 112) > 0) {
    return COLORS.background
  }
  if (
    roundedRectDistance(x, y, 256, 256, 117, 152, 40) <= 0 &&
    roundedRectDistance(x, y, 256, 256, 87, 122, 25) > 0
  ) {
    return COLORS.ink
  }
  if (insideAccentLine(x, y)) {
    return COLORS.accent
  }
  return COLORS.surface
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
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['apple-touch-icon.png', 180],
]) {
  writeFileSync(resolve(outputDir, name), renderPng(size))
}
console.log('Generated PWA icons in public/.')
