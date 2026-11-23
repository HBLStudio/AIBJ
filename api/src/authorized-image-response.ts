import { createHash } from 'node:crypto'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import type { FastifyReply, FastifyRequest } from 'fastify'
import sharp from 'sharp'
import type { AppConfig } from '../../shared/config.js'
import { MAX_FEISHU_MEDIA_DOWNLOAD_BYTES } from '../../shared/upload-limits.js'
import { decodeLaborListExportBmp } from './labor-list-export-bmp.js'
import { feishuMediaCache, type CachedFeishuMedia } from './feishu-media-cache.js'
import { createImagePreviewWork } from './image-preview-work.js'
import { createSharedImagePreviewWork } from './shared-image-preview-work.js'

export type ImagePreviewSize = 'thumb' | 'detail'
const PREVIEW_SIZES = { thumb: 256, detail: 1280 } as const
const PREVIEW_VERSION = 'v1'
const MAX_PIXELS = 40_000_000
const MAX_SYNC_BMP_PIXELS = 1_000_000
const previewWork = createImagePreviewWork()
// Joining an in-flight cache conversion still holds this request's source
// buffer. Account for every caller, including duplicate images and cache hits.
const previewResponses = createSharedImagePreviewWork<CachedFeishuMedia>()

export function parseImagePreview(query: unknown): ImagePreviewSize | null {
  const value = query && typeof query === 'object' ? (query as { preview?: unknown }).preview : undefined
  return value === 'thumb' || value === 'detail' ? value : null
}

