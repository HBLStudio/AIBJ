import crypto from 'node:crypto'
import { hasProductionFollowerRole } from '../../shared/production-following.js'
import { productionNeedsCadConfirmation } from '../../shared/production-entry.js'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { productionWorkspaceVisibleSql } from '../../shared/production-workspace-views.js'
import { getSessionUser } from './feishu-auth.js'
import { getProductionWorkspaceRoles, hasProductionWorkspaceAccess } from './production-order-access.js'
import { getProductionRecordFieldAccess, getProductionFieldActionKeys, productionPolicyReader } from './production-same-owner-access.js'
import { findSupplierRoster } from './purchaser-users.js'
import { enqueueProductionUpdate } from './production-order-updates.js'
import { assertSkipLaborConfirmationAllowed } from './production-order-skip-labor.js'
import { productionDetailFieldPermissions, assertProductionFieldsEditable } from './production-order-detail.js'
import { productionActorOwnsBothFields, productionReturnedSupplierDraftEditable, productionSameOwnerSupplierStep } from '../../shared/production-field-editing.js'
import { productionIsComplete, productionIsPausedOrPending, productionIsVoid } from '../../shared/production-order-workflow.js'
import { canAccessTestRecord } from './test-record-scope.js'
import { diffProductionContractChanges, enqueueProductionContractChangeNotifications } from './contract-change-list.js'
import { syncProductionContractChangesToLinkedChain } from './production-contract-sync.js'
import { productionCurrentQuoteLateralSql, productionSupplierDraftLinkConflictSql } from './production-order-list-query.js'

