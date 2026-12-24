import crypto from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { productionWorkspaceVisibleSql } from '../../shared/production-workspace-views.js'
import { getSessionUser } from './feishu-auth.js'
import { getPolicyActionKeys } from './permission-policies.js'
import { getProductionWorkspaceRoles, hasProductionWorkspaceAccess } from './production-order-access.js'
import { payloadRecord, type Actor } from './production-order-action-context.js'
import { canAccessTestRecord } from './test-record-scope.js'

export function productionDesignSalespersonSql(alias = 'po') {
  return `EXISTS (SELECT 1 FROM users design_owner
    JOIN role_assignments design_assignment ON design_assignment.user_id = design_owner.id AND design_assignment.is_active = true
    JOIN roles design_role ON design_role.id = design_assignment.role_id AND design_role.code = 'design_dev'
    WHERE design_owner.is_active = true AND design_owner.feishu_union_id = ${alias}.salesperson_union_id)`
}

export function productionCanResubmit(input: { roles: Iterable<string>; actionKeys: Set<string>; unionId: string;
  salespersonUnionId: string | null; voided: boolean; remakeResult?: string | null }) {
  const roles = new Set(input.roles)
  return ['sales', 'design_dev', 'super_admin'].some(role => roles.has(role))
    && input.actionKeys.has('production.order.create') && input.salespersonUnionId === input.unionId
    && input.voided && input.remakeResult !== '确认退货'
}

// Preserve business values and attachment references, remove process facts and external links.
const processKeys = ['status', 'workflowStatus', 'cadResult', 'cadConfirmedAt', 'cadSubmittedAt', 'sampleResult',
  'sampleConfirmedAt', 'sampleReturnedAt', 'samplePhotosSubmittedAt', 'moldPhotosSubmittedAt', 'moldConfirmedAt',
  'remakeResult', 'voidStatus', 'voidConfirmedAt', 'shipped', 'contractExportedAt', 'contractStatus', 'orderStatus',
  'laborStatus', 'productionRecordId', 'feishuRecordId', 'sourceProductionOrderId', 'sourceProductionRecordId',
  'workflowEvents', 'workflowEntry', 'assignmentSubmittedAt', 'handlerAssignedAt', 'businessId', 'procurementOrderedAt',
  'resubmissionKey', 'resubmittedFrom', 'voidedAssignmentDraft']
const processFields = ['生产单是否作废', '业务确认CAD结果', '业务确认CAD图时间', '业务确认样品结果', '业务填写（是否发货）', 'CAD确认结果', 'CAD确认时间', '样品确认结果', '样品确认时间', '样品寄回时间',
  '是否重新做', '重做判断', '是否发货', '发货状态', '合同导出时间', '合同状态', '下单状态', '工费状态', '流程状态',
  '生产单ID', '生产单编号', '业务指派跟单时间', '采购下单完成的时间']

export function resubmittedProductionPayload(value: unknown, sourceId: string, key: string): Record<string, unknown> {
  const payload = structuredClone(payloadRecord(value))
  for (const field of processKeys) delete payload[field]
  const fields = payloadRecord(payload.fields)
  for (const field of [...processKeys, ...processFields]) delete fields[field]
  if (Object.hasOwn(payload, 'fields')) payload.fields = fields
  return { ...payload, origin: payload.origin === 'test' ? 'test' : 'production_resubmission', productionFlow: 'local', resubmittedFrom: sourceId, resubmissionKey: key }
}

async function saveResubmissionResult(
  client: PoolClient,
  request: { key: string; ownerUnionId: string; fingerprint: string },
  id: string,
  created: boolean,
) {
  await client.query(
    `INSERT INTO production_order_requests (idempotency_key, quote_id, owner_union_id, request_fingerprint, order_id)
     VALUES ($1, NULL, $2, $3, $4)`,
    [request.key, request.ownerUnionId, request.fingerprint, id],
  )
  await client.query('COMMIT')
  return { id, created }
}

