import { hasProductionFollowerRole } from '../../shared/production-following.js'
import { productionCanResubmit, productionDesignSalespersonSql, registerProductionResubmitRoute } from './production-order-resubmit.js'
import { productionDesignSyncActive } from './production-design-sync.js'
import { productionFinalCadActive, productionFinalCadReadPayload, productionFinalFromCadSql } from './production-final-cad.js'
import { productionListExtraValues } from './production-order-list-extra-fields.js'
import { registerProductionSupplierDraftRoute } from './production-supplier-draft.js'
import { registerProductionRowHeightRoute } from './production-order-row-height.js'
import { businessRecordIdSql } from './business-record-ids.js'
import { productionNeedsCadConfirmation } from '../../shared/production-entry.js'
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
import { sendAuthorizedImage } from './authorized-image-response.js'
import { getPolicyActionKeys } from './permission-policies.js'
import {
applyProductionVisibility,
canCreateProductionOrder,
getProductionWorkspaceRoles,
hasProductionWorkspaceAccess,
productionAssignmentSubmitted,
} from './production-order-access.js'
import { applyProductionAction } from './production-order-actions.js'
import {
firstProductionImage,
productionAttachmentImages,
productionImageKeys,
productionListSku,
productionListOutcome,
productionListStatus,
} from './production-order-fields.js'
import { registerProductionListRoutes } from './production-order-list-routes.js'
import { registerProductionMediaTaskRoutes } from './production-media-tasks.js'
import { notifyProductionAction } from './production-order-notifications.js'
import { readStoredFileAsset } from './stored-file-asset.js'
import { productionDetailActionCapabilities, productionDetailFieldPermissions, productionDetailPayloadForRole } from './production-order-detail.js'
import { productionActorOwnsBothFields, productionMabangNumberEditable } from '../../shared/production-field-editing.js'
import { canSeeProductionConfirmedLaborFee } from '../../shared/production-list-fields.js'
import { productionCurrentQuoteLateralSql, productionLaborReviewSubmittedSql, productionSyncStatusSql, productionSaleCurrencySql } from './production-order-list-query.js'
import { productionWorkflowEventsSql, productionSourceSkipLaborSql, productionWorkflowEvents } from './production-workflow-events.js'
import { registerProductionHandlerAssignmentRoute } from './production-handler-assignment.js'
import { registerProductionAssignmentDraftRoute } from './production-assignment-draft.js'
import { registerProductionHistoryRoute } from './production-order-history-routes.js'
import { registerProductionPersonalViewRoutes } from './production-personal-views.js'
import { registerProductionPublicColumnRoutes } from './production-public-columns.js'
import { getProductionSameOwnerPolicy, productionRecordAccess } from './production-same-owner-access.js'


