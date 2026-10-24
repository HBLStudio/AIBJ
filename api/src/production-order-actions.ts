import crypto from 'node:crypto'
import type { Pool } from 'pg'
import { missingProductionMedia, missingProductionSampleMedia } from '../../shared/production-media.js'
import {
isProductionCadResult,
isProductionOrderType,
isProductionRemakeResult,
isProductionSampleResult,
isProductionShipped,
isProductionUrgency,
productionActionAllowed,
productionActionReasonRequired,
productionNextStatus,
type ProductionAction,
} from '../../shared/production-order-workflow.js'
import { ensureLocalLaborRecord } from './local-labor-record.js'
import { hasPolicyAction } from './permission-policies.js'
import { getProductionWorkspaceRoles, hasProductionWorkspaceAccess, productionSeesAll } from './production-order-access.js'
import { productionHasAttachment, productionUpdateFields } from './production-order-fields.js'
import { assertProductionFollowerFieldsRequired } from './production-order-detail.js'
import { applySkipLaborConfirmationToQuotes, assertSkipLaborConfirmationAllowed, SKIP_LABOR_CONFIRMATION_KEY } from './production-order-skip-labor.js'
import { enqueueProductionUpdate, resolveBossUnionId } from './production-order-updates.js'
import { findSupplierRoster } from './purchaser-users.js'
import { enqueueJob } from './job-enqueue.js'
export { applyProductionContractExportStatus, enqueueProductionOrderFieldUpdate, enqueueProductionUpdate, resolveBossUnionId, revertProductionContractExportStatus, revertProductionContractIssueStatus, setProductionWorkflowStatusByRecordId } from './production-order-updates.js'

type Actor = { userId: string | null; unionId: string; name?: string; actingAsRole?: string | null }

function productionCommentApprovalAction(action: ProductionAction, extra?: string) {
  if (action === 'confirm_cad' && extra) return `${action}:${extra}`
  return action
}

type OrderRow = {
  id: string
  quote_id: string | null
  quote_version: string | number | null
  created_by: string | null
  feishu_record_id: string | null
  create_method: string
  order_type: string | null
  void_status: string | null
  cad_result: string | null
  sample_result: string | null
  remake_result: string | null
  shipped: string | null
  handler_union_id: string | null
  salesperson_union_id: string | null
  payload: unknown
  contract_exported_at: Date | string | null
  workflow_status: string | null
  material: string | null
}

function payloadRecord(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...value as Record<string, unknown> } : {}
}

export function clearProductionSampleMedia(payload: Record<string, unknown>, patch: Record<string, unknown>) {
  delete payload.sampleImages
  delete payload.samplePhotosSubmittedAt
  const fields = payload.fields && typeof payload.fields === 'object' && !Array.isArray(payload.fields)
    ? { ...payload.fields as Record<string, unknown> }
    : null
  if (fields) {
    fields.样品实物图 = []
    payload.fields = fields
  }
  // Keep the Feishu mirror aligned with the new sample-media round.
  patch.样品实物图 = []
}

