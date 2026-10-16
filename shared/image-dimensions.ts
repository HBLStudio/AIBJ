import { MIN_IMAGE_UPLOAD_BYTES, MIN_IMAGE_UPLOAD_EDGE } from './upload-limits.js'

export type ImageDimensions = { width: number; height: number }

function u8(bytes: Uint8Array, offset: number) {
  return bytes[offset] ?? 0
}

function u16be(bytes: Uint8Array, offset: number) {
  return (u8(bytes, offset) << 8) | u8(bytes, offset + 1)
}

function u16le(bytes: Uint8Array, offset: number) {
  return u8(bytes, offset) | (u8(bytes, offset + 1) << 8)
}

function u24le(bytes: Uint8Array, offset: number) {
  return u8(bytes, offset) | (u8(bytes, offset + 1) << 8) | (u8(bytes, offset + 2) << 16)
}

function u32be(bytes: Uint8Array, offset: number) {
  return ((u8(bytes, offset) * 0x1000000) + (u8(bytes, offset + 1) << 16) + (u8(bytes, offset + 2) << 8) + u8(bytes, offset + 3)) >>> 0
}

function u32le(bytes: Uint8Array, offset: number) {
  return (u8(bytes, offset) | (u8(bytes, offset + 1) << 8) | (u8(bytes, offset + 2) << 16) | (u8(bytes, offset + 3) * 0x1000000)) >>> 0
}

function ascii(bytes: Uint8Array, offset: number, length: number) {
  return String.fromCharCode(...bytes.subarray(offset, offset + length))
}

function validSize(width: number, height: number): ImageDimensions | null {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) return null
  return { width, height }
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]

function pngDimensions(bytes: Uint8Array) {
  if (bytes.length < 24) return null
  if (PNG_SIGNATURE.some((value, index) => u8(bytes, index) !== value)) return null
  if (u32be(bytes, 8) < 13 || ascii(bytes, 12, 4) !== 'IHDR') return null
  return validSize(u32be(bytes, 16), u32be(bytes, 20))
}

function gifDimensions(bytes: Uint8Array) {
  if (bytes.length < 10) return null
  const header = ascii(bytes, 0, 6)
  if (header !== 'GIF87a' && header !== 'GIF89a') return null
  return validSize(u16le(bytes, 6), u16le(bytes, 8))
}

function jpegDimensions(bytes: Uint8Array) {
  if (bytes.length < 4 || u8(bytes, 0) !== 0xff || u8(bytes, 1) !== 0xd8) return null
  let offset = 2
  while (offset + 8 < bytes.length) {
    if (u8(bytes, offset) !== 0xff) return null
    while (offset < bytes.length && u8(bytes, offset) === 0xff) offset += 1
    if (offset >= bytes.length) return null
    const marker = u8(bytes, offset)
    offset += 1
    if (marker === 0xd8) continue
    if (marker === 0xd9 || marker === 0xda) return null
    if (marker >= 0xd0 && marker <= 0xd7) continue
    if (marker === 0x01) continue
    if (offset + 1 >= bytes.length) return null
    const length = u16be(bytes, offset)
    if (length < 2) return null
    const sof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (sof) {
      if (length < 7 || offset + 6 >= bytes.length) return null
      return validSize(u16be(bytes, offset + 5), u16be(bytes, offset + 3))
    }
    offset += length
  }
  return null
}

function webpDimensions(bytes: Uint8Array) {
  if (bytes.length < 16 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') return null
  const chunk = ascii(bytes, 12, 4)
  if (chunk === 'VP8X') {
    if (bytes.length < 30) return null
    return validSize(u24le(bytes, 24) + 1, u24le(bytes, 27) + 1)
  }
  if (chunk === 'VP8L') {
    if (bytes.length < 25 || u8(bytes, 20) !== 0x2f) return null
    const bits = u32le(bytes, 21)
    return validSize((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1)
  }
  if (chunk === 'VP8 ') {
    if (bytes.length < 30 || u8(bytes, 23) !== 0x9d || u8(bytes, 24) !== 0x01 || u8(bytes, 25) !== 0x2a) return null
    return validSize(u16le(bytes, 26) & 0x3fff, u16le(bytes, 28) & 0x3fff)
  }
  return null
}

function bmpDimensions(bytes: Uint8Array) {
  if (bytes.length < 26 || ascii(bytes, 0, 2) !== 'BM') return null
  const headerSize = u32le(bytes, 14)
  if (headerSize === 12) return validSize(u16le(bytes, 18), u16le(bytes, 20))
  if (headerSize < 16 || bytes.length < 26) return null
  const width = u32le(bytes, 18)
  const heightRaw = u32le(bytes, 22)
  const height = heightRaw > 0x7fffffff ? ((0x100000000 - heightRaw) >>> 0) : heightRaw
  return validSize(width, height)
}

export function readImageDimensions(bytes: Uint8Array): ImageDimensions | null {
  return pngDimensions(bytes) ?? jpegDimensions(bytes) ?? gifDimensions(bytes) ?? webpDimensions(bytes) ?? bmpDimensions(bytes)
}

export function isImageUploadTooSmall(bytes: Uint8Array) {
  const size = readImageDimensions(bytes)
  if (size) return Math.min(size.width, size.height) < MIN_IMAGE_UPLOAD_EDGE
  return bytes.byteLength < MIN_IMAGE_UPLOAD_BYTES
}

export function assertImageUploadNotTooSmall(bytes: Uint8Array) {
  if (isImageUploadTooSmall(bytes)) throw new Error('image_too_small')
}