export async function resubmitProductionOrder(pool: Pool, orderId: string, actor: Actor, key: string, testOnly: boolean) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [orderId])
    const reader = client as unknown as Pool
    const result = await client.query(`SELECT po.*, ${productionDesignSalespersonSql()} AS design_salesperson
      FROM production_orders po WHERE po.id = $1 AND po.deleted_at IS NULL
      AND ${productionWorkspaceVisibleSql('po', testOnly)} FOR UPDATE OF po`, [orderId])
    const row = result.rows[0]
    const authorizeLocked = async () => {
      const roles = await getProductionWorkspaceRoles(reader, actor)
      const actionKeys = await getPolicyActionKeys(reader, actor, 'production')
      if (!hasProductionWorkspaceAccess(roles) || !row || !canAccessTestRecord(row, actor.unionId)
        || !productionCanResubmit({ roles, actionKeys, unionId: actor.unionId, salespersonUnionId: row.salesperson_union_id,
          voided: row.void_status === '作废' || row.workflow_status === '已作废', remakeResult: row.remake_result })) {
        throw Object.assign(new Error('production_order_resubmit_forbidden'), { statusCode: 403 })
      }
    }
    await authorizeLocked()
    const request = {
      key: `production_order.resubmit:${orderId}:${key}`,
      ownerUnionId: actor.unionId,
      fingerprint: crypto.createHash('sha256').update(JSON.stringify([orderId, actor.unionId])).digest('hex'),
    }
    const saved = (await client.query<{ order_id: string | null; owner_union_id: string; request_fingerprint: string }>(
      'SELECT order_id, owner_union_id, request_fingerprint FROM production_order_requests WHERE idempotency_key = $1',
      [request.key],
    )).rows[0]
    if (saved) {
      if (saved.owner_union_id !== request.ownerUnionId || saved.request_fingerprint !== request.fingerprint) {
        throw Object.assign(new Error('production_order_idempotency_key_reused'), { statusCode: 409 })
      }
      if (!saved.order_id) throw Object.assign(new Error('production_order_idempotency_in_progress'), { statusCode: 409 })
      await client.query('COMMIT')
      return { id: saved.order_id, created: false }
    }
    const prior = await client.query<{ id: string }>(`SELECT id FROM production_orders
      WHERE source_production_order_id = $1 AND payload->>'resubmissionKey' = $2 AND created_by = $3 LIMIT 1`, [orderId, key, actor.userId])
    if (prior.rows[0]) return await saveResubmissionResult(client, request, prior.rows[0].id, false)
    // A reopened dialog can have a new key. Reuse this source's effective
    // resubmission, including completed orders; other kinds of copies do not count.
    const effective = await client.query<{ id: string }>(`SELECT id FROM production_orders
      WHERE source_production_order_id = $1 AND create_method = 'manual'
        AND payload->>'resubmittedFrom' = $1::text
        AND NULLIF(BTRIM(payload->>'resubmissionKey'), '') IS NOT NULL
        AND deleted_at IS NULL AND workflow_status IS DISTINCT FROM '已作废'
        AND void_status IS DISTINCT FROM '作废' AND remake_result IS DISTINCT FROM '确认退货'
      ORDER BY created_at, id LIMIT 1 FOR UPDATE`, [orderId])
    await authorizeLocked()
    if (effective.rows[0]) return await saveResubmissionResult(client, request, effective.rows[0].id, false)
    const payload = resubmittedProductionPayload(row.payload, row.id, key)
    if (!Object.hasOwn(payload, 'sku')) payload.sku = row.sku
    const draftHandler = payloadRecord(row.payload).voidedAssignmentDraft
    const handler = row.design_salesperson ? actor.unionId : row.handler_union_id || payload.handlerId
      || (typeof draftHandler === 'string' ? draftHandler : null)
    payload.handlerId = handler
    const status = row.design_salesperson ? '待确认供应商' : '待指派跟单员'
    const id = crypto.randomUUID()
    await client.query(`INSERT INTO production_orders
      (id, quote_id, quote_version, created_by, handler_union_id, payload, create_method, salesperson_union_id,
       sku, order_type, source_production_order_id, sync_status, workflow_status)
      VALUES ($1, $2, $3, $4, $5, $6, 'manual', $7, $8, $9, $10, 'local_only', $11)`,
    [id, row.quote_id ?? null, row.quote_version ?? 1, actor.userId, handler, payload, row.salesperson_union_id,
      row.sku, row.order_type, row.id, status])
    await client.query(`INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
      VALUES ($1, $2, 'production_order.resubmit', 'production_order', $3, $4, $5, 'web')`,
    [actor.userId, actor.actingAsRole ?? null, id, { sourceProductionOrderId: row.id }, { ...payload, status, assignmentCompleted: row.design_salesperson === true }])
    return await saveResubmissionResult(client, request, id, true)
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally { client.release() }
}

export function registerProductionResubmitRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post<{ Params: { orderId: string } }>('/api/production-workspace/:orderId/resubmit', async (request, reply) => {
    const actor = await getSessionUser(request, config, pool)
    if (!actor) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const input = z.object({ idempotencyKey: z.string().uuid() }).strict().safeParse(request.body)
    if (!input.success) return reply.code(400).send({ error: 'production_order_action_invalid' })
    try { return await resubmitProductionOrder(pool, request.params.orderId, actor, input.data.idempotencyKey, config.PRODUCTION_WORKSPACE_TEST_ONLY) }
    catch (error) { return reply.code((error as { statusCode?: number }).statusCode ?? 500).send({ error: error instanceof Error ? error.message : 'production_order_action_failed' }) }
  })
}