const actionSchema = z.object({
  action: z.string().trim().min(1).max(40),
  reason: z.string().trim().max(4000).optional(),
  expectedVoidMode: z.enum(['direct', 'request', 'confirm', 'design']).optional(),
  returnToStatus: z.string().trim().max(40).optional(),
  cadResult: z.string().trim().max(20).optional(),
  sampleResult: z.string().trim().max(20).optional(),
  shipped: z.string().trim().max(20).optional(),
  orderType: z.string().trim().max(10).optional(),
  needsCadConfirmation: z.boolean().optional(),
  needsMold: z.boolean().optional(),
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
  registerProductionResubmitRoute(app, config, pool)
  await registerProductionListRoutes(app, config, pool)
  await registerProductionMediaTaskRoutes(app, config, pool)
  await registerProductionHandlerAssignmentRoute(app, config, pool)
  await registerProductionAssignmentDraftRoute(app, config, pool)
  await registerProductionSupplierDraftRoute(app, config, pool)
  await registerProductionRowHeightRoute(app, config, pool)
  await registerProductionHistoryRoute(app, config, pool)
  await registerProductionPersonalViewRoutes(app, config, pool)
  await registerProductionPublicColumnRoutes(app, config, pool)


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
      `SELECT po.id, po.feishu_record_id, ${businessRecordIdSql('production', 'po.id')} AS business_id, po.sku, po.create_method, po.order_type, po.cad_result, po.cad_confirmed_at::text,
              sku_quote.payload #>> '{fields,SKU}' AS quote_sku,
              ${productionDesignSalespersonSql()} AS design_salesperson,
              COALESCE(NULLIF(BTRIM(po.payload->>'material'), ''), NULLIF(BTRIM(po.payload #>> '{fields,材质}'), ''),
                NULLIF(BTRIM(sku_quote.payload #>> '{fields,材质}'), ''), (
                  SELECT NULLIF(BTRIM(pq.payload #>> '{fields,材质}'), '') FROM production_quotes pq
                   WHERE pq.deleted_at IS NULL AND (pq.production_order_id = po.id OR pq.production_record_id = po.feishu_record_id)
                   ORDER BY pq.updated_at DESC, pq.id DESC LIMIT 1
                )) AS material,
              po.sample_result, po.sample_confirmed_at::text, po.sample_returned_at::text, po.remake_result, po.shipped,
              po.void_status, po.workflow_status, po.handler_union_id, follower.name AS handler_name, po.salesperson_union_id,
              sales.name AS salesperson_name, po.payload, ${productionFinalFromCadSql()} AS final_confirmation_from_cad, ${productionSyncStatusSql} AS sync_status, po.created_at::text, po.updated_at::text,
              po.payload->>'productionRequirements' AS production_requirements,
              po.payload->>'quoteDetails' AS quote_details,
              po.payload->>'urgency' AS urgency,
              po.payload->>'remark' AS remark,
              NULLIF(BTRIM(po.payload->>'salePrice'), '') AS sale_price,
              ${productionSaleCurrencySql} AS sale_currency,
              NULLIF(BTRIM(po.payload->>'saleExchangeRate'), '') AS sale_exchange_rate,
              COALESCE(NULLIF(BTRIM(po.payload->>'salePriceRmb'), ''), NULLIF(BTRIM(po.payload->>'salePrice'), '')) AS sale_price_rmb,
              quoter.feishu_union_id AS quoter_union_id, quoter.name AS quoter_name,
              purchaser.feishu_union_id AS purchaser_union_id, purchaser.name AS purchaser_name,
              COALESCE(current_pq.ambiguous, false) AS related_quote_ambiguous,
              current_pq.labor_status,
              ${productionLaborReviewSubmittedSql} AS labor_review_submitted,
              COALESCE(current_pq.contract_previously_issued, false) AS contract_previously_issued,
              ${productionWorkflowEventsSql('po')} AS workflow_events,
              ${productionSourceSkipLaborSql('po')} AS source_skip_labor_confirmation,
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
    const currentKeys = await getPolicyActionKeys(pool, session, 'production')
    const handlerId = row.handler_union_id || (typeof row.payload?.handlerId === 'string' ? row.payload.handlerId : null)
    const access = productionRecordAccess(roles, currentKeys, session.unionId, row.salesperson_union_id, handlerId,
      await getProductionSameOwnerPolicy(pool, session, roles, currentKeys))
    const recordRoles = access.roles
    const actionKeys = access.actionKeys
    const workspaceEditor = roles.has('workspace_editor')
    const canSeeSupplier = roles.has('super_admin') || roles.has('workspace_reader') || workspaceEditor || !roles.has('sales') || Boolean(access.sameOwnerAccess)
    // Business users only receive the follower SKU after procurement has issued the order.
    const canSeeFollowerSku = canSeeSupplier || Boolean(row.contract_exported_at)
    const finalFromCad = productionFinalCadActive(row, row.payload ?? {})
    const payload = productionDetailPayloadForRole(productionFinalCadReadPayload(row.payload, finalFromCad), canSeeSupplier, canSeeFollowerSku, canSeeProductionConfirmedLaborFee(roles))
    const sku = payload.designSourceSync === true && Object.hasOwn(payload, 'sku') ? String(payload.sku ?? '') : productionListSku({
      sku: row.sku,
      payloadSku: typeof payload.sku === 'string' ? payload.sku : null,
      quoteSku: row.quote_sku,
      followerSku: typeof payload.followerSku === 'string' ? payload.followerSku : null,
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
      contractPreviouslyIssued: row.contract_previously_issued,
      isLocalProduction: row.feishu_record_id == null,
      hasFollowerSku: Boolean(typeof payload.followerSku === 'string' && payload.followerSku.trim()),
      relatedQuoteAmbiguous: row.related_quote_ambiguous,
      handlerUnionId: row.handler_union_id || (typeof payload.handlerId === 'string' ? payload.handlerId : null),
      salespersonUnionId: row.salesperson_union_id,
      orderQuantity: null,
      workflowStatus: row.workflow_status,
      laborStatus: row.labor_status,
      laborReviewSubmitted: row.labor_review_submitted === true,
      needsCadConfirmation: productionNeedsCadConfirmation(payload),
    }
    const voided = productionIsVoid(state)
    const complete = productionIsComplete(state)
    const isSuperAdmin = roles.has('super_admin')
    const isSalesOwner = canCreateProductionOrder(recordRoles) && row.salesperson_union_id === session.unionId
    const isAssignedFollower = hasProductionFollowerRole(recordRoles) && (row.handler_union_id || payload.handlerId) === session.unionId && productionAssignmentSubmitted(row.workflow_status, row.salesperson_union_id, session.unionId)
    const sameOwnerFollower = productionActorOwnsBothFields(row.salesperson_union_id, row.handler_union_id || (typeof payload.handlerId === 'string' ? payload.handlerId : null), session.unionId)
    const statusInput = { createMethod: row.create_method, workflowStatus: row.workflow_status, salespersonUnionId: row.salesperson_union_id, handlerUnionId: state.handlerUnionId, remakeResult: row.remake_result, voided, complete, cadResult: row.cad_result, orderType: row.order_type, sampleResult: row.sample_result, needsCadConfirmation: productionNeedsCadConfirmation(payload) }
    const fieldPermissions = productionDetailFieldPermissions({
      salesPolicy: actionKeys.has('production.order.edit_sales'),
      followerPolicy: actionKeys.has('production.order.edit_follower'),
      isSuperAdmin,
      isSalesOwner,
      isAssignedFollower,
      sameOwnerFollower,
      workspaceEditor,
      workflowStatus: productionListStatus(statusInput),
    })
    const actionCapabilities = productionDetailActionCapabilities({ isSuperAdmin, isSalesOwner, isAssignedFollower })
    const allowedActions = productionActionsFor(state, {
      ...actionCapabilities,
    }).filter((action) => actionKeys.has(`production.${action}`))
    return {
      id: row.id,
      designSalesperson: row.design_salesperson === true,
      canResubmit: productionCanResubmit({ roles, actionKeys, unionId: session.unionId, salespersonUnionId: row.salesperson_union_id, voided, remakeResult: row.remake_result }),
      designSourceSync: productionDesignSyncActive(payload, row.salesperson_union_id, handlerId),
      finalConfirmationFromCad: finalFromCad,
      ...productionListExtraValues(row.id, payload, canSeeSupplier, canSeeProductionConfirmedLaborFee(roles)),
      material: row.material ?? null,
      supplier: canSeeSupplier && typeof payload.supplier === 'string' ? payload.supplier : null,
      businessId: row.business_id ?? null,
      feishuRecordId: row.feishu_record_id,
      sku,
      image: firstProductionImage(row.id, payload.productImages)?.url ?? null,
      createMethod: row.create_method,
      createMethodLabel: productionCreateMethodLabel(row.create_method),
      orderType: row.order_type,
      status: productionListStatus(statusInput),
      outcome: productionListOutcome(statusInput),
      laborStatus: row.labor_status,
      actions: allowedActions,
      canSeeSupplier,
      followerSkuVisible: canSeeFollowerSku,
      ...fieldPermissions,
      canEditAcrossWorkflow: sameOwnerFollower || workspaceEditor,
      workspaceEditor,
      canEditMabangOrder: productionMabangNumberEditable({ salesPolicy: actionKeys.has('production.order.edit_sales'), isSuperAdmin: isSuperAdmin || workspaceEditor, isSalesOwner }),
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
      saleCurrency: row.sale_currency || null,
      salePrice: row.sale_price == null ? null : {
        amount: Number(row.sale_price),
        currency: row.sale_currency || 'CNY',
        rmb: Number(row.sale_price_rmb),
        exchangeRate: Number(row.sale_exchange_rate || (row.sale_currency === 'CNY' ? 1 : 0)),
        exchangeRateMonth: typeof payload.saleExchangeRateMonth === 'string' ? payload.saleExchangeRateMonth : null,
      },
      syncStatus: row.sync_status,
      skuSource: row.sku ? 'production_order' : (typeof payload.sku === 'string' && payload.sku.trim() ? 'production_payload' : row.quote_sku ? 'related_quote' : 'none'),
      relatedQuoteAmbiguous: row.related_quote_ambiguous,
      createdAt: row.created_at,
      updatedAt: row.updated_at ?? null,
      payload,
      productImages: productionAttachmentImages(row.id, payload, 'productImages', '产品图片', '产品图'),
      customerLogos: productionAttachmentImages(row.id, payload, 'customerLogos', '客户logo', 'LOGO图'),
      dxfFiles: productionAttachmentImages(row.id, payload, 'dxfFiles', '镭射DXF文件', 'DXF 文件'),
      cadImages: productionAttachmentImages(row.id, payload, 'cadImages', 'CAD图', 'CAD图'),
      finalConfirmationImages: productionAttachmentImages(row.id, payload, 'finalConfirmationImages', '最终确认图片', '最终确认图片'),
      sampleImages: productionAttachmentImages(row.id, payload, 'sampleImages', '样品实物图', '产品影像'),
      moldImages: productionAttachmentImages(row.id, payload, 'moldImages', '模具影像', '版种影像'),
      workflowEvents: productionWorkflowEvents(row.workflow_events),
      sourceSkipLaborConfirmation: typeof row.source_skip_labor_confirmation === 'boolean' ? row.source_skip_labor_confirmation : null,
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
      const sourceStartedAt = performance.now()
      const local = await readStoredFileAsset(pool, config, fileToken)
      if (local) {
        return sendAuthorizedImage(request, reply, config, local, 'private, max-age=300', sourceStartedAt)
      }
      const media = await downloadCachedFeishuMedia(config, fileToken)
      return sendAuthorizedImage(request, reply, config, media, FEISHU_MEDIA_CACHE_CONTROL, sourceStartedAt)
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
    if (parsed.data.action === 'submit_sample_photos' || parsed.data.action === 'submit_mold_photos') {
      const userAgent = request.headers['user-agent'] ?? ''
      const mobileMarker = request.headers['x-aibj-mobile-production'] ?? ''
      const mobileMarkerValue = Array.isArray(mobileMarker) ? mobileMarker[0] ?? '' : mobileMarker
      if (!isMobileProductionRequest(userAgent, mobileMarkerValue)) {
        return reply.code(403).send({ error: 'production_order_mobile_required' })
      }
    }
    try {
      const result = await applyProductionAction(pool, request.params.orderId, session, parsed.data.action, parsed.data, config.PRODUCTION_WORKSPACE_TEST_ONLY, config)
      if (parsed.data.action !== 'withdraw_submission') {
        const notificationError = await notifyProductionAction(pool, config, {
          orderId: result.copiedOrderId ?? request.params.orderId,
          action: parsed.data.action,
          extra: parsed.data.cadResult || parsed.data.sampleResult || parsed.data.remakeResult || parsed.data.returnToStatus,
          reason: parsed.data.reason,
          actorUnionId: session.unionId,
        })
        if (notificationError) request.log.error({ err: notificationError, orderId: result.copiedOrderId ?? request.params.orderId, action: parsed.data.action }, 'Production Feishu notification could not be queued')
      }
      return result
    } catch (error) {
      if (error instanceof Error && error.message === 'production_order_notification_failed') {
        request.log.error({ err: error, orderId: request.params.orderId }, 'Production withdrawal notification could not be persisted')
      }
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
      needsCadConfirmation: z.boolean().optional(),
      needsMold: z.boolean().optional(),
      orderQuantity: z.number().nonnegative().nullable().optional(),
      handlerId: z.string().trim().max(200).optional(),
      urgency: z.string().trim().max(20).optional(),
      remakeResult: z.string().trim().max(40).optional(),
      supplier: z.string().trim().max(200).optional(),
      quoterUnionId: z.string().trim().max(200).optional(),
      needLaborConfirmation: z.boolean().optional(),
    }).safeParse(request.body ?? {})
    if (!parsed.success || !isProductionAction(parsed.data.action)) return reply.code(400).send({ error: 'production_order_action_invalid' })
    if (parsed.data.action === 'submit_sample_photos' || parsed.data.action === 'submit_mold_photos') {
      return reply.code(403).send({ error: 'production_order_mobile_required' })
    }
    if (parsed.data.action === 'withdraw_submission') {
      return reply.code(403).send({ error: 'production_order_batch_action_forbidden' })
    }
    if (parsed.data.action === 'return_to_step') {
      return reply.code(403).send({ error: 'production_order_batch_action_forbidden' })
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
