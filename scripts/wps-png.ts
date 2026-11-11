import { crc32 } from 'node:zlib'

/** Structural integrity before crossing the helper boundary; the browser also decodes every original. */
export function validateWpsPng(bytes: Buffer) {
  const invalid = (): never => { throw new Error('WPS图片已损坏或内容不完整，请重新复制或上传原图') }
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return invalid()
  let offset = 8, hasData = false, ended = false, count = 0
  while (offset + 12 <= bytes.length) {
    if (++count > 100_000) return invalid()
    const length = bytes.readUInt32BE(offset)
    const end = offset + length + 12
    if (end > bytes.length) return invalid()
    const type = bytes.toString('ascii', offset + 4, offset + 8)
    if (!/^[A-Za-z]{4}$/.test(type) || crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) return invalid()
    if (offset === 8 && (type !== 'IHDR' || length !== 13)) return invalid()
    if (offset !== 8 && type === 'IHDR') return invalid()
    if (type === 'IDAT' && length) hasData = true
    offset = end
    if (type === 'IEND') { if (length || offset !== bytes.length) return invalid(); ended = true; break }
  }
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20)
  if (!ended || !hasData || !width || !height || width * height > 100_000_000) return invalid()
  return { width, height }
}
