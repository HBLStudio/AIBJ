import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import {
  contractBusinessIdJoinSql,
  getContractWorkspaceRoles,
  hasContractWorkspaceAccess,
} from './labor-workspace-access.js'
import { businessRecordIdSql } from './business-record-ids.js'
import { hasPolicyAction } from './permission-policies.js'
import { insertContractSaveRecord } from './contract-save-records.js'
import { writeNotification } from './notification-writer.js'
import { enqueueJob } from './job-enqueue.js'
import { contractEntityUrl } from './contract-notifications.js'
import { laborEntityUrl } from './labor-notifications.js'
import { firstAssignedPerson } from './new-quote-fields.js'
import { quotePayloadFields } from './quote-payload.js'
import { testRecordAccessibleSql } from './test-record-scope.js'

const returnBodySchema = z.object({
  recordIds: z.array(z.string().trim().min(1).max(200)).min(1).max(100),
  fromProduction: z.boolean().optional(),
  reason: z.string().trim().max(2000).optional(),
}).strict()

type ContractReturnRow = {
  contract_id: string
  business_id: string | null
  contract_status: string | null
  quote_contract_status: string | null
  contract_feishu_record_id: string | null
  production_quote_id: string
  labor_status: string | null
  labor_id: string | null
  labor_business_id: string | null
  labor_feishu_record_id: string | null
  production_order_id: string | null
  production_order_payload: unknown
  production_order_workflow_status: string | null
  production_order_void_status: string | null
  production_order_close_status: string | null
  production_order_pause_status?: string | null
  production_order_handler_union_id: string | null
  production_order_feishu_record_id: string | null
  purchaser_union_id: string | null
  effective_quoter_union_id: string | null
  supplier_name: string | null
  quote_feishu_record_id: string | null
  quote_payload: unknown
  contract_payload: unknown
}

export class ContractReturnError extends Error {
  constructor(public readonly code: string, public readonly status: number) {
    super(code)
  }
}

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function textValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function jsonFields(value: unknown) {
  return recordValue(recordValue(value).fields)
}

function returnAuditSnapshot(row: ContractReturnRow) {
  return {
    status: textValue(row.quote_contract_status) || textValue(row.contract_status) || '未下发',
    laborStatus: row.labor_status,
    workflowStatus: row.production_order_workflow_status,
  }
}

async function loadReturnRows(client: Pick<Pool, 'query'>, recordIds: string[], unionId: string, fromProduction = false) {
  const result = await client.query<ContractReturnRow>(
    `SELECT c.id AS contract_id, contract_business.business_id AS business_id,
            c.status AS contract_status,
            pq.contract_status AS quote_contract_status, c.feishu_record_id AS contract_feishu_record_id,
            c.payload AS contract_payload,
            pq.id AS production_quote_id, pq.labor_status, pq.feishu_record_id AS quote_feishu_record_id,
            pq.purchaser_union_id, pq.effective_quoter_union_id, pq.supplier_name, pq.payload AS quote_payload,
            l.id AS labor_id, ${businessRecordIdSql('labor', 'l.id')} AS labor_business_id,
            l.feishu_record_id AS labor_feishu_record_id,
            production_order.production_order_id,
            production_order.production_order_payload,
            production_order.production_order_workflow_status,
            production_order.production_order_void_status,
            production_order.production_order_close_status,
            production_order.production_order_pause_status,
            production_order.production_order_handler_union_id,
            production_order.production_order_feishu_record_id
       FROM supplier_contracts c
       JOIN production_quotes pq ON pq.id = c.production_quote_id
       LEFT JOIN LATERAL (
         SELECT id, feishu_record_id
           FROM labor_fee_confirmations
          WHERE production_quote_id = pq.id AND deleted_at IS NULL
          ORDER BY id
          LIMIT 1
       ) l ON true
       ${contractReturnProductionOrderJoin}
       ${contractBusinessIdJoinSql}
      WHERE c.deleted_at IS NULL AND pq.deleted_at IS NULL
        AND ${testRecordAccessibleSql('pq', unionId)}
        AND ${fromProduction ? 'production_order.production_order_id::text = ANY($1::text[])' : `(
          c.id::text = ANY($1::text[])
          OR pq.id::text = ANY($1::text[])
          OR pq.feishu_record_id = ANY($1::text[])
          OR ${businessRecordIdSql('contract', 'c.id')} = ANY($1::text[])
        )`}`,
    [recordIds],
  )
  return result.rows
}

