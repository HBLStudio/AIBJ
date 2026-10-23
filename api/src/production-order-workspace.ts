import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { isMobileProductionRequest } from '../../shared/production-media.js'
import {
isProductionAction,
productionActionsFor,
productionCreateMethodLabel,
productionIsComplete,
productionIsVoid,
productionWorkspaceVisibleSql
} from '../../shared/production-order-workflow.js'
import { getSessionUser } from './feishu-auth.js'
import { FEISHU_MEDIA_CACHE_CONTROL, downloadCachedFeishuMedia } from './feishu-media-cache.js'
import { getPolicyActionKeys } from './permission-policies.js'
import {
applyProductionVisibility,
getProductionWorkspaceRoles,
hasProductionWorkspaceAccess,
} from './production-order-access.js'
import { applyProductionAction } from './production-order-actions.js'
import {
firstProductionImage,
productionAttachmentImages,
productionImageKeys,
productionListSku,
productionListStatus,
} from './production-order-fields.js'
import { registerProductionListRoutes } from './production-order-list-routes.js'
import { notifyProductionAction } from './production-order-notifications.js'
import { readStoredFileAsset } from './stored-file-asset.js'
import { productionDetailActionCapabilities, productionDetailFieldPermissions, productionDetailPayloadForRole } from './production-order-detail.js'
import { productionCurrentQuoteLateralSql, productionSyncStatusSql } from './production-order-list-query.js'


const actionSchema = z.object({
  action: z.string().trim().min(1).max(40),
  reason: z.string().trim().max(4000).optional(),
  cadResult: z.string().trim().max(20).optional(),
  sampleResult: z.string().trim().max(20).optional(),
  shipped: z.string().trim().max(20).optional(),
  orderType: z.string().trim().max(10).optional(),
  orderQuantity: z.number().nonnegative().nullable().optional(),
  handlerId: z.string().trim().max(200).optional(),
  urgency: z.string().trim().max(20).optional(),
  remakeResult: z.string().trim().max(40).optional(),
  supplier: z.string().trim().max(200).optional(),
  quoterUnionId: z.string().trim().max(200).optional(),
  needLaborConfirmation: z.boolean().optional(),
})

function statusCode(error: unknown) {
  return (error as { statusCode?: number }).statusCode ?? 500
}