export const productionSupplierDraftSchema = z.object({
  supplier: z.string().trim().min(1).max(200).optional(),
  quoterUnionId: z.string().trim().min(1).max(200).nullable().optional(),
  needLaborConfirmation: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0)

export async function registerProductionSupplierDraftRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.patch<{ Params: { orderId: string } }>('/api/production-workspace/:orderId/supplier-draft', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const parsed = productionSupplierDraftSchema.safeParse(request.body)
    if (!parsed.success || !z.string().uuid().safeParse(request.params.orderId).success) return reply.code(400).send({ error: 'production_order_action_invalid' })
    let roles: Set<string> = await getProductionWorkspaceRoles(pool, session)
    if (!hasProductionWorkspaceAccess(roles)) return reply.code(403).send({ error: 'production_order_action_forbidden' })
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const result = await client.query<{ payload: Record<string, unknown>; order_type?: string | null; sample_result?: string | null; material: string | null; cad_result: string | null; create_method: string; salesperson_union_id: string | null; handler_union_id: string | null; workflow_status: string | null; feishu_record_id: string | null; void_status: string | null; shipped: string | null; remake_result: string | null; close_status: string | null; pause_status: string | null }>(
        "SELECT po.payload, po.order_type, po.sample_result, COALESCE(NULLIF(BTRIM(po.payload->>'material'), ''), NULLIF(BTRIM(po.payload #>> '{fields,材质}'), ''), NULLIF(BTRIM(q.payload #>> '{fields,材质}'), '')) AS material, po.cad_result, po.create_method, po.salesperson_union_id, po.handler_union_id, po.workflow_status, po.feishu_record_id, po.void_status, po.shipped, po.remake_result, po.close_status, po.pause_status FROM production_orders po LEFT JOIN quotes q ON q.id = po.quote_id WHERE po.id = $1 AND po.deleted_at IS NULL AND " + productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY) + ' FOR UPDATE OF po', [request.params.orderId])
      const row = result.rows[0]
      if (!row || !canAccessTestRecord(row, session.unionId)) throw Object.assign(new Error('production_order_not_found'), { statusCode: 404 })
      roles = await getProductionWorkspaceRoles(productionPolicyReader(client.query.bind(client)), session)
      if (!hasProductionWorkspaceAccess(roles)) throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
      const payload = { ...(row.payload ?? {}) }
      const handlerId = row.handler_union_id || (typeof payload.handlerId === 'string' ? payload.handlerId : null)
      const currentKeys = await getProductionFieldActionKeys(productionPolicyReader(client.query.bind(client)), session, 'confirm_supplier')
      const access = await getProductionRecordFieldAccess(productionPolicyReader(client.query.bind(client)), session, roles, row.salesperson_union_id, handlerId ?? undefined, currentKeys)
      roles = access.roles
      const followerPolicy = access.actionKeys.has('production.order.edit_follower')
      const workspaceEditor = roles.has('workspace_editor')
      if (!followerPolicy || !workspaceEditor && (roles.has('sales') && !hasProductionFollowerRole(roles) && !roles.has('super_admin') || !access.actionKeys.has('production.confirm_supplier'))) throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
      const workflowStatus = productionSameOwnerSupplierStep(row.workflow_status, row.salesperson_union_id, handlerId) ? '待确认供应商'
        : row.create_method !== 'sample_to_bulk' && row.workflow_status === '待确认供应商' && productionNeedsCadConfirmation(payload) && !row.cad_result?.trim() ? '待提交CAD' : row.workflow_status
      const sameOwnerFollower = productionActorOwnsBothFields(row.salesperson_union_id, handlerId, session.unionId)
      const voided = productionIsVoid({ voidStatus: row.void_status, remakeResult: row.remake_result, workflowStatus: row.workflow_status })
      const complete = productionIsComplete({
        createMethod: row.create_method,
        orderType: row.order_type ?? null,
        voidStatus: row.void_status,
        cadResult: row.cad_result,
        sampleResult: row.sample_result ?? null,
        remakeResult: row.remake_result,
        shipped: row.shipped,
        contractExportedAt: null,
        handlerUnionId: handlerId,
        hasFollowerSku: Boolean(typeof payload.followerSku === 'string' && payload.followerSku.trim()),
        orderQuantity: null,
        workflowStatus: row.workflow_status,
      })
      const isAssignedFollower = hasProductionFollowerRole(roles) && handlerId === session.unionId
      const permissions = productionDetailFieldPermissions({ salesPolicy: false, followerPolicy, isSuperAdmin: roles.has('super_admin'), isSalesOwner: false, isAssignedFollower, sameOwnerFollower, workflowStatus, workspaceEditor })
      assertProductionFieldsEditable(permissions, false, true)
      if (!workspaceEditor && !sameOwnerFollower && (voided || complete || row.void_status === '作废' || row.shipped === '已发货' || row.remake_result === '确认退货')) {
        throw Object.assign(new Error('production_order_follower_fields_locked'), { statusCode: 409 })
      }
      if (!workspaceEditor && !sameOwnerFollower && workflowStatus !== '待确认供应商') {
        throw Object.assign(new Error('production_order_follower_fields_locked'), { statusCode: 409 })
      }
      const { rows: [linkedQuote] } = await client.query<{ id: string | null; ambiguous: boolean; link_conflict: boolean; labor_status: string | null; contract_status: string | null; contract_previously_issued: boolean }>(
        `SELECT current_pq.*, ${productionSupplierDraftLinkConflictSql} AS link_conflict
         FROM production_orders po ${productionCurrentQuoteLateralSql()} WHERE po.id = $1`,
        [request.params.orderId],
      )
      const contractReturnPending = payload.contractReturnPending === true
      const returnedSupplierEdit = Boolean(linkedQuote?.id)
        && workflowStatus === '待确认供应商' && !voided && !complete
        && row.close_status !== '待审核' && !productionIsPausedOrPending({ pauseStatus: row.pause_status })
        && parsed.data.supplier !== undefined
        && parsed.data.quoterUnionId === undefined
        && parsed.data.needLaborConfirmation === undefined
        && productionReturnedSupplierDraftEditable({
          workflowStatus: row.workflow_status, laborStatus: linkedQuote?.labor_status, contractStatus: linkedQuote?.contract_status,
          contractReturnPending, contractPreviouslyIssued: linkedQuote?.contract_previously_issued,
        })
      if (linkedQuote?.ambiguous || linkedQuote?.link_conflict || ((contractReturnPending || linkedQuote?.id) && !returnedSupplierEdit)) {
        throw Object.assign(new Error('production_order_follower_fields_locked'), { statusCode: 409 })
      }
      const fields: Record<string, unknown> = {}
      if (parsed.data.supplier !== undefined) {
        const supplier = await findSupplierRoster(client, parsed.data.supplier)
        if (!supplier) throw Object.assign(new Error('production_order_supplier_invalid'), { statusCode: 400 })
        if (!supplier.purchaserUnionId) throw Object.assign(new Error('production_order_purchaser_missing'), { statusCode: 400 })
        Object.assign(payload, { supplier: supplier.name, purchaserUnionId: supplier.purchaserUnionId, purchaserName: supplier.purchaserName })
        Object.assign(fields, { 供应商: supplier.name, 采购员: [{ id: supplier.purchaserUnionId }] })
      }
      if (parsed.data.quoterUnionId !== undefined) {
        const quoter = parsed.data.quoterUnionId === null ? null : await client.query(
          `SELECT 1 FROM users u
            WHERE u.feishu_union_id = $1 AND u.is_active = true AND u.feishu_union_id NOT LIKE 'ou_%' AND (
              EXISTS (SELECT 1 FROM role_assignments ra JOIN roles r ON r.id = ra.role_id
                       WHERE ra.user_id = u.id AND ra.is_active = true AND r.code = 'quoter')
              OR (u.feishu_union_id = $2 AND EXISTS (SELECT 1 FROM role_assignments ra JOIN roles r ON r.id = ra.role_id
                       WHERE ra.user_id = u.id AND ra.is_active = true AND r.code = 'super_admin'))
            ) LIMIT 1`, [parsed.data.quoterUnionId, session.unionId])
        if (quoter && !quoter.rows[0]) throw Object.assign(new Error('production_order_quoter_invalid'), { statusCode: 400 })
        payload.quoterUnionId = parsed.data.quoterUnionId
        fields.报价员 = parsed.data.quoterUnionId === null ? [] : [{ id: parsed.data.quoterUnionId }]
      }
      if (parsed.data.needLaborConfirmation !== undefined) {
        if (!parsed.data.needLaborConfirmation) assertSkipLaborConfirmationAllowed({ material: row.material || (typeof payload.material === 'string' ? payload.material : null), supplier: typeof payload.supplier === 'string' ? payload.supplier : null })
        payload.skipLaborConfirmation = !parsed.data.needLaborConfirmation
      }
      const changeList = diffProductionContractChanges(
        { orderType: row.order_type, payload: row.payload },
        { orderType: row.order_type, payload },
      )
      const auditId = crypto.randomUUID()
      const hasExternalFields = Object.keys(fields).length > 0
      await client.query("UPDATE production_orders SET payload = $2, sync_status = CASE WHEN $3::boolean AND feishu_record_id IS NOT NULL THEN 'pending' ELSE sync_status END WHERE id = $1", [request.params.orderId, payload, hasExternalFields])
      await client.query("INSERT INTO audit_logs (id, actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source) VALUES ($1, $2, $3, 'production_order.save_supplier_draft', 'production_order', $4, $5, $6, 'web')", [auditId, session.userId, session.actingAsRole ?? null, request.params.orderId, row.payload, changeList.length ? { ...payload, _changeList: changeList } : payload])
      if (hasExternalFields) await enqueueProductionUpdate(client, request.params.orderId, row.feishu_record_id, fields)
      if (changeList.length > 0 && !returnedSupplierEdit) {
        const linkedSync = await syncProductionContractChangesToLinkedChain(client, config, {
          orderId: request.params.orderId,
          feishuRecordId: row.feishu_record_id,
          orderType: row.order_type,
          beforePayload: row.payload,
          afterPayload: payload,
          changes: changeList,
        })
        await enqueueProductionContractChangeNotifications(client, config, {
          orderId: request.params.orderId,
          changes: changeList,
          operatorUnionId: session.unionId,
          operatorName: session.name,
          eventKey: auditId,
          salespersonUnionId: row.salesperson_union_id,
          followerUnionId: handlerId,
          quoterUnionId: linkedSync.quoterUnionId,
          beforePurchaserUnionId: linkedSync.beforePurchaserUnionId,
          afterPurchaserUnionId: linkedSync.afterPurchaserUnionId,
          beforeSupplierName: linkedSync.beforeSupplierName,
          afterSupplierName: linkedSync.afterSupplierName,
          beforeContractStatus: linkedSync.beforeContractStatus,
          afterContractStatus: linkedSync.afterContractStatus,
        })
      }
      await client.query('COMMIT')
      return { id: request.params.orderId, saved: true }
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error({ err: error }, 'Supplier draft save failed')
      const status = (error as { statusCode?: number }).statusCode ?? 500
      return reply.code(status).send({ error: status < 500 && error instanceof Error ? error.message : 'production_order_save_failed', requestId: request.id })
    } finally { client.release() }
  })
}