// The shared relationship join exposes different aliases, so the return flow
// keeps its own projection including the close request state.
const contractReturnProductionOrderJoin = `LEFT JOIN LATERAL (
  SELECT po.id AS production_order_id, po.payload AS production_order_payload,
         po.workflow_status AS production_order_workflow_status,
         po.void_status AS production_order_void_status,
         po.close_status AS production_order_close_status,
         po.pause_status AS production_order_pause_status,
         po.handler_union_id AS production_order_handler_union_id,
         po.feishu_record_id AS production_order_feishu_record_id
    FROM production_orders po
   WHERE po.deleted_at IS NULL
     AND (
       po.id = pq.production_order_id
       OR (pq.production_order_id IS NULL AND po.feishu_record_id = pq.production_record_id)
       OR (pq.production_order_id IS NOT NULL AND po.feishu_record_id = pq.production_record_id)
     )
   ORDER BY CASE WHEN po.id = pq.production_order_id THEN 0 ELSE 1 END,
            po.updated_at DESC, po.id DESC
   LIMIT 1
) production_order ON true`

function resolveRequestedRow(rows: ContractReturnRow[], id: string) {
  return rows.find((row) => row.contract_id === id
    || row.business_id === id
    || row.production_quote_id === id
    || row.quote_feishu_record_id === id)
}

async function lockReturnTargets(client: Pick<Pool, 'query'>, rows: ContractReturnRow[]) {
  const contractIds = [...new Set(rows.map((row) => row.contract_id))].sort()
  const quoteIds = [...new Set(rows.map((row) => row.production_quote_id))].sort()
  const orderIds = [...new Set(rows.map((row) => row.production_order_id)
    .filter((id): id is string => Boolean(id)))].sort()
  if (contractIds.length) {
    await client.query(
      'SELECT id FROM supplier_contracts WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
      [contractIds],
    )
  }
  if (quoteIds.length) {
    await client.query(
      'SELECT id FROM production_quotes WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
      [quoteIds],
    )
  }
  if (orderIds.length) {
    await client.query(
      'SELECT id FROM production_orders WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY id FOR UPDATE',
      [orderIds],
    )
  }
  if (quoteIds.length) {
    await client.query(
      'SELECT id FROM labor_fee_confirmations WHERE production_quote_id = ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY id FOR UPDATE',
      [quoteIds],
    )
  }
}

function assertReturnAllowed(
  row: ContractReturnRow,
  input: { actorUnionId: string; allowAnyOwner: boolean },
) {
  if (!row.production_order_id) throw new ContractReturnError('contract_return_production_order_missing', 409)
  const orderPayload = recordValue(row.production_order_payload)
  const owner = textValue(row.production_order_handler_union_id) || textValue(orderPayload.handlerId)
  if (!input.allowAnyOwner && owner !== input.actorUnionId) {
    throw new ContractReturnError('contract_not_found', 404)
  }
  const workflow = textValue(row.production_order_workflow_status) || ''
  const voidStatus = textValue(row.production_order_void_status) || ''
  const contractStatus = textValue(row.quote_contract_status) || textValue(row.contract_status) || '未下发'
  if (contractStatus === '已作废' || voidStatus === '作废'
    || ['已作废', '已结单', '待确认作废'].includes(workflow)) {
    throw new ContractReturnError('contract_return_not_allowed', 409)
  }
  if (textValue(row.production_order_close_status) === '待审核') {
    throw new ContractReturnError('contract_return_close_pending', 409)
  }
  if (['待确认暂停', '已暂停', '待确认启用'].includes(textValue(row.production_order_pause_status) || '')) {
    throw new ContractReturnError('production_order_paused', 409)
  }
}

