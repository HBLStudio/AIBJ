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
import { productionActorOwnsBothFields, productionSameOwnerSupplierStep } from '../../shared/production-field-editing.js'
import { canAccessTestRecord } from './test-record-scope.js'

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
      const result = await client.query<{ payload: Record<string, unknown>; material: string | null; cad_result: string | null; create_method: string; salesperson_union_id: string | null; handler_union_id: string | null; workflow_status: string | null; feishu_record_id: string | null; void_status: string | null; shipped: string | null; remake_result: string | null }>(
        "SELECT po.payload, COALESCE(NULLIF(BTRIM(po.payload->>'material'), ''), NULLIF(BTRIM(po.payload #>> '{fields,材质}'), ''), NULLIF(BTRIM(q.payload #>> '{fields,材质}'), '')) AS material, po.cad_result, po.create_method, po.salesperson_union_id, po.handler_union_id, po.workflow_status, po.feishu_record_id, po.void_status, po.shipped, po.remake_result FROM production_orders po LEFT JOIN quotes q ON q.id = po.quote_id WHERE po.id = $1 AND po.deleted_at IS NULL AND " + productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY) + ' FOR UPDATE OF po', [request.params.orderId])
      const row = result.rows[0]
      if (!row || !canAccessTestRecord(row, session.unionId)) throw Object.assign(new Error('production_order_not_found'), { statusCode: 404 })
      roles = await getProductionWorkspaceRoles(productionPolicyReader(client.query.bind(client)), session)
      if (!hasProductionWorkspaceAccess(roles)) throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
      const payload = { ...(row.payload ?? {}) }
      const currentKeys = await getProductionFieldActionKeys(productionPolicyReader(client.query.bind(client)), session, 'confirm_supplier')
      const access = await getProductionRecordFieldAccess(productionPolicyReader(client.query.bind(client)), session, roles, row.salesperson_union_id, row.handler_union_id || payload.handlerId as string | undefined, currentKeys)
      roles = access.roles
      const followerPolicy = access.actionKeys.has('production.order.edit_follower')
      const workspaceEditor = roles.has('workspace_editor')
      if (!followerPolicy || !workspaceEditor && (roles.has('sales') && !hasProductionFollowerRole(roles) && !roles.has('super_admin') || !access.actionKeys.has('production.confirm_supplier'))) throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
      const workflowStatus = productionSameOwnerSupplierStep(row.workflow_status, row.salesperson_union_id, row.handler_union_id || (typeof payload.handlerId === 'string' ? payload.handlerId : null)) ? '待确认供应商'
        : row.create_method !== 'sample_to_bulk' && row.workflow_status === '待确认供应商' && productionNeedsCadConfirmation(payload) && !row.cad_result?.trim() ? '待提交CAD' : row.workflow_status
      const sameOwnerFollower = productionActorOwnsBothFields(row.salesperson_union_id, row.handler_union_id || (typeof payload.handlerId === 'string' ? payload.handlerId : null), session.unionId)
      assertProductionFieldsEditable(productionDetailFieldPermissions({ salesPolicy: false, followerPolicy, isSuperAdmin: roles.has('super_admin'), isSalesOwner: false, isAssignedFollower: hasProductionFollowerRole(roles) && (row.handler_union_id || payload.handlerId) === session.unionId, sameOwnerFollower, workflowStatus, workspaceEditor }), false, true)
      if (!workspaceEditor && !sameOwnerFollower && (workflowStatus !== '待确认供应商' || row.void_status === '作废' || row.shipped === '已发货' || row.remake_result === '确认退货')) throw Object.assign(new Error('production_order_follower_fields_locked'), { statusCode: 409 })
      const linkedQuote = await client.query('SELECT 1 FROM production_quotes pq WHERE pq.deleted_at IS NULL AND (pq.production_order_id = $1 OR ($2::text IS NOT NULL AND pq.production_record_id = $2)) LIMIT 1', [request.params.orderId, row.feishu_record_id])
      if (linkedQuote.rows.length) throw Object.assign(new Error('production_order_follower_fields_locked'), { statusCode: 409 })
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
      const hasExternalFields = Object.keys(fields).length > 0
      await client.query("UPDATE production_orders SET payload = $2, sync_status = CASE WHEN $3::boolean AND feishu_record_id IS NOT NULL THEN 'pending' ELSE sync_status END WHERE id = $1", [request.params.orderId, payload, hasExternalFields])
      await client.query("INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source) VALUES ($1, $2, 'production_order.save_supplier_draft', 'production_order', $3, $4, $5, 'web')", [session.userId, session.actingAsRole ?? null, request.params.orderId, row.payload, payload])
      if (hasExternalFields) await enqueueProductionUpdate(client, request.params.orderId, row.feishu_record_id, fields)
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