export async function applyProductionAction(
  pool: Pool,
  orderId: string,
  session: Actor,
  action: ProductionAction,
  input: {
    reason?: string
    cadResult?: string
    sampleResult?: string
    shipped?: string
    orderType?: string
    orderQuantity?: number | null
    handlerId?: string
    urgency?: string
    remakeResult?: string
    supplier?: string
    quoterUnionId?: string
    needLaborConfirmation?: boolean
  },
  testOnly = false,
) {
  const roles = await getProductionWorkspaceRoles(pool, session)
  if (!hasProductionWorkspaceAccess(roles)) throw Object.assign(new Error('production_workspace_forbidden'), { statusCode: 403 })
  if (!await hasPolicyAction(pool, session, 'production', `production.${action}`)) {
    throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
  }
  const client = await pool.connect()
  let copiedOrderId: string | null = null
  try {
    await client.query('BEGIN')
    const locked = await client.query<OrderRow>(
      `SELECT po.id, po.feishu_record_id, po.quote_id, po.quote_version, po.created_by, po.create_method, po.order_type, po.void_status, po.cad_result,
              po.sample_result, po.remake_result, po.shipped, po.handler_union_id, po.salesperson_union_id, po.payload,
              po.workflow_status,
              COALESCE(
                NULLIF(BTRIM(po.payload->>'material'), ''),
                NULLIF(BTRIM(po.payload #>> '{fields,材质}'), ''),
                NULLIF(BTRIM(q.payload #>> '{fields,材质}'), ''),
                (
                  SELECT NULLIF(BTRIM(pq.payload #>> '{fields,材质}'), '')
                    FROM production_quotes pq
                   WHERE pq.deleted_at IS NULL
                     AND (pq.production_order_id = po.id OR pq.production_record_id = po.feishu_record_id)
                   ORDER BY pq.updated_at DESC, pq.id DESC
                   LIMIT 1
                )
              ) AS material,
              (
                SELECT MAX(c.payload #>> '{fields,合同导出时间}')
                  FROM production_quotes pq
                  JOIN supplier_contracts c ON c.production_quote_id = pq.id AND c.deleted_at IS NULL
                 WHERE (pq.production_record_id = po.feishu_record_id OR pq.production_order_id = po.id) AND pq.deleted_at IS NULL
                   AND pq.contract_status IN ('已下发', '已变更')
              ) AS contract_exported_at
         FROM production_orders po
         LEFT JOIN quotes q ON q.id = po.quote_id
        WHERE po.id = $1 AND po.deleted_at IS NULL AND po.create_method <> 'excel'
          AND (NOT $2::boolean OR po.payload->>'origin' = 'test')
        FOR UPDATE OF po`,
      [orderId, testOnly],
    )
    const row = locked.rows[0]
    if (!row) throw Object.assign(new Error('production_order_not_found'), { statusCode: 404 })
    if (!productionSeesAll(roles)) {
      const handlerId = row.handler_union_id || (payloadRecord(row.payload).handlerId as string | undefined)
      const isSales = roles.has('sales') && row.salesperson_union_id === session.unionId
      const isFollower = roles.has('order_follower') && handlerId === session.unionId
      if (!isSales && !isFollower) throw Object.assign(new Error('production_order_not_found'), { statusCode: 404 })
    }
    const payload = payloadRecord(row.payload)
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
      supplier: typeof payload.supplier === 'string' ? payload.supplier : null,
      quoterUnionId: typeof payload.quoterUnionId === 'string' ? payload.quoterUnionId : null,
      skipLaborConfirmation: payload[SKIP_LABOR_CONFIRMATION_KEY] === true,
      hasCadImages: productionHasAttachment(payload, 'cadImages', 'CAD图'),
      hasSampleImages: productionHasAttachment(payload, 'sampleImages', '样品实物图'),
      hasMoldImages: productionHasAttachment(payload, 'moldImages', '模具影像'),
      needsMold: payload.needsMold === true,
      sampleReturnedAt: null as Date | string | null,
      cadSubmittedAt: typeof payload.cadSubmittedAt === 'string' ? payload.cadSubmittedAt : null,
    }
    const extra = action === 'confirm_cad'
      ? input.cadResult
      : action === 'confirm_sample'
        ? input.sampleResult
        : action === 'confirm_remake'
          ? input.remakeResult
          : action === 'confirm_supplier'
            ? (input.needLaborConfirmation === false ? 'skip_labor' : 'confirm_labor')
            : undefined
    if (!productionActionAllowed(state, action)) throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 409 })
    if (productionActionReasonRequired(action, extra) && !input.reason?.trim()) {
      throw Object.assign(new Error('production_order_reason_required'), { statusCode: 400 })
    }
    const patch: Record<string, unknown> = {}
    const column: Record<string, unknown> = {}
    const now = new Date()
    if (action === 'confirm_cad') {
      if (!input.cadResult || !isProductionCadResult(input.cadResult)) throw Object.assign(new Error('production_order_cad_result_invalid'), { statusCode: 400 })
      column.cad_result = input.cadResult
      column.cad_confirmed_at = now
      Object.assign(patch, productionUpdateFields({ cadResult: input.cadResult, cadConfirmedAt: now }))
    } else if (action === 'confirm_sample') {
      if (!input.sampleResult || !isProductionSampleResult(input.sampleResult)) throw Object.assign(new Error('production_order_sample_result_invalid'), { statusCode: 400 })
      if (input.sampleResult === '确认做大货' && row.order_type !== '样品') {
        throw Object.assign(new Error('production_order_bulk_conversion_sample_only'), { statusCode: 409 })
      }
      column.sample_result = input.sampleResult
      column.sample_confirmed_at = now
      Object.assign(patch, productionUpdateFields({ sampleResult: input.sampleResult }))
      if (input.sampleResult === '入库发货') {
        column.shipped = '已发货'
        Object.assign(patch, productionUpdateFields({ shipped: '已发货' }))
      }
      if (input.sampleResult === '确认做大货') {
        if (typeof input.orderQuantity !== 'number' || !Number.isFinite(input.orderQuantity) || input.orderQuantity <= 0) {
          throw Object.assign(new Error('production_order_bulk_quantity_invalid'), { statusCode: 400 })
        }
        const syncBulkToFeishu = Boolean(row.feishu_record_id)
        const bulkPayload: Record<string, unknown> = {
          ...payload,
          origin: syncBulkToFeishu ? 'sample_to_bulk' : payload.origin,
          productionFlow: syncBulkToFeishu ? 'feishu' : 'local',
          orderType: ['大货'],
          orderQuantity: input.orderQuantity,
        }
        delete bulkPayload.supplier
        delete bulkPayload.quoterUnionId
        delete bulkPayload.purchaserUnionId
        delete bulkPayload.purchaserName
        delete bulkPayload[SKIP_LABOR_CONFIRMATION_KEY]
        delete bulkPayload.sampleImages
        delete bulkPayload.samplePhotosSubmittedAt
        // A sample converted to bulk has already passed the mold decision;
        // the copied bulk order must continue from supplier confirmation.
        delete bulkPayload.needsMold
        delete bulkPayload.moldImages
        delete bulkPayload.moldPhotosSubmittedAt
        copiedOrderId = crypto.randomUUID()
        await client.query(
          `INSERT INTO production_orders
             (id, quote_id, quote_version, created_by, handler_union_id, payload, create_method,
              salesperson_union_id, sku, order_type, cad_result, cad_confirmed_at,
              source_production_order_id, sync_status, workflow_status)
           VALUES ($1, $2, $3, $4, $5, $6, 'sample_to_bulk', $7, $8, '大货', '可生产', $9, $10, $11, '待确认供应商')`,
          [copiedOrderId, row.quote_id, row.quote_version, row.created_by, row.handler_union_id, bulkPayload, row.salesperson_union_id, typeof payload.sku === 'string' ? payload.sku : null, now, row.id, syncBulkToFeishu ? 'pending' : 'synced'],
        )
        await client.query(
          `INSERT INTO audit_logs (id, actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
           VALUES ($1, $2, $3, 'production_order.create', 'production_order', $4, '{}'::jsonb, $5, 'web')`,
          [crypto.randomUUID(), session.userId, session.actingAsRole ?? null, copiedOrderId, { sourceProductionOrderId: row.id, createMethod: 'sample_to_bulk', orderQuantity: input.orderQuantity }],
        )
        const outbox = syncBulkToFeishu ? await client.query<{ id: string }>(
          `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
           VALUES ('feishu.production_order.create', 'production_order', $1, $2, $3) RETURNING id`,
          [copiedOrderId, { orderId: copiedOrderId, quoteId: row.quote_id }, `feishu.production_order.create:${copiedOrderId}`],
        ) : null
        if (outbox) await enqueueJob(client, 'feishu.production_order.create', { orderId: copiedOrderId, outboxId: outbox.rows[0]?.id })
      }
      if (input.sampleResult === '重新做') clearProductionSampleMedia(payload, patch)
    } else if (action === 'void') {
      // 申请作废只推进到待确认作废，最终作废由跟单确认动作写入。
    } else if (action === 'mark_shipped') {
      const shipped = input.shipped || '已发货'
      if (!isProductionShipped(shipped)) throw Object.assign(new Error('production_order_shipped_invalid'), { statusCode: 400 })
      column.shipped = shipped
      Object.assign(patch, productionUpdateFields({ shipped }))
    } else if (action === 'confirm_order') {
      if (!input.orderType || !isProductionOrderType(input.orderType)) throw Object.assign(new Error('production_order_type_invalid'), { statusCode: 400 })
      if (!input.handlerId) throw Object.assign(new Error('production_order_handler_invalid'), { statusCode: 400 })
      if (input.urgency && !isProductionUrgency(input.urgency)) throw Object.assign(new Error('production_order_urgency_invalid'), { statusCode: 400 })
      const handler = await client.query(
        `SELECT 1 FROM users u JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
         JOIN roles r ON r.id = ra.role_id AND r.code = 'order_follower'
         WHERE u.feishu_union_id = $1 AND u.is_active = true LIMIT 1`,
        [input.handlerId],
      )
      if (!handler.rows[0]) throw Object.assign(new Error('production_order_handler_invalid'), { statusCode: 400 })
      column.order_type = input.orderType
      column.handler_union_id = input.handlerId
      payload.orderType = [input.orderType]
      payload.handlerId = input.handlerId
      payload.urgency = input.urgency || payload.urgency
      if (input.orderQuantity != null) payload.orderQuantity = input.orderQuantity
      const bossUnionId = await resolveBossUnionId(client)
      Object.assign(patch, productionUpdateFields({
        orderType: input.orderType,
        handlerUnionId: input.handlerId,
        orderQuantity: input.orderQuantity ?? null,
        urgency: typeof payload.urgency === 'string' ? payload.urgency : null,
        bossUnionId,
      }))
    } else if (action === 'confirm_void') {
      column.void_status = '作废'
      column.void_confirmed_at = now
    } else if (action === 'confirm_remake') {
      if (!input.remakeResult || !isProductionRemakeResult(input.remakeResult)) throw Object.assign(new Error('production_order_sample_result_invalid'), { statusCode: 400 })
      column.remake_result = input.remakeResult
      if (input.remakeResult === '确认退货') {
        column.void_status = '作废'
        Object.assign(patch, productionUpdateFields({ voidStatus: '作废' }))
      } else {
        clearProductionSampleMedia(payload, patch)
        column.sample_result = null
        column.sample_returned_at = null
        Object.assign(patch, productionUpdateFields({ sampleResult: null }))
      }
    } else if (action === 'submit_cad') {
      if (!productionHasAttachment(payload, 'cadImages', 'CAD图')) {
        throw Object.assign(new Error('production_order_cad_required'), { statusCode: 400 })
      }
      payload.cadSubmittedAt = now.toISOString()
    } else if (action === 'submit_sample_photos' || action === 'submit_mold_photos') {
      const missingMedia = action === 'submit_sample_photos'
        ? missingProductionSampleMedia(payload)
        : missingProductionMedia(payload, 'moldImages')
      if (missingMedia === 'photo') {
        throw Object.assign(new Error('production_order_sample_photo_required'), { statusCode: 400 })
      }
      if (missingMedia === 'video') {
        throw Object.assign(new Error('production_order_sample_video_required'), { statusCode: 400 })
      }
      if (action === 'submit_sample_photos') payload.samplePhotosSubmittedAt = now.toISOString()
      else payload.moldPhotosSubmittedAt = now.toISOString()
    } else if (action === 'confirm_supplier') {
      assertProductionFollowerFieldsRequired(payload)
      const supplier = input.supplier?.trim() ?? ''
      const quoterUnionId = input.quoterUnionId?.trim() ?? ''
      if (!supplier) throw Object.assign(new Error('production_order_supplier_invalid'), { statusCode: 400 })
      if (!quoterUnionId) throw Object.assign(new Error('production_order_quoter_invalid'), { statusCode: 400 })
      const roster = await findSupplierRoster(client, supplier)
      if (!roster) throw Object.assign(new Error('production_order_supplier_invalid'), { statusCode: 400 })
      if (!roster.purchaserUnionId) throw Object.assign(new Error('production_order_purchaser_missing'), { statusCode: 400 })
      const quoter = await client.query(
        `SELECT 1 FROM users u JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
         JOIN roles r ON r.id = ra.role_id AND r.code IN ('quoter', 'super_admin')
         WHERE u.feishu_union_id = $1 AND u.is_active = true LIMIT 1`,
        [quoterUnionId],
      )
      if (!quoter.rows[0]) throw Object.assign(new Error('production_order_quoter_invalid'), { statusCode: 400 })
      if (typeof input.needLaborConfirmation !== 'boolean') {
        throw Object.assign(new Error('production_order_labor_confirmation_required'), { statusCode: 400 })
      }
      if (!input.needLaborConfirmation) {
        assertSkipLaborConfirmationAllowed({ material: row.material || (typeof payload.material === 'string' ? payload.material : null), supplier: roster.name })
      }
      payload.supplier = roster.name
      payload.quoterUnionId = quoterUnionId
      payload.purchaserUnionId = roster.purchaserUnionId
      payload.purchaserName = roster.purchaserName
      payload[SKIP_LABOR_CONFIRMATION_KEY] = !input.needLaborConfirmation
      if (input.orderQuantity != null) payload.orderQuantity = input.orderQuantity
      Object.assign(patch, productionUpdateFields({
        supplier: roster.name,
        quoterUnionId,
        orderQuantity: input.orderQuantity ?? null,
      }))
      if (row.feishu_record_id) {
        await client.query(
          `UPDATE production_quotes
              SET purchaser_union_id = $2,
                  supplier_name = $3
            WHERE production_record_id = $1 AND deleted_at IS NULL`,
          [row.feishu_record_id, roster.purchaserUnionId, roster.name],
        )
        if (!input.needLaborConfirmation) {
          await applySkipLaborConfirmationToQuotes(client, row.feishu_record_id)
        }
      } else {
        await ensureLocalLaborRecord(client, {
          order: {
            id: row.id,
            sku: typeof payload.sku === 'string' ? payload.sku : null,
            orderType: row.order_type,
            handlerUnionId: row.handler_union_id,
            salespersonUnionId: row.salesperson_union_id,
            payload: { ...payload },
          },
          supplierName: roster.name,
          quoterUnionId,
          purchaserUnionId: roster.purchaserUnionId,
          purchaserName: roster.purchaserName,
          needLaborConfirmation: input.needLaborConfirmation,
        })
      }
    } else {
      throw Object.assign(new Error('production_order_action_invalid'), { statusCode: 400 })
    }
    const nextStatus = productionNextStatus(action, extra, typeof column.order_type === 'string' ? column.order_type : row.order_type, productionHasAttachment(payload, 'cadImages', 'CAD图'))
    if (nextStatus) column.workflow_status = nextStatus
    const assignments: string[] = ['payload = $2', 'sync_status = CASE WHEN $3 THEN \'pending\' ELSE sync_status END']
    const values: unknown[] = [orderId, { ...payload }, Boolean(row.feishu_record_id && Object.keys(patch).length)]
    const add = (sql: string, value: unknown) => {
      values.push(value)
      assignments.push(`${sql} = $${values.length}`)
    }
    if ('cad_result' in column) add('cad_result', column.cad_result)
    if ('cad_confirmed_at' in column) add('cad_confirmed_at', column.cad_confirmed_at)
    if ('sample_result' in column) add('sample_result', column.sample_result)
    if ('sample_confirmed_at' in column) add('sample_confirmed_at', column.sample_confirmed_at)
    if ('shipped' in column) add('shipped', column.shipped)
    if ('void_status' in column) add('void_status', column.void_status)
    if ('order_type' in column) add('order_type', column.order_type)
    if ('handler_union_id' in column) add('handler_union_id', column.handler_union_id)
    if ('remake_result' in column) add('remake_result', column.remake_result)
    if ('sample_returned_at' in column) add('sample_returned_at', column.sample_returned_at)
    if ('void_confirmed_at' in column) add('void_confirmed_at', column.void_confirmed_at)
    if ('workflow_status' in column) add('workflow_status', column.workflow_status)
    await client.query(`UPDATE production_orders SET ${assignments.join(', ')} WHERE id = $1`, values)
    const reason = input.reason?.trim() || null
    if (reason) {
      await client.query(
        `INSERT INTO production_order_comments (production_order_id, author_union_id, author_name, body, comment_type, approval_action)
         VALUES ($1, $2, $3, $4, 'general', $5)`,
        [orderId, session.unionId, session.name?.trim() || session.unionId, reason, productionCommentApprovalAction(action, extra)],
      )
    }
    await client.query(
      `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
       VALUES ($1, $2, $3, 'production_order', $4, $5, $6, 'web')`,
      [
        session.userId,
        session.actingAsRole ?? null,
        `production_order.${action}`,
        orderId,
        { cadResult: row.cad_result, sampleResult: row.sample_result, voidStatus: row.void_status, orderType: row.order_type },
        { ...column, reason, skipLaborConfirmation: payload[SKIP_LABOR_CONFIRMATION_KEY] === true },
      ],
    )
    await enqueueProductionUpdate(client, orderId, row.feishu_record_id, patch)
    await client.query('COMMIT')
    return { id: orderId, ...column, ...(copiedOrderId ? { copiedOrderId } : {}) }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}
