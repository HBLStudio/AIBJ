import { createRequire } from 'node:module'
import type ExcelJS from 'exceljs'

const require = createRequire(import.meta.url)
const webp = require('webp-wasm') as {
  decode: (input: ArrayBuffer) => Promise<{ data: Uint8ClampedArray; width: number; height: number } | null>
}
const { PNG } = require('pngjs') as {
  PNG: {
    new (options: { width: number; height: number }): { data: Buffer; width: number; height: number }
    sync: { write: (png: { data: Buffer; width: number; height: number }) => Buffer }
  }
}

type ExcelImageExtension = NonNullable<ExcelJS.Image['extension']>

function webpArrayBuffer(buffer: Buffer): ArrayBuffer {
  const bytes = Uint8Array.from(buffer)
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
}

export async function convertWebpToPng(buffer: Buffer): Promise<Buffer> {
  if (!buffer?.length) throw new Error('webp_to_png_failed')
  let image: { data: Uint8ClampedArray; width: number; height: number } | null
  try {
    image = await webp.decode(webpArrayBuffer(buffer))
  } catch {
    throw new Error('webp_to_png_failed')
  }
  if (!image?.width || !image.height || !image.data?.length) throw new Error('webp_to_png_failed')
  const png = new PNG({ width: image.width, height: image.height })
  png.data = Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength)
  const encoded = PNG.sync.write(png)
  if (!encoded?.length || encoded[0] !== 0x89 || encoded[1] !== 0x50) throw new Error('webp_to_png_failed')
  return encoded
}

export async function toExcelEmbeddableImage(
  buffer: Buffer,
  extension: ExcelImageExtension | 'webp' | null,
): Promise<{ buffer: Buffer; extension: ExcelImageExtension } | null> {
  if (!buffer?.length || !extension) return null
  if (extension !== 'webp') return { buffer, extension }
  try {
    return { buffer: await convertWebpToPng(buffer), extension: 'png' }
  } catch {
    return null
  }
}
