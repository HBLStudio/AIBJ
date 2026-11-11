import { createHash } from 'node:crypto'

/** Match browser-decoded RGB pixels, excluding platform-dependent DIB alpha. */
export function fingerprintWpsDib(bytes: Buffer) {
  const invalid = () => { throw new Error('WPS剪贴板位图不支持或不完整，请重新复制或上传原图') }
  if (bytes.length < 40) return invalid()
  const header = bytes.readUInt32LE(0)
  const width = bytes.readInt32LE(4), signedHeight = bytes.readInt32LE(8), height = Math.abs(signedHeight)
  const bits = bytes.readUInt16LE(14)
  const compression = bytes.readUInt32LE(16)
  if (![40, 108, 124].includes(header) || bytes.readUInt16LE(12) !== 1 || ![24, 32].includes(bits) || ![0, 3].includes(compression) || width < 1 || height < 1 || width * height > 16_000_000 || bytes.readUInt32LE(32) !== 0) return invalid()
  let offset = header
  if (compression === 3) {
    if (bits !== 32 || bytes.length < 52 || bytes.readUInt32LE(40) !== 0xff0000 || bytes.readUInt32LE(44) !== 0xff00 || bytes.readUInt32LE(48) !== 0xff) return invalid()
    if (header === 40) offset += 12
  }
  const stride = Math.ceil(width * bits / 32) * 4
  if (offset + stride * height > bytes.length) return invalid()
  const row = Buffer.alloc(width * 3)
  const hash = createHash('sha256')
  for (let y = 0; y < height; y++) {
    const rowOffset = offset + (signedHeight > 0 ? height - 1 - y : y) * stride
    for (let x = 0; x < width; x++) {
      const source = rowOffset + x * bits / 8
      row[x * 3] = bytes[source + 2]!
      row[x * 3 + 1] = bytes[source + 1]!
      row[x * 3 + 2] = bytes[source]!
    }
    hash.update(row)
  }
  return { width, height, sha256: hash.digest('hex') }
}