export async function registerProductionWorkspaceRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  await registerProductionListRoutes(app, config, pool)


  app.get<{ Params: { orderId: string } }>('/api/production-workspace/:orderId', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getProductionWorkspaceRoles(pool, session)
    if (!hasProductionWorkspaceAccess(roles)) return reply.code(403).send({ error: 'production_workspace_forbidden' })
    const conditions = ['po.deleted_at IS NULL', 'po.id = $1', productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY)]
    const values: Array<string | number | string[]> = [request.params.orderId]
    applyProductionVisibility(conditions, values, roles, session.unionId)
    const result = await pool.query(
      `SELECT po.id, po.feishu_record_id, po.sku, po.create_method, po.order_type, po.cad_result, po.cad_confirmed_at::text,
              sku_quote.payload #>> '{fields,SKU}' AS quote_sku,
              po.sample_result, po.sample_confirmed_at::text, po.sample_returned_at::text, po.remake_result, po.shipped,
              po.void_status, po.workflow_status, po.handler_union_id, follower.name AS handler_name, po.salesperson_union_id,
              sales.name AS salesperson_name, po.payload, ${productionSyncStatusSql} AS sync_status, po.created_at::text,
              po.payload->>'productionRequirements' AS production_requirements,
              po.payload->>'quoteDetails' AS quote_details,
              po.payload->>'urgency' AS urgency,
              po.payload->>'remark' AS remark,
              quoter.feishu_union_id AS quoter_union_id, quoter.name AS quoter_name,
              purchaser.feishu_union_id AS purchaser_union_id, purchaser.name AS purchaser_name,
              COALESCE(current_pq.ambiguous, false) AS related_quote_ambiguous,
              COALESCE((
                SELECT json_agg(json_build_object(
                  'action', event.action,
                  'actorUnionId', event.actor_union_id,
                  'actorName', event.actor_name,
                  'actorAvatarUrl', event.actor_avatar_url,
                  'createdAt', event.created_at
                ) ORDER BY event.created_at ASC, event.event_id ASC)
                  FROM (
                    SELECT a.id AS event_id, a.action, u.feishu_union_id AS actor_union_id, COALESCE(u.name, a.acting_as_role, '系统') AS actor_name, u.avatar_url AS actor_avatar_url, a.created_at
                      FROM audit_logs a
                      LEFT JOIN users u ON u.id = a.actor_id
                     WHERE a.entity_type = 'production_order'
                       AND a.entity_id = po.id
                       AND a.action LIKE 'production_order.%'
                    UNION ALL
                    SELECT a.id AS event_id, a.action, u.feishu_union_id AS actor_union_id, COALESCE(u.name, a.acting_as_role, '系统') AS actor_name, u.avatar_url AS actor_avatar_url, a.created_at
                      FROM audit_logs a
                      JOIN labor_fee_confirmations l ON l.id = a.entity_id
                      JOIN production_quotes pq ON pq.id = l.production_quote_id
                      LEFT JOIN users u ON u.id = a.actor_id
                     WHERE a.entity_type = 'labor_fee_confirmation'
                       AND a.action IN ('labor.approve')
                       AND (pq.production_order_id = po.id OR (po.feishu_record_id IS NOT NULL AND pq.production_record_id = po.feishu_record_id))
                    UNION ALL
                    SELECT a.id AS event_id, a.action, u.feishu_union_id AS actor_union_id, COALESCE(u.name, a.acting_as_role, '系统') AS actor_name, u.avatar_url AS actor_avatar_url, a.created_at
                      FROM audit_logs a
                      JOIN supplier_contracts c ON c.id = a.entity_id
                      JOIN production_quotes pq ON pq.id = c.production_quote_id
                      LEFT JOIN users u ON u.id = a.actor_id
                     WHERE a.entity_type = 'supplier_contract'
                       AND a.action = 'contract.export'
                       AND (pq.production_order_id = po.id OR (po.feishu_record_id IS NOT NULL AND pq.production_record_id = po.feishu_record_id))
                  ) event
              ), '[]'::json) AS workflow_events,
              (
                SELECT MAX(c.payload #>> '{fields,合同导出时间}')
                  FROM production_quotes pq
                  JOIN supplier_contracts c ON c.production_quote_id = pq.id AND c.deleted_at IS NULL
                 WHERE pq.id = current_pq.id AND pq.contract_status IN ('已下发', '已变更')
              ) AS contract_exported_at
         FROM production_orders po
         LEFT JOIN quotes sku_quote ON sku_quote.id = po.quote_id
         LEFT JOIN users follower ON follower.feishu_union_id = po.handler_union_id
         LEFT JOIN users sales ON sales.feishu_union_id = po.salesperson_union_id
         ${productionCurrentQuoteLateralSql('po')}
         LEFT JOIN users quoter ON quoter.feishu_union_id = CASE WHEN current_pq.id IS NULL THEN NULLIF(BTRIM(po.payload->>'quoterUnionId'), '') ELSE current_pq.effective_quoter_union_id END
         LEFT JOIN users purchaser ON purchaser.feishu_union_id = CASE WHEN current_pq.id IS NULL THEN NULLIF(BTRIM(po.payload->>'purchaserUnionId'), '') ELSE current_pq.purchaser_union_id END
        WHERE ${conditions.join(' AND ')}
        LIMIT 1`,
      values,
    )
    const row = result.rows[0]
    if (!row) return reply.code(404).send({ error: 'production_order_not_found' })
    const canSeeSupplier = roles.has('super_admin') || !roles.has('sales')
    // Business users only receive the follower SKU after procurement has issued the order.
    const canSeeFollowerSku = roles.has('super_admin') || !roles.has('sales') || Boolean(row.contract_exported_at)
    const payload = productionDetailPayloadForRole(row.payload, canSeeSupplier, canSeeFollowerSku)
    const sku = productionListSku({
      sku: row.sku,
      payloadSku: typeof payload.sku === 'string' ? payload.sku : null,
      quoteSku: row.quote_sku,
    })
    const state = {
      createMethod: row.create_method,
      orderType: row.order_type,
      voidStatus: row.void_status,
      cadResult: row.cad_result,
      sampleResult: row.sample_result,
      remakeResult: row.remake_result,
      shipped: row.shipped,
      contractExportedAt: row.contract_exported_at,
      handlerUnionId: row.handler_union_id,
      orderQuantity: null,
      workflowStatus: row.workflow_status,
    }
    const voided = productionIsVoid(state)
    const complete = productionIsComplete(state)
    const actionKeys = await getPolicyActionKeys(pool, session, 'production')
    const isSuperAdmin = roles.has('super_admin')
    const isSalesOwner = roles.has('sales') && row.salesperson_union_id === session.unionId
    const isAssignedFollower = roles.has('order_follower') && (row.handler_union_id === session.unionId || payload.handlerId === session.unionId)
    const fieldPermissions = productionDetailFieldPermissions({
      salesPolicy: actionKeys.has('production.order.edit_sales'),
      followerPolicy: actionKeys.has('production.order.edit_follower'),
      isSuperAdmin,
      isSalesOwner,
      isAssignedFollower,
      workflowStatus: productionListStatus({ createMethod: row.create_method, workflowStatus: row.workflow_status, handlerUnionId: row.handler_union_id, voided, complete, cadResult: row.cad_result, orderType: row.order_type, sampleResult: row.sample_result }),
    })
    const actionCapabilities = productionDetailActionCapabilities({ isSuperAdmin, isSalesOwner, isAssignedFollower })
    const allowedActions = productionActionsFor(state, {
      ...actionCapabilities,
    }).filter((action) => actionKeys.has(`production.${action}`))
    return {
      id: row.id,
      feishuRecordId: row.feishu_record_id,
      sku,
      image: firstProductionImage(row.id, payload.productImages)?.url ?? null,
      createMethod: row.create_method,
      createMethodLabel: productionCreateMethodLabel(row.create_method),
      orderType: row.order_type,
      status: productionListStatus({ createMethod: row.create_method, workflowStatus: row.workflow_status, handlerUnionId: row.handler_union_id, voided, complete, cadResult: row.cad_result, orderType: row.order_type, sampleResult: row.sample_result }),
      actions: allowedActions,
      canSeeSupplier,
      followerSkuVisible: canSeeFollowerSku,
      ...fieldPermissions,
      cadResult: row.cad_result,
      cadConfirmedAt: row.cad_confirmed_at,
      sampleResult: row.sample_result,
      sampleConfirmedAt: row.sample_confirmed_at,
      sampleReturnedAt: row.sample_returned_at,
      remakeResult: row.remake_result,
      shipped: row.shipped,
      voided,
      complete,
      voidStatus: row.void_status,
      urgency: row.urgency,
      remark: row.remark,
      productionRequirements: row.production_requirements,
      quoteDetails: row.quote_details,
      syncStatus: row.sync_status,
      skuSource: row.sku ? 'production_order' : (typeof payload.sku === 'string' && payload.sku.trim() ? 'production_payload' : row.quote_sku ? 'related_quote' : 'none'),
      relatedQuoteAmbiguous: row.related_quote_ambiguous,
      createdAt: row.created_at,
      payload,
      productImages: productionAttachmentImages(row.id, payload, 'productImages', '产品图片', '产品图'),
      cadImages: productionAttachmentImages(row.id, payload, 'cadImages', 'CAD图', 'CAD图'),
      sampleImages: productionAttachmentImages(row.id, payload, 'sampleImages', '样品实物图', '样品实物图'),
      workflowEvents: Array.isArray(row.workflow_events) ? row.workflow_events.filter((event: unknown): event is { action: string; actorUnionId: string | null; actorName: string | null; actorAvatarUrl: string | null; createdAt: string } => {
        if (!event || typeof event !== 'object' || Array.isArray(event)) return false
        const item = event as Record<string, unknown>
        return typeof item.action === 'string' && typeof item.createdAt === 'string'
      }) : [],
      handler: row.handler_union_id ? { unionId: row.handler_union_id, name: row.handler_name } : null,
      salesperson: row.salesperson_union_id ? { unionId: row.salesperson_union_id, name: row.salesperson_name } : null,
      quoter: row.quoter_union_id ? { unionId: row.quoter_union_id, name: row.quoter_name } : null,
      purchaser: row.purchaser_union_id ? { unionId: row.purchaser_union_id, name: row.purchaser_name } : null,
    }
  })

  app.get<{ Params: { orderId: string; fileToken: string } }>('/api/production-workspace/:orderId/images/:fileToken', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getProductionWorkspaceRoles(pool, session)
    if (!hasProductionWorkspaceAccess(roles)) return reply.code(403).send({ error: 'production_workspace_forbidden' })
    const fileToken = request.params.fileToken?.trim() ?? ''
    if (!fileToken || fileToken.length > 500) return reply.code(404).send({ error: 'feishu_attachment_not_found' })
    const conditions = ['po.deleted_at IS NULL', 'po.id = $1', productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY)]
    const values: Array<string | number | string[]> = [request.params.orderId]
    applyProductionVisibility(conditions, values, roles, session.unionId)
    const result = await pool.query<{ payload: unknown }>(
      `SELECT po.payload FROM production_orders po WHERE ${conditions.join(' AND ')} LIMIT 1`,
      values,
    )
    const payload = result.rows[0]?.payload
    if (!payload || !productionImageKeys(payload).has(fileToken)) return reply.code(404).send({ error: 'feishu_attachment_not_found' })
    try {
      const local = await readStoredFileAsset(pool, config, fileToken)
      if (local) {
        reply.header('cache-control', 'private, max-age=300').type(local.contentType)
        return reply.send(local.buffer)
      }
      const media = await downloadCachedFeishuMedia(config, fileToken)
      reply.header('cache-control', FEISHU_MEDIA_CACHE_CONTROL).type(media.contentType)
      return reply.send(media.buffer)
    } catch (error) {
      request.log.error({ err: error, orderId: request.params.orderId }, 'Production order image download failed')
      return reply.code(404).send({ error: 'feishu_attachment_not_found' })
    }
  })

  app.post<{ Params: { orderId: string }; Body: unknown }>('/api/production-workspace/:orderId/actions', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getProductionWorkspaceRoles(pool, session)
    if (!hasProductionWorkspaceAccess(roles)) return reply.code(403).send({ error: 'production_workspace_forbidden' })
    const parsed = actionSchema.safeParse(request.body ?? {})
    if (!parsed.success || !isProductionAction(parsed.data.action)) return reply.code(400).send({ error: 'production_order_action_invalid' })
    if (parsed.data.action === 'submit_sample_photos') {
      const userAgent = request.headers['user-agent'] ?? ''
      const mobileMarker = request.headers['x-aibj-mobile-production'] ?? ''
      const mobileMarkerValue = Array.isArray(mobileMarker) ? mobileMarker[0] ?? '' : mobileMarker
      if (!isMobileProductionRequest(userAgent, mobileMarkerValue)) {
        return reply.code(403).send({ error: 'production_order_mobile_required' })
      }
    }
    try {
      const result = await applyProductionAction(pool, request.params.orderId, session, parsed.data.action, parsed.data, config.PRODUCTION_WORKSPACE_TEST_ONLY)
      await notifyProductionAction(pool, config, {
        orderId: result.copiedOrderId ?? request.params.orderId,
        action: parsed.data.action,
        extra: parsed.data.cadResult || parsed.data.sampleResult || parsed.data.remakeResult,
        reason: parsed.data.reason,
        actorUnionId: session.unionId,
      })
      return result
    } catch (error) {
      return reply.code(statusCode(error)).send({ error: error instanceof Error ? error.message : 'production_order_action_failed' })
    }
  })

  app.post<{ Body: unknown }>('/api/production-workspace/batch', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getProductionWorkspaceRoles(pool, session)
    if (!hasProductionWorkspaceAccess(roles)) return reply.code(403).send({ error: 'production_workspace_forbidden' })
    const parsed = z.object({
      ids: z.array(z.string().trim().min(1).max(200)).min(1).max(100),
      action: z.string().trim().min(1).max(40),
      reason: z.string().trim().max(4000).optional(),
      cadResult: z.string().trim().max(20).optional(),
      sampleResult: z.string().trim().max(20).optional(),
      shipped: z.string().trim().max(20).optional(),
      orderType: z.string().trim().max(10).optional(),
      orderQuantity: z.number().nonnegative().nullable().optional(),
      handlerId: z.string().trim().max(200).optional(),
      urgency: z.string().trim().max(20).optional(),
      remakeResult: z.string().trim().max(40).optional(),
      supplier: z.string().trim().max(200).optional(),
      quoterUnionId: z.string().trim().max(200).optional(),
      needLaborConfirmation: z.boolean().optional(),
    }).safeParse(request.body ?? {})
    if (!parsed.success || !isProductionAction(parsed.data.action)) return reply.code(400).send({ error: 'production_order_action_invalid' })
    if (parsed.data.action === 'submit_sample_photos') {
      return reply.code(403).send({ error: 'production_order_mobile_required' })
    }
    const results: Array<{ id: string; ok: boolean; error?: string }> = []
    for (const id of parsed.data.ids) {
      try {
        const result = await applyProductionAction(pool, id, session, parsed.data.action, parsed.data, config.PRODUCTION_WORKSPACE_TEST_ONLY)
        await notifyProductionAction(pool, config, {
          orderId: result.copiedOrderId ?? id,
          action: parsed.data.action,
          extra: parsed.data.cadResult || parsed.data.sampleResult || parsed.data.remakeResult,
          reason: parsed.data.reason,
          actorUnionId: session.unionId,
        })
        results.push({ id, ok: true })
      } catch (error) {
        results.push({ id, ok: false, error: error instanceof Error ? error.message : 'production_order_action_failed' })
      }
    }
    return { results, ok: results.every((item) => item.ok) }
  })
}
