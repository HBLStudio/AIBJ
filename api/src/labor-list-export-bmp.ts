// Intentionally limited to Windows DIB (40/52/56/108/124-byte headers), BI_RGB,
// 1/4/8-bit palette and 24/32-bit BGR(X). RLE, bitfields and OS/2 BMP are refused.
// BI_RGB's fourth byte is reserved, not alpha; opaque output matches Windows BMP.
export function decodeLaborListExportBmp(buffer: Buffer) {
  const invalid = () => { throw new Error('unsupported_or_invalid_bmp') }
  if (buffer.length < 54 || buffer.toString('ascii', 0, 2) !== 'BM') return invalid()
  const fileSize = buffer.readUInt32LE(2)
  const offset = buffer.readUInt32LE(10)
  const headerSize = buffer.readUInt32LE(14)
  if (![40, 52, 56, 108, 124].includes(headerSize) || 14 + headerSize > buffer.length) return invalid()
  const width = buffer.readInt32LE(18)
  const signedHeight = buffer.readInt32LE(22)
  const height = Math.abs(signedHeight)
  const bits = buffer.readUInt16LE(28)
  if (buffer.readUInt16LE(26) !== 1 || buffer.readUInt32LE(30) !== 0) return invalid()
  if (![1, 4, 8, 24, 32].includes(bits) || width <= 0 || height <= 0 || width * height > 40_000_000) return invalid()
  const stride = Math.ceil(width * bits / 32) * 4
  const pixelEnd = offset + stride * height
  if (offset < 14 + headerSize || pixelEnd > buffer.length || fileSize < pixelEnd || fileSize > buffer.length) return invalid()
  const declaredPixels = buffer.readUInt32LE(34)
  if (declaredPixels !== 0 && declaredPixels !== stride * height) return invalid()
  const colorsUsed = buffer.readUInt32LE(46)
  const paletteSize = bits <= 8 ? colorsUsed || 2 ** bits : 0
  if (paletteSize > 2 ** bits || offset < 14 + headerSize + paletteSize * 4) return invalid()
  const rgba = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) {
    const sourceRow = offset + (signedHeight < 0 ? y : height - 1 - y) * stride
    for (let x = 0; x < width; x++) {
      let source: number
      if (bits <= 8) {
        const byte = buffer[sourceRow + Math.floor(x * bits / 8)]!
        const index = (byte >> (8 - bits - (x * bits % 8))) & ((1 << bits) - 1)
        if (index >= paletteSize) return invalid()
        source = 14 + headerSize + index * 4
      } else source = sourceRow + x * bits / 8
      const target = (y * width + x) * 4
      rgba[target] = buffer[source + 2]!
      rgba[target + 1] = buffer[source + 1]!
      rgba[target + 2] = buffer[source]!
      rgba[target + 3] = 255
    }
  }
  return { buffer: rgba, width, height, channels: 4 as const }
}