async function notifyReturn(
  client: Pick<Pool, 'query'>,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
  row: ContractReturnRow,
  input: { actorUnionId: string; actorName: string; reason: string; eventId: string },
) {
  const orderPayload = recordValue(row.production_order_payload)
  const quoteFields = quotePayloadFields(row.quote_payload)
  const contractFields = jsonFields(row.contract_payload)
  const purchaser = textValue(row.purchaser_union_id)
    || textValue(orderPayload.purchaserUnionId)
    || firstAssignedPerson(quoteFields.采购员, contractFields.采购员)?.unionId
    || null
  const quoter = textValue(row.effective_quoter_union_id)
    || textValue(orderPayload.quoterUnionId)
    || firstAssignedPerson(quoteFields.报价员, quoteFields.备份报价员, contractFields.报价员)?.unionId
    || null
  const reasonLine = input.reason ? `\n退回说明：${input.reason}` : ''
  const notify = async (recipientUnionId: string | null, notificationType: string, title: string, body: string,
    entityType: string, entityId: string, actionUrl: string, dedupeKey: string) => {
    if (!recipientUnionId || recipientUnionId === input.actorUnionId) return
    const notificationId = await writeNotification(client, {
      recipientUnionId,
      notificationType,
      title,
      body,
      entityType,
      entityId,
      actionUrl,
      deliveryChannel: 'feishu',
      dedupeKey,
      actorUnionId: input.actorUnionId,
    })
    if (notificationId) await enqueueJob(client, 'feishu.notification.production.text', { notificationId })
  }
  await notify(
    purchaser,
    'contract.return_modification',
    '合同已退回修改',
    `跟单员${input.actorName}已将合同退回修改。\n合同状态：待提交变更\n生产流程：跟单提交供应商\n下一步：请暂停下发；待跟单修改并重新提交、工费审核通过后再处理合同。${reasonLine}`,
    'supplier_contract',
    row.contract_id,
    contractEntityUrl(config, row.business_id || row.contract_id),
    `contract.return_modification:${row.contract_id}:${input.eventId}`,
  )
  await notify(
    quoter,
    'labor.return_modification',
    '工费已退回跟单修改',
    `跟单员${input.actorName}已将合同退回修改，本合同关联工费已退回跟单。\n生产流程：跟单提交供应商\n下一步：请暂停本轮工费处理；跟单重新提交后，工费将重新进入报价处理。${reasonLine}`,
    'labor_fee_confirmation',
    row.labor_id || row.production_quote_id,
    laborEntityUrl(config, row.labor_business_id || row.labor_id || row.production_quote_id),
    `labor.return_modification:${row.labor_id || row.contract_id}:${input.eventId}`,
  )
}

