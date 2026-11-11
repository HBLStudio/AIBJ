import sharp from 'sharp'
import { MAX_FEISHU_MEDIA_DOWNLOAD_BYTES } from '../../shared/upload-limits.js'
import { decodeLaborListExportBmp } from './labor-list-export-bmp.js'

export type LaborListExportErrorCode = 'image_failed' | 'too_large' | 'invalid_data'
export class LaborListExportError extends Error {
  constructor(
    readonly code: LaborListExportErrorCode,
    readonly details: string,
    readonly recordIndex?: number,
  ) {
    super(code === 'image_failed' ? 'labor_list_export_image_unavailable'
      : code === 'too_large' ? 'labor_list_export_too_large' : 'labor_list_export_invalid_data')
    this.name = 'LaborListExportError'
  }

  get detail() { return this.details }
}

export type LaborListExportImageData = { buffer: Buffer; contentType?: string }
export type LaborListExportImage = { buffer: Buffer; width: number; height: number }

export async function prepareLaborListExportImage(buffer: Buffer): Promise<LaborListExportImage> {
  try {
    if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > MAX_FEISHU_MEDIA_DOWNLOAD_BYTES) throw new Error('invalid_image_size')
    const isBmp = buffer[0] === 0x42 && buffer[1] === 0x4d
    const decoded = isBmp ? decodeLaborListExportBmp(buffer) : null
    const source = decoded
      ? sharp(decoded.buffer, { raw: { width: decoded.width, height: decoded.height, channels: 4 }, limitInputPixels: 40_000_000 })
      : sharp(buffer, { limitInputPixels: 40_000_000, failOn: 'warning' })
    const metadata = await source.metadata()
    if (!decoded && !['jpeg', 'png', 'gif', 'webp'].includes(metadata.format ?? '')) throw new Error('unsupported_image')
    const result = await source.rotate()
      .resize({ width: 320, height: 240, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 84, chromaSubsampling: '4:4:4' }).toBuffer({ resolveWithObject: true })
    return { buffer: result.data, width: result.info.width, height: result.info.height }
  } catch {
    throw new LaborListExportError('image_failed', '产品图无法读取或转换，已取消整个导出，请重试。')
  }
}
