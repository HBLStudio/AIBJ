import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { MAX_FEISHU_MEDIA_DOWNLOAD_BYTES } from '../../shared/upload-limits.js'
import { downloadCachedFeishuMedia } from './feishu-media-cache.js'
import { readStoredFileAsset } from './stored-file-asset.js'
import type { ContractExportImage, ContractExportImageRef } from './contract-export-workbook.js'
import { resolveLaborImageDownloadExtra } from './labor-image-download-context.js'

function exportableImageBuffer(buffer: Buffer | undefined | null) {
  if (!buffer?.length || buffer.byteLength > MAX_FEISHU_MEDIA_DOWNLOAD_BYTES) return null
  return buffer
}

export async function loadExportImage(
  pool: Pool,
  config: AppConfig,
  attachment: ContractExportImageRef,
): Promise<ContractExportImage | null> {
  try {
    const local = await readStoredFileAsset(pool, config, attachment.assetId || attachment.fileToken)
    if (local) {
      const localBuffer = exportableImageBuffer(local.buffer)
      if (localBuffer) {
        return { buffer: localBuffer, contentType: local.contentType, name: attachment.name ?? local.filename }
      }
    }
    const extra = await resolveLaborImageDownloadExtra(config, attachment)
    const media = await downloadCachedFeishuMedia(config, attachment.fileToken, extra)
    const remoteBuffer = exportableImageBuffer(media?.buffer)
    if (!remoteBuffer || !media) return null
    return { buffer: remoteBuffer, contentType: media.contentType, name: attachment.name }
  } catch {
    return null
  }
}

