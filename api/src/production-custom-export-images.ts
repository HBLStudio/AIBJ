import sharp from 'sharp'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { downloadCachedFeishuMedia } from './feishu-media-cache.js'
import { isStoredFileAssetId, readStoredFileAsset } from './stored-file-asset.js'

export type ProductionCustomExportAttachment = { fileToken: string; name: string; contentType?: string }
export type ProductionCustomExportAttachmentData = { buffer: Buffer; contentType?: string }
export type ProductionCustomExportImage = { buffer: Buffer; width: number; height: number }

// Unknown metadata is inspected after reading the attachment; known files and videos stay as names.
export function productionCustomExportIsImage(ref: { name?: string; contentType?: string }): boolean | undefined {
  const type = ref.contentType?.split(';')[0]?.trim().toLowerCase()
  if (type?.startsWith('image/')) return true
  const extension = /\.([a-z0-9]+)$/i.exec(ref.name ?? '')?.[1]?.toLowerCase()
  if (extension && /^(png|jpe?g|gif|webp|bmp|tiff?|avif|heic|heif|svg|ico)$/.test(extension)) return true
  if (type && type !== 'application/octet-stream') return false
  return extension ? false : undefined
}

export async function loadProductionCustomExportAttachment(pool: Pool, config: AppConfig, ref: ProductionCustomExportAttachment): Promise<ProductionCustomExportAttachmentData | null> {
  // A missing local asset must never be retried as a Feishu token.
  if (isStoredFileAssetId(ref.fileToken)) return readStoredFileAsset(pool, config, ref.fileToken)
  return downloadCachedFeishuMedia(config, ref.fileToken)
}

export async function prepareProductionCustomExportImage(buffer: Buffer): Promise<ProductionCustomExportImage> {
  if (!buffer.length || buffer.length > 20 * 1024 * 1024) throw new Error('image_size_invalid')
  const result = await sharp(buffer, { limitInputPixels: 40_000_000 })
    .rotate().resize({ width: 480, height: 320, fit: 'inside', withoutEnlargement: true })
    .png().toBuffer({ resolveWithObject: true })
  return { buffer: result.data, width: result.info.width, height: result.info.height }
}
