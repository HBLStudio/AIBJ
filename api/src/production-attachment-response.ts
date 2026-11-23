import type { FastifyReply, FastifyRequest } from 'fastify'
import type { AppConfig } from '../../shared/config.js'
import { imageContentType } from '../../shared/image-content-type.js'
import { sendAuthorizedImage } from './authorized-image-response.js'
import { sendProductionVideo } from './production-video-response.js'
import type { CachedFeishuMedia } from './feishu-media-cache.js'

const mp4Brands = new Set(['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'iso7', 'iso8', 'iso9', 'mp41', 'mp42', 'mp71', 'avc1', 'M4V ', 'MSNV', 'dash'])

function videoContentType(bytes: Buffer): string | null {
  if (bytes.length >= 16 && bytes.toString('ascii', 4, 8) === 'ftyp') {
    const length = bytes.readUInt32BE(0)
    if (length < 16 || length > bytes.length || (length - 16) % 4 !== 0) return null
    const brand = bytes.toString('ascii', 8, 12)
    if (brand === 'qt  ') return 'video/quicktime'
    if (mp4Brands.has(brand)) return 'video/mp4'
    for (let offset = 16; offset + 4 <= length; offset += 4) {
      if (mp4Brands.has(bytes.toString('ascii', offset, offset + 4))) return 'video/mp4'
    }
    if (/^3g[p2]/.test(brand)) return 'video/3gpp'
  }
  if (bytes.length >= 16 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'AVI ') return 'video/x-msvideo'
  if (bytes.length >= 16 && bytes.readUInt32BE(0) === 0x1a45dfa3
    && bytes.subarray(4, 4096).includes(Buffer.from('webm'))) return 'video/webm'
  return null
}

/** Only called after the order and the exact attachment membership are authorized. */
export function productionAttachmentFilename(payload: unknown, key: string) {
  if (!payload || typeof payload !== 'object') return '生产附件'
  const record = payload as Record<string, unknown>
  const fields = record.fields && typeof record.fields === 'object' ? record.fields as Record<string, unknown> : {}
  for (const bucket of [...Object.values(record), ...Object.values(fields)]) {
    if (!Array.isArray(bucket)) continue
    for (const item of bucket) {
      if (!item || typeof item !== 'object') continue
      if ([item.asset_id, item.file_token, item.attachmentToken, item.id].includes(key)
        && typeof item.name === 'string' && item.name.trim()) return item.name.trim()
    }
  }
  return '生产附件'
}

/** Never trust the upload's extension/MIME or a failed image conversion for inline safety. */
export function sendProductionAttachment(
  request: FastifyRequest, reply: FastifyReply, config: AppConfig, original: CachedFeishuMedia,
  cacheControl: string, filename: string, sourceStartedAt?: number,
) {
  const imageType = imageContentType(original.buffer)
  const contentType = imageType ?? videoContentType(original.buffer)
  const encodedName = encodeURIComponent(filename).replace(/[!'()*]/g, character => `%${character.charCodeAt(0).toString(16)}`)
  reply.header('x-content-type-options', 'nosniff')
    .header('content-security-policy', "sandbox; default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
    .header('content-disposition', `${contentType ? 'inline' : 'attachment'}; filename*=UTF-8''${encodedName}`)
  if (imageType) {
    return sendAuthorizedImage(request, reply, config, { ...original, contentType: imageType }, cacheControl, sourceStartedAt)
  }
  if (contentType) return sendProductionVideo(request, reply, original.buffer, contentType, cacheControl)
  // Active documents (including SVG/PDF) and unknown formats retain their exact
  // bytes, but can only be downloaded, even when a preview was requested.
  return reply.header('cache-control', cacheControl)
    .type(contentType ?? 'application/octet-stream').send(original.buffer)
}
