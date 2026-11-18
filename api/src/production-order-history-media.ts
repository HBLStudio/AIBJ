import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { loadProductionAttachmentOrder, productionAttachmentResponseGuard, sameAttachmentSession } from './production-attachment-access.js'
import { productionHistoryAttachment, type HistoryAuditRow } from './production-order-history.js'
import { readStoredFileAsset } from './stored-file-asset.js'
import { downloadCachedFeishuMedia } from './feishu-media-cache.js'
import { sendProductionAttachment } from './production-attachment-response.js'

const paramsSchema = z.object({
  orderId: z.string().uuid(), entryId: z.string().uuid(),
  field: z.string().min(1).max(80), side: z.enum(['before', 'after']),
  index: z.coerce.number().int().min(0).max(1000),
})
type MediaDependencies = { readLocal: typeof readStoredFileAsset; downloadRemote: typeof downloadCachedFeishuMedia }

export async function registerProductionHistoryMediaRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null, media: MediaDependencies = { readLocal: readStoredFileAsset, downloadRemote: downloadCachedFeishuMedia }) {
  const guard = productionAttachmentResponseGuard()
  app.get<{ Params: z.input<typeof paramsSchema> }>('/api/production-workspace/:orderId/history/:entryId/attachments/:field/:side/:index', { onSend: guard.onSend }, async (request, reply) => {
    const loaded = await loadProductionAttachmentOrder(request, config, pool, 'production_history_attachment_not_found')
    if ('error' in loaded) return reply.code(loaded.status).send({ error: loaded.error })
    const parsed = paramsSchema.safeParse(request.params)
    if (!parsed.success) return reply.code(404).send({ error: 'production_history_attachment_not_found' })
    const params = parsed.data
    try {
      const readAttachment = async () => {
        const audit = await loaded.pool.query<HistoryAuditRow>(
          "SELECT id::text, action, before_value, after_value FROM audit_logs WHERE id = $1 AND entity_type = 'production_order' AND entity_id = $2 LIMIT 1",
          [params.entryId, params.orderId],
        )
        return audit.rows[0] ? productionHistoryAttachment(audit.rows[0], params.field, params.side, params.index) : null
      }
      const file = await readAttachment()
      if (!file) return reply.code(404).send({ error: 'production_history_attachment_not_found' })
      guard.remember(request, async () => {
        const current = await loadProductionAttachmentOrder(request, config, pool, 'production_history_attachment_not_found')
        if ('error' in current) return current
        const attachment = await readAttachment()
        if (!sameAttachmentSession(loaded.session, current.session) || !attachment
          || file.assetId !== attachment.assetId || file.fileToken !== attachment.fileToken) {
          return { status: 404, error: 'production_history_attachment_not_found' }
        }
        return null
      })
      // Only identifiers in this order's saved audit snapshot may reach storage.
      const content = file.assetId ? await media.readLocal(loaded.pool, config, file.assetId) : file.fileToken ? await media.downloadRemote(config, file.fileToken) : null
      if (!content) return reply.code(404).send({ error: 'production_history_attachment_not_found' })
      return sendProductionAttachment(request, reply, config, content, 'private, max-age=300', file.name)
    } catch (error) {
      request.log.error({ err: error, orderId: params.orderId, entryId: params.entryId }, 'Production history attachment read failed')
      return reply.code(500).send({ error: 'production_history_attachment_unavailable', requestId: request.id })
    }
  })
}