export async function returnContractsForModification(
  pool: Pool,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
  input: {
    recordIds: string[]
    reason?: string
    actorUnionId: string
    actorName: string
    actorUserId: string | null
    actingAsRole?: string | null
    allowAnyOwner?: boolean
    fromProduction?: boolean
  },
) {
  const ids = [...new Set(input.recordIds.map((id) => id.trim()).filter(Boolean))]
  if (!ids.length) throw new ContractReturnError('contract_return_empty', 400)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const resolved = await loadReturnRows(client, ids, input.actorUnionId, input.fromProduction)
    const selected: ContractReturnRow[] = []
    const seen = new Set<string>()
    for (const id of ids) {
      const matches = input.fromProduction ? resolved.filter((item) => item.production_order_id === id) : []
      if (matches.length > 1) throw new ContractReturnError('contract_return_not_allowed', 409)
      const row = input.fromProduction ? matches[0] : resolveRequestedRow(resolved, id)
      if (!row) throw new ContractReturnError('contract_not_found', 404)
      if (seen.has(row.contract_id)) continue
      seen.add(row.contract_id)
      selected.push(row)
    }
    await lockReturnTargets(client, selected)
    const lockedRows = await loadReturnRows(client, selected.map((row) => row.contract_id), input.actorUnionId)
    const locked = selected.map((row) => {
      const current = lockedRows.find((item) => item.contract_id === row.contract_id)
      if (!current || current.production_order_id !== row.production_order_id || current.production_quote_id !== row.production_quote_id) throw new ContractReturnError('contract_not_found', 404)
      return current
    })
    for (const row of locked) {
      assertReturnAllowed(row, {
        actorUnionId: input.actorUnionId,
        allowAnyOwner: input.allowAnyOwner === true,
      })
    }

    const reason = input.reason?.trim() ?? ''
    const actedAt = new Date().toISOString()
    const returned: Array<{ recordId: string; contractId: string; productionOrderId: string | null }> = []
    for (const row of locked) {
      const before = returnAuditSnapshot(row)
      if (before.status === '已撤回'
        && row.labor_status === '退回跟单'
        && row.production_order_workflow_status === '待确认供应商') {
        returned.push({
          recordId: row.contract_id,
          contractId: row.contract_id,
          productionOrderId: row.production_order_id,
        })
        continue
      }
      const previouslyIssued = ['已下发', '已变更', '已变更已下发', '合同已变更', '已下发供应商']
        .includes(before.status)
      const orderPayload = recordValue(row.production_order_payload)
      const nextOrderPayload = {
        ...orderPayload,
        contractReturnPending: true,
        contractReturnPreviouslyIssued: previouslyIssued,
        contractReturnPreviousStatus: before.status,
        contractReturnedAt: actedAt,
        contractReturnedBy: input.actorUnionId,
      }
      await client.query(
        `UPDATE production_orders
            SET workflow_status = '待确认供应商',
                payload = $2,
                sync_status = CASE WHEN NULLIF(BTRIM(feishu_record_id), '') IS NULL THEN sync_status ELSE 'pending' END
          WHERE id = $1 AND deleted_at IS NULL`,
        [row.production_order_id, JSON.stringify(nextOrderPayload)],
      )
      const contractFields = jsonFields(row.contract_payload)
      await client.query(
        `UPDATE supplier_contracts
            SET status = '已撤回',
                version = version + 1,
                payload = jsonb_set(
                  COALESCE(payload, '{}'::jsonb),
                  '{fields}',
                  COALESCE(payload->'fields', '{}'::jsonb) || $2::jsonb,
                  true
                ),
                sync_status = CASE WHEN NULLIF(BTRIM(feishu_record_id), '') IS NULL THEN sync_status ELSE 'pending' END
          WHERE id = $1 AND deleted_at IS NULL`,
        [row.contract_id, JSON.stringify({ ...contractFields, 合同状态: '已撤回', 合同导出时间: null })],
      )
      await client.query(
        `UPDATE production_quotes
            SET labor_status = '退回跟单',
                status = '退回跟单',
                contract_status = '已撤回',
                payload = jsonb_set(
                  COALESCE(payload, '{}'::jsonb),
                  '{fields}',
                  COALESCE(payload->'fields', '{}'::jsonb) || '{"确认工费状态":"退回跟单","合同状态":"已撤回","合同导出时间":null}'::jsonb,
                  true
                ),
                sync_status = CASE WHEN NULLIF(BTRIM(feishu_record_id), '') IS NULL THEN sync_status ELSE 'pending' END
          WHERE id = $1 AND deleted_at IS NULL`,
        [row.production_quote_id],
      )
      await client.query(
        `UPDATE labor_fee_confirmations
            SET status = '退回跟单',
                version = version + 1,
                urgent_at = NULL,
                snapshot = jsonb_set(
                  COALESCE(snapshot, '{}'::jsonb),
                  '{fields}',
                  COALESCE(snapshot->'fields', '{}'::jsonb) || '{"确认工费状态":"退回跟单","合同状态":"已撤回","合同导出时间":null}'::jsonb,
                  true
                ),
                sync_status = CASE WHEN $2::boolean THEN 'pending' ELSE sync_status END
          WHERE production_quote_id = $1 AND deleted_at IS NULL`,
        [row.production_quote_id, Boolean(row.labor_feishu_record_id)],
      )
      const audit = await client.query<{ id: string }>(
        `INSERT INTO audit_logs
           (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
         VALUES ($1, $2, 'production_order.contract_return_modification', 'production_order', $3, $4, $5, 'web')
         RETURNING id::text AS id`,
        [
          input.actorUserId,
          input.actingAsRole ?? null,
          row.production_order_id,
          JSON.stringify(before),
          JSON.stringify({
            status: '已撤回',
            laborStatus: '退回跟单',
            workflowStatus: '待确认供应商',
            reason,
            contractId: row.contract_id,
          }),
        ],
      )
      if (row.labor_id) {
        await client.query(
          `INSERT INTO audit_logs
             (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
           VALUES ($1, $2, 'labor.contract_return_modification', 'labor_fee_confirmation', $3, $4, $5, 'web')`,
          [
            input.actorUserId,
            input.actingAsRole ?? null,
            row.labor_id,
            JSON.stringify({ status: row.labor_status, contractStatus: before.status }),
            JSON.stringify({ status: '退回跟单', contractStatus: '已撤回', reason }),
          ],
        )
      }
      await insertContractSaveRecord(client, {
        contractId: row.contract_id,
        actorId: input.actorUserId,
        action: 'contract.return_modification',
        beforeValue: before,
        afterValue: { status: '已撤回', laborStatus: '退回跟单', workflowStatus: '待确认供应商', reason },
      })
      if (reason) {
        await client.query(
          `INSERT INTO production_order_comments
             (production_order_id, author_union_id, author_name, body, comment_type, approval_action)
           VALUES ($1, $2, $3, $4, 'general', 'contract_return_modification')`,
          [row.production_order_id, input.actorUnionId, input.actorName, reason],
        )
      }
      if (audit.rows[0]?.id) {
        await notifyReturn(client, config, row, {
          actorUnionId: input.actorUnionId,
          actorName: input.actorName,
          reason,
          eventId: audit.rows[0].id,
        })
      }
      returned.push({
        recordId: row.contract_id,
        contractId: row.contract_id,
        productionOrderId: row.production_order_id,
      })
    }
    await client.query('COMMIT')
    return { ok: true as const, returned }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

export async function registerContractReturnRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post<{ Body: unknown }>('/api/supplier-contracts/return-modification', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool || !session.userId) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getContractWorkspaceRoles(pool, session)
    if (!hasContractWorkspaceAccess(roles)) return reply.code(403).send({ error: 'contract_workspace_forbidden' })
    if (!roles.has('order_follower') && !roles.has('super_admin')) {
      return reply.code(403).send({ error: 'contract_return_forbidden' })
    }
    if (!await hasPolicyAction(pool, session, 'contract', 'contract.return_modification')) {
      return reply.code(403).send({ error: 'contract_return_forbidden' })
    }
    const parsed = returnBodySchema.safeParse(request.body ?? {})
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_contract_return_request' })
    try {
      return await returnContractsForModification(pool, config, {
        recordIds: parsed.data.recordIds,
        fromProduction: parsed.data.fromProduction,
        reason: parsed.data.reason,
        actorUnionId: session.unionId,
        actorName: session.name?.trim() || '跟单员',
        actorUserId: session.userId,
        actingAsRole: session.actingAsRole,
        allowAnyOwner: roles.has('super_admin'),
      })
    } catch (error) {
      const failure = error instanceof ContractReturnError
        ? error
        : new ContractReturnError('contract_return_failed', 500)
      if (failure.status >= 500) request.log.error({ err: error }, 'Contract return modification failed')
      return reply.code(failure.status).send({ error: failure.code, requestId: request.id })
    }
  })
}
