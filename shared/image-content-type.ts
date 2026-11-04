// File.type and multipart Content-Type can be missing or incorrect after pasting
// or importing from Excel. Inspect the bytes instead of trusting the filename.
export function imageContentType(bytes: Uint8Array): string | null {
  const starts = (...signature: number[]) => signature.every((value, index) => bytes[index] === value)
  const ascii = (offset: number, length: number) => String.fromCharCode(...bytes.subarray(offset, offset + length))
  if (bytes.length >= 24 && starts(137, 80, 78, 71, 13, 10, 26, 10) && ascii(12, 4) === 'IHDR') return 'image/png'
  if (bytes.length >= 4 && starts(255, 216, 255)) return 'image/jpeg'
  if (bytes.length >= 10 && ['GIF87a', 'GIF89a'].includes(ascii(0, 6))) return 'image/gif'
  if (bytes.length >= 16 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'image/webp'
  if (bytes.length >= 26 && ascii(0, 2) === 'BM') return 'image/bmp'
  if (bytes.length >= 8 && (starts(73, 73, 42, 0) || starts(77, 77, 0, 42))) return 'image/tiff'
  if (bytes.length >= 16 && ascii(4, 4) === 'ftyp') {
    const brands = Array.from({ length: Math.min(16, Math.floor((bytes.length - 8) / 4)) }, (_, index) => ascii(8 + index * 4, 4))
    if (brands.some((brand) => ['avif', 'avis'].includes(brand))) return 'image/avif'
    if (brands.some((brand) => ['heic', 'heix', 'hevc', 'hevx'].includes(brand))) return 'image/heic'
    if (brands.some((brand) => ['mif1', 'msf1'].includes(brand))) return 'image/heif'
  }
  return null
}
