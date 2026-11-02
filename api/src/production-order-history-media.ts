import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { productionWorkspaceVisibleSql } from '../../shared/production-workspace-views.js'
import { getSessionUser } from './feishu-auth.js'
import { applyProductionVisibility, getProductionWorkspaceRoles, hasProductionWorkspaceAccess } from './production-order-access.js'
import { productionHistoryAttachment, type HistoryAuditRow } from './production-order-history.js'
import { readStoredFileAsset } from './stored-file-asset.js'
import { downloadCachedFeishuMedia } from './feishu-media-cache.js'

const paramsSchema = z.object({
  orderId: z.string().uuid(), entryId: z.string().uuid(),
  field: z.string().min(1).max(80), side: z.enum(['before', 'after']),
  index: z.coerce.number().int().min(0).max(1000),
})
type MediaDependencies = { readLocal: typeof readStoredFileAsset; downloadRemote: typeof downloadCachedFeishuMedia }

export async function registerProductionHistoryMediaRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null, media: MediaDependencies = { readLocal: readStoredFileAsset, downloadRemote: downloadCachedFeishuMedia }) {
  app.get<{ Params: z.input<typeof paramsSchema> }>('/api/production-workspace/:orderId/history/:entryId/attachments/:field/:side/:index', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const parsed = paramsSchema.safeParse(request.params)
    if (!parsed.success) return reply.code(404).send({ error: 'production_history_attachment_not_found' })
    const params = parsed.data
    try {
      const roles = await getProductionWorkspaceRoles(pool, session)
      if (!hasProductionWorkspaceAccess(roles)) return reply.code(403).send({ error: 'production_workspace_forbidden' })
      const conditions = ['po.id = $1', 'po.deleted_at IS NULL', productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY)]
      const values: Array<string | number | string[]> = [params.orderId]
      applyProductionVisibility(conditions, values, roles, session.unionId)
      const record = await pool.query('SELECT po.id FROM production_orders po WHERE ' + conditions.join(' AND ') + ' LIMIT 1', values)
      if (!record.rows.length) return reply.code(404).send({ error: 'production_history_attachment_not_found' })
      const audit = await pool.query<HistoryAuditRow>(
        "SELECT id::text, action, before_value, after_value FROM audit_logs WHERE id = $1 AND entity_type = 'production_order' AND entity_id = $2 LIMIT 1",
        [params.entryId, params.orderId],
      )
      const file = audit.rows[0] ? productionHistoryAttachment(audit.rows[0], params.field, params.side, params.index) : null
      if (!file) return reply.code(404).send({ error: 'production_history_attachment_not_found' })
      // Only identifiers in this order's saved audit snapshot may reach storage.
      const content = file.assetId ? await media.readLocal(pool, config, file.assetId) : file.fileToken ? await media.downloadRemote(config, file.fileToken) : null
      if (!content) return reply.code(404).send({ error: 'production_history_attachment_not_found' })
      const inline = /^(image\/(png|jpeg|gif|webp|avif|bmp|heic|heif)|video\/[\w.+-]+|application\/pdf)$/i.test(content.contentType)
      reply.header('cache-control', 'private, max-age=300').header('x-content-type-options', 'nosniff')
        .header('content-disposition', (inline ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(file.name))
        .type(content.contentType)
      return reply.send(content.buffer)
    } catch (error) {
      request.log.error({ err: error, orderId: params.orderId, entryId: params.entryId }, 'Production history attachment read failed')
      return reply.code(500).send({ error: 'production_history_attachment_unavailable', requestId: request.id })
    }
  })
}
