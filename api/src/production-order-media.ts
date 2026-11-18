import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { FEISHU_MEDIA_CACHE_CONTROL, downloadCachedFeishuMedia } from './feishu-media-cache.js'
import { productionAttachmentFilename, sendProductionAttachment } from './production-attachment-response.js'
import { loadProductionAttachmentOrder, productionAttachmentResponseGuard, sameAttachmentSession } from './production-attachment-access.js'
import { productionImageKeys } from './production-order-fields.js'
import { readStoredFileAsset } from './stored-file-asset.js'

const NOT_FOUND = 'feishu_attachment_not_found'

export async function registerProductionMediaRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  const guard = productionAttachmentResponseGuard()
  app.get<{ Params: { orderId: string; fileToken: string } }>(
    '/api/production-workspace/:orderId/images/:fileToken', { onSend: guard.onSend }, async (request, reply) => {
      const loaded = await loadProductionAttachmentOrder(request, config, pool, NOT_FOUND)
      if ('error' in loaded) return reply.code(loaded.status).send({ error: loaded.error })
      const fileToken = request.params.fileToken?.trim() ?? ''
      if (!fileToken || fileToken.length > 500 || !productionImageKeys(loaded.payload).has(fileToken)) {
        return reply.code(404).send({ error: NOT_FOUND })
      }
      guard.remember(request, async () => {
        const current = await loadProductionAttachmentOrder(request, config, pool, NOT_FOUND)
        if ('error' in current) return current
        if (!sameAttachmentSession(loaded.session, current.session)
          || !productionImageKeys(current.payload).has(fileToken)) return { status: 404, error: NOT_FOUND }
        return null
      })
      try {
        const sourceStartedAt = performance.now()
        const local = await readStoredFileAsset(loaded.pool, config, fileToken)
        if (local) {
          return sendProductionAttachment(request, reply, config, local, 'private, max-age=300', local.filename, sourceStartedAt)
        }
        const media = await downloadCachedFeishuMedia(config, fileToken)
        return sendProductionAttachment(request, reply, config, media, FEISHU_MEDIA_CACHE_CONTROL,
          productionAttachmentFilename(loaded.payload, fileToken), sourceStartedAt)
      } catch (error) {
        request.log.error({ err: error, orderId: request.params.orderId }, 'Production order image download failed')
        return reply.code(404).send({ error: NOT_FOUND })
      }
    },
  )
}
