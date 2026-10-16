import { MIN_IMAGE_UPLOAD_EDGE } from '../../shared/upload-limits'

export const IMAGE_UPLOAD_MAX_EDGE = 1920
export const IMAGE_UPLOAD_JPEG_QUALITY = 0.8
export const IMAGE_UPLOAD_SKIP_UNDER_BYTES = 400 * 1024

const COMPRESSIBLE_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/bmp',
  'image/heic',
  'image/heif',
])

export type CompressImageForUploadOptions = {
  maxEdge?: number
  quality?: number
  skipUnderBytes?: number
  createBitmap?: (blob: Blob) => Promise<ImageBitmap>
  encodeJpeg?: (bitmap: ImageBitmap, width: number, height: number, quality: number) => Promise<Blob | null>
}

function jpegFileName(name: string) {
  const trimmed = name.trim() || 'image'
  return /\.[^.]+$/u.test(trimmed) ? trimmed.replace(/\.[^.]+$/u, '.jpg') : `${trimmed}.jpg`
}

function defaultEncodeJpeg(bitmap: ImageBitmap, width: number, height: number, quality: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return Promise.resolve(null)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(bitmap, 0, 0, width, height)
  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality)
  })
}

function defaultCreateBitmap(blob: Blob) {
  if (typeof createImageBitmap !== 'function') return Promise.reject(new Error('createImageBitmap_unavailable'))
  return createImageBitmap(blob)
}

export async function compressImagesForUpload(files: File[], options: CompressImageForUploadOptions = {}): Promise<File[]> {
  return Promise.all(files.map((file) => compressImageForUpload(file, options)))
}

export async function compressImageForUpload(file: File, options: CompressImageForUploadOptions = {}): Promise<File> {
  const type = file.type.toLowerCase()
  if (type && !COMPRESSIBLE_TYPES.has(type)) return file
  const skipUnderBytes = options.skipUnderBytes ?? IMAGE_UPLOAD_SKIP_UNDER_BYTES
  if (file.size <= skipUnderBytes) return file

  const maxEdge = options.maxEdge ?? IMAGE_UPLOAD_MAX_EDGE
  const quality = options.quality ?? IMAGE_UPLOAD_JPEG_QUALITY
  const createBitmap = options.createBitmap ?? defaultCreateBitmap
  const encodeJpeg = options.encodeJpeg ?? defaultEncodeJpeg

  let bitmap: ImageBitmap
  try {
    bitmap = await createBitmap(file)
  } catch {
    return file
  }
  try {
    if (Math.min(bitmap.width, bitmap.height) < MIN_IMAGE_UPLOAD_EDGE) return file
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height, 1))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const blob = await encodeJpeg(bitmap, width, height, quality)
    if (!blob || blob.size >= file.size) return file
    return new File([blob], jpegFileName(file.name), { type: 'image/jpeg', lastModified: file.lastModified })
  } catch {
    return file
  } finally {
    bitmap.close()
  }
}