function animatedPng(buffer: Buffer) {
  if (buffer.length < 20 || !buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return false
  let chunks = 0
  for (let at = 8; at + 12 <= buffer.length;) {
    if (++chunks > 1024) return true
    const length = buffer.readUInt32BE(at)
    if (length > buffer.length - at - 12) return false
    const type = buffer.toString('ascii', at + 4, at + 8)
    if (type === 'acTL' || type === 'fdAT') return true
    // APNG requires acTL before the first IDAT; avoid scanning pixel payloads.
    if (type === 'IDAT' || type === 'IEND') break
    at += length + 12
  }
  return false
}

/** Derived display bytes only. Every caller keeps the original for downloads and exports. */
export async function prepareImagePreview(media: CachedFeishuMedia, size: ImagePreviewSize, signal?: AbortSignal): Promise<CachedFeishuMedia> {
  if (!media.buffer.length || media.buffer.length > MAX_FEISHU_MEDIA_DOWNLOAD_BYTES
    || /(?:svg|gif)/i.test(media.contentType) || animatedPng(media.buffer)) return media
  const isBmp = media.buffer[0] === 0x42 && media.buffer[1] === 0x4d
  // The historical decoder is synchronous. Large palettes can expand a small
  // upload into hundreds of MB, so keep those sources on the original path.
  if (isBmp && (media.buffer.length < 54 || media.buffer.readInt32LE(18) * Math.abs(media.buffer.readInt32LE(22)) > MAX_SYNC_BMP_PIXELS)) return media
  return previewWork.run(media.buffer.length, async () => {
    try {
      const bmp = isBmp ? decodeLaborListExportBmp(media.buffer) : null
      const source = bmp
        ? sharp(bmp.buffer, { raw: { width: bmp.width, height: bmp.height, channels: 4 }, limitInputPixels: MAX_PIXELS })
        : sharp(media.buffer, { limitInputPixels: MAX_PIXELS, failOn: 'warning' })
      const metadata = await source.metadata()
      if ((!bmp && !['jpeg', 'png', 'webp'].includes(metadata.format ?? '')) || (metadata.pages ?? 1) > 1) return media
      const buffer = await source.rotate().resize({
        width: PREVIEW_SIZES[size], height: PREVIEW_SIZES[size], fit: 'inside', withoutEnlargement: true,
      }).webp({ quality: size === 'thumb' ? 80 : 88 }).toBuffer()
      if (signal?.aborted) return media
      return { buffer, contentType: 'image/webp' }
    } catch {
      // A legacy or unsupported source must remain viewable through its original response.
      return media
    }
  }, media, signal)
}

class PreviewUnavailable extends Error {}

async function cachedPreview(config: AppConfig, media: CachedFeishuMedia, size: ImagePreviewSize, signal: AbortSignal) {
  if (signal.aborted) return { media, cache: null, shared: false }
  let digest = ''
  const cache = feishuMediaCache(path.join(config.BUSINESS_DATA_DIR, 'image-preview-cache-v1'), {
    maxEntries: 128, maxBytes: 16 * 1024 * 1024, maxDiskBytes: 128 * 1024 * 1024, maxDiskEntries: 4000,
  })
  try {
    const result = await previewResponses.run(() => {
      digest = createHash('sha256').update(media.buffer).digest('hex')
      return JSON.stringify([config.BUSINESS_DATA_DIR, digest, size])
    }, media.buffer.length,
      sharedSignal => cache.load(digest, `${PREVIEW_VERSION}:${size}`, async () => {
        const result = await prepareImagePreview(media, size, sharedSignal)
        if (result === media || sharedSignal.aborted) throw new PreviewUnavailable()
        return result
      }), signal)
    return { media: result.value ?? media, cache: cache.statsSnapshot(), shared: result.joined }
  } catch {
    // Do not duplicate originals in the preview cache, or fail the authorized original.
    return { media, cache: cache.statsSnapshot(), shared: false }
  }
}

function matchesEtag(value: unknown, etag: string) {
  return typeof value === 'string' && value.split(',').some(part => {
    const tag = part.trim().replace(/^W\//, '')
    return tag === '*' || tag === etag
  })
}

/** Must only be reached after current session, business scope and attachment membership checks. */
export async function sendAuthorizedImage(
  request: FastifyRequest, reply: FastifyReply, config: AppConfig, original: CachedFeishuMedia,
  originalCacheControl: string, sourceStartedAt?: number,
) {
  const size = parseImagePreview(request.query)
  const sourceMs = sourceStartedAt === undefined ? null : Math.max(0, performance.now() - sourceStartedAt)
  if (!size) {
    if (sourceMs !== null) reply.header('server-timing', `image_source;dur=${sourceMs.toFixed(1)}`)
    return reply.header('cache-control', originalCacheControl).type(original.contentType).send(original.buffer)
  }
  const started = performance.now()
  const abort = new AbortController()
  const disconnected = () => { if (!reply.raw.writableEnded) abort.abort() }
  request.raw.once('aborted', disconnected)
  reply.raw.once('close', disconnected)
  if (request.raw.aborted || reply.raw.destroyed) abort.abort()
  let result: Awaited<ReturnType<typeof cachedPreview>>
  try {
    result = await cachedPreview(config, original, size, abort.signal)
  }
  finally {
    request.raw.off('aborted', disconnected)
    reply.raw.off('close', disconnected)
  }
  // Complete Fastify's response lifecycle after this handler's work finishes.
  // Returning an unsent reply skips onSend/onResponse on a dead socket and
  // leaves the application's drain counter permanently occupied.
  if (abort.signal.aborted) return reply.send()
  const previewMs = performance.now() - started
  const media = result.media
  const timings = [`image_preview;dur=${previewMs.toFixed(1)}`]
  if (sourceMs !== null) timings.unshift(`image_source;dur=${sourceMs.toFixed(1)}`)
  reply.header('server-timing', timings.join(', '))
  // A revalidation request still traverses the normal authorization and exact attachment checks.
  reply.header('cache-control', 'private, no-cache')
  const etag = `"${createHash('sha256').update(media.buffer).digest('hex')}"`
  reply.header('etag', etag)
  const log = {
    preview: size, sourceBytes: original.buffer.length, responseBytes: media.buffer.length,
    previewMs: Math.round(previewMs), fallback: media === original, cache: result.cache, shared: result.shared,
  }
  request.log.debug(log, 'Authorized image preview completed')
  if (previewMs >= 1000) request.log.info(log, 'Authorized image preview was slow')
  if (matchesEtag(request.headers['if-none-match'], etag)) return reply.code(304).send()
  return reply.type(media.contentType).send(media.buffer)
}
