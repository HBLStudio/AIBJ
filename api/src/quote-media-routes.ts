import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { FEISHU_MEDIA_CACHE_CONTROL, downloadCachedFeishuMedia, readCachedFeishuMediaIfPresent } from './feishu-media-cache.js'
import { getSessionUnionId, getSessionUser } from './feishu-auth.js'
import { getQuoteByIdOrFeishu, readLocalQuoteAsset } from './quote-store.js'
import { quoteBelongsToScope, getQuoteScope } from './quote-access.js'
import { readLocalReferenceAsset } from './reference-data-images.js'
import { resolveReferenceImageDownload } from './stone-shape-catalog.js'
import { quotePayloadFields } from './quote-payload.js'
import { sendAuthorizedImage } from './authorized-image-response.js'

const MAX_QUOTE_IMAGE_CANDIDATES = 400
const MAX_IMAGE_TOKEN_LENGTH = 500

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

export function quoteImagePayloadContainsToken(value: unknown, targetToken: string) {
  if (!targetToken || targetToken.length > MAX_IMAGE_TOKEN_LENGTH || !Array.isArray(value)) return false
  return value.slice(0, MAX_QUOTE_IMAGE_CANDIDATES).some((item) => isObject(item) && item.file_token === targetToken)
}

export async function registerQuoteMediaRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Params: { recordId: string; fileToken: string } }>('/api/quotes/:recordId/images/:fileToken', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    if (!request.params.fileToken || request.params.fileToken.length > MAX_IMAGE_TOKEN_LENGTH) return reply.code(404).send({ error: 'feishu_attachment_not_found' })
    const scope = await getQuoteScope(pool, session)
    const quote = await getQuoteByIdOrFeishu(pool, request.params.recordId)
    if (!quote || !await quoteBelongsToScope(pool, scope, quote)) return reply.code(404).send({ error: 'feishu_attachment_not_found' })

    const sourceStartedAt = performance.now()
    const local = await readLocalQuoteAsset(pool, config, quote.id, request.params.fileToken, quote)
    if (local) {
      return sendAuthorizedImage(request, reply, config, local, 'private, max-age=300', sourceStartedAt)
    }

    const fields = quotePayloadFields(quote.payload)
    if (![fields.产品图片, fields.CAD图].some((images) => quoteImagePayloadContainsToken(images, request.params.fileToken))) return reply.code(404).send({ error: 'feishu_attachment_not_found' })
    try {
      const media = await downloadCachedFeishuMedia(config, request.params.fileToken)
      return sendAuthorizedImage(request, reply, config, media, FEISHU_MEDIA_CACHE_CONTROL, sourceStartedAt)
    } catch (error) {
      request.log.error({ err: error, recordId: request.params.recordId }, 'Quote image download failed')
      return reply.code(404).send({ error: 'feishu_attachment_not_found' })
    }
  })

  app.get<{ Params: { category: string; businessId: string; fileToken: string } }>('/api/reference-records/:category/:businessId/images/:fileToken', async (request, reply) => {
    if (!await getSessionUnionId(request, config, pool)) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    if (!request.params.fileToken || request.params.fileToken.length > MAX_IMAGE_TOKEN_LENGTH) return reply.code(404).send({ error: 'reference_image_not_found' })
    const resolved = await resolveReferenceImageDownload(pool, request.params.category, request.params.businessId, request.params.fileToken)
    if (!resolved) {
      return reply.code(404).send({ error: 'reference_image_not_found' })
    }
    try {
      const sourceStartedAt = performance.now()
      if ('assetId' in resolved.download) {
        const local = await readLocalReferenceAsset(pool, config, resolved.category, resolved.businessId, resolved.download.assetId)
        if (!local) return reply.code(404).send({ error: 'reference_image_not_found' })
        return sendAuthorizedImage(request, reply, config, local, 'private, max-age=300', sourceStartedAt)
      }
      const media = await readCachedFeishuMediaIfPresent(config, resolved.download.token, resolved.download.extra)
      if (!media) return reply.code(404).send({ error: 'reference_image_not_found' })
      return sendAuthorizedImage(request, reply, config, media, FEISHU_MEDIA_CACHE_CONTROL, sourceStartedAt)
    } catch (error) {
      request.log.error({ err: error, category: request.params.category, businessId: request.params.businessId }, 'Reference image download failed')
      return reply.code(404).send({ error: 'reference_image_not_found' })
    }
  })
}
