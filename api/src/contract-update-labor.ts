import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { contractUpdateLaborBusinessDenial } from '../../shared/contract-export-access.js'
import { laborFeishuFields, laborTransition } from '../../shared/labor-actions.js'
import { businessRecordIdSql } from './business-record-ids.js'
import { applyContractVisibility, contractJobRoles, hasContractWorkspaceAccess } from './contract-access.js'
import { contractIssueStatusLabel, notifyLaborContractStatusChange } from './contract-change-notifications.js'
import { insertContractSaveRecord } from './contract-save-records.js'
import { contractListStatusSql } from './contract-void-status.js'
import { getSessionUser } from './feishu-auth.js'
import { enqueueJob } from './job-enqueue.js'
import { laborStatusOccurrenceId } from './labor-fields.js'
import { laborEntityUrl } from './labor-notifications.js'
import { insertLaborFeishuStatus } from './labor-outbox.js'
import { insertLaborSaveRecord } from './labor-save-records.js'
import {
  CONTRACT_WORKSPACE_VISIBLE_SQL, contractBusinessIdJoinSql, contractProductionOrderJoin,
  getContractWorkspaceRoles,
  type WorkspaceRole,
} from './labor-workspace-access.js'
import { firstAssignedPerson } from './new-quote-fields.js'
import { writeNotification } from './notification-writer.js'
import { hasPolicyAction } from './permission-policies.js'
import { enqueueProductionOrderFieldUpdate, setProductionWorkflowStatusByRecordId } from './production-order-actions.js'
import { productionProcurementOrderedAtFields } from './production-order-fields.js'
import { quotePayloadFields } from './quote-payload.js'
import { productionNeedsLaborConfirmation } from '../../shared/production-labor-choice.js'
import { enqueueIssuedContractsForQuoteIfEnabled } from './supplier-collaboration-outbox.js'

const updateLaborBodySchema = z.object({
  recordIds: z.array(z.string().trim().min(1).max(200)).min(1).max(100),
  reason: z.string().trim().max(2000).optional(),
}).strict()

type ContractUpdateLaborRow = {
  contract_id: string
  business_id: string | null
  contract_status: string | null
  quote_contract_status: string | null
  contract_feishu_record_id: string | null
  production_quote_id: string
  labor_type: string | null
  labor_status: string | null
  labor_id: string | null
  labor_version: string | number | null
  labor_business_id: string | null
  labor_feishu_record_id: string | null
  production_record_id: string | null
  production_order_id: string | null
  production_order_payload: unknown
  production_order_workflow_status: string | null
  production_order_void_status: string | null
  production_order_close_status: string | null
  production_order_quote_id: string | null
  purchaser_union_id: string | null
  effective_quoter_union_id: string | null
  supplier_name: string | null
  quote_feishu_record_id: string | null
  quote_payload: unknown
  contract_payload: unknown
  skip_labor_confirmation: boolean | null
}

export class ContractUpdateLaborError extends Error {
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

async function loadUpdateLaborRows(
  client: Pick<Pool, 'query'>,
  recordIds: string[],
  scopeRoles: Set<WorkspaceRole>,
  unionId: string,
) {
  const conditions = [
    'c.deleted_at IS NULL',
    'pq.deleted_at IS NULL',
    CONTRACT_WORKSPACE_VISIBLE_SQL,
    `(
      c.id::text = ANY($1::text[])
      OR pq.id::text = ANY($1::text[])
      OR pq.feishu_record_id = ANY($1::text[])
      OR ${businessRecordIdSql('contract', 'c.id')} = ANY($1::text[])
    )`,
  ]
  const values: Array<string | number | string[]> = [recordIds]
  applyContractVisibility(conditions, values, scopeRoles, unionId)
  const result = await client.query<ContractUpdateLaborRow>(
    `SELECT c.id AS contract_id, contract_business.business_id AS business_id,
            ${contractListStatusSql} AS contract_status,
            pq.contract_status AS quote_contract_status,
            c.feishu_record_id AS contract_feishu_record_id,
            c.payload AS contract_payload,
            pq.id AS production_quote_id, pq.labor_type, pq.labor_status,
            COALESCE(pq.production_record_id, pq.production_order_id::text) AS production_record_id,
            pq.feishu_record_id AS quote_feishu_record_id,
            pq.purchaser_union_id, pq.effective_quoter_union_id, pq.supplier_name, pq.payload AS quote_payload,
            l.id AS labor_id, l.version AS labor_version,
            ${businessRecordIdSql('labor', 'l.id')} AS labor_business_id,
            l.feishu_record_id AS labor_feishu_record_id,
            production_order.production_order_id,
            production_order.production_order_payload,
            production_order.production_order_workflow_status,
            production_order.production_order_void_status,
            production_order.production_order_close_status,
            production_order.production_order_quote_id,
            (CASE WHEN production_order.production_order_payload->>'skipLaborConfirmation' = 'true' THEN true WHEN production_order.production_order_payload->>'skipLaborConfirmation' = 'false' THEN false ELSE COALESCE(production_order.production_order_payload->>'laborFlow' IN ('直接合同下单', '否'), false) END) AS skip_labor_confirmation
       FROM supplier_contracts c
       JOIN production_quotes pq ON pq.id = c.production_quote_id
       LEFT JOIN LATERAL (
         SELECT id, version, feishu_record_id
           FROM labor_fee_confirmations
          WHERE production_quote_id = pq.id AND deleted_at IS NULL
          ORDER BY id
          LIMIT 1
       ) l ON true
       ${contractProductionOrderJoin}
       ${contractBusinessIdJoinSql}
      WHERE ${conditions.join(' AND ')}`,
    values,
  )
  return result.rows
}

function resolveRequestedRow(rows: ContractUpdateLaborRow[], id: string) {
  return rows.find((row) => row.contract_id === id
    || row.business_id === id
    || row.production_quote_id === id
    || row.quote_feishu_record_id === id)
}

async function lockUpdateLaborTargets(client: Pick<Pool, 'query'>, rows: ContractUpdateLaborRow[]) {
  const contractIds = [...new Set(rows.map((row) => row.contract_id))].sort()
  const quoteIds = [...new Set(rows.map((row) => row.production_quote_id))].sort()
  const orderIds = [...new Set(rows.map((row) => row.production_order_id)
    .filter((id): id is string => Boolean(id)))].sort()
  for (const id of orderIds) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [id])
  }
  if (orderIds.length) {
    await client.query(
      'SELECT id FROM production_orders WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY id FOR UPDATE',
      [orderIds],
    )
  }
  if (quoteIds.length) {
    await client.query(
      'SELECT id FROM production_quotes WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
      [quoteIds],
    )
    await client.query(
      'SELECT id FROM labor_fee_confirmations WHERE production_quote_id = ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY id FOR UPDATE',
      [quoteIds],
    )
  }
  if (contractIds.length) {
    await client.query(
      'SELECT id FROM supplier_contracts WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
      [contractIds],
    )
  }
}

function assertUpdateLaborAllowed(row: ContractUpdateLaborRow) {
  const denial = contractUpdateLaborBusinessDenial({
    contractStatus: row.contract_status,
    laborStatus: row.labor_status,
    hasLabor: Boolean(row.labor_id),
    skipsLabor: !productionNeedsLaborConfirmation(row.production_order_payload),
    productionStatus: row.production_order_workflow_status,
    closeStatus: row.production_order_close_status,
    productionVoidStatus: row.production_order_void_status,
  })
  if (denial) throw new ContractUpdateLaborError(denial, 409)
}

function updateLaborQuoter(row: ContractUpdateLaborRow) {
  const quoteFields = quotePayloadFields(row.quote_payload)
  return textValue(row.effective_quoter_union_id)
    || textValue(recordValue(row.production_order_payload).quoterUnionId)
    || firstAssignedPerson(quoteFields.报价员, quoteFields.备份报价员, jsonFields(row.contract_payload).报价员)?.unionId
    || null
}

async function wasContractIssued(client: Pick<Pool, 'query'>, contractId: string, laborId: string) {
  const result = await client.query<{ issued: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM contract_export_items
        WHERE contract_id = $1 AND previous_status IN ('未下发', '已变更') AND next_status = '已下发'
       UNION ALL
       SELECT 1 FROM audit_logs
        WHERE (entity_type = 'supplier_contract' AND entity_id = $1 AND action = 'contract.export'
          AND before_value->>'status' IN ('未下发', '已变更') AND after_value->>'status' = '已下发')
          OR (entity_type = 'labor_fee_confirmation' AND entity_id = $2
            AND action IN ('labor.update_labor', 'labor.withdraw_approval', 'labor.contract_return_modification')
            AND (before_value->>'contractStatus' IN ('已下发', '已变更', '已变更已下发') OR before_value->>'previouslyIssued' = 'true'))
     ) AS issued`,
    [contractId, laborId],
  )
  return result.rows[0]?.issued === true
}

async function notifyQuoterUpdateLabor(
  client: Pick<Pool, 'query'>,
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>,
  row: ContractUpdateLaborRow,
  input: { actorUnionId: string; actorName: string; beforeStatus: string; reason: string; eventId: string },
) {
  if (!row.labor_id) return
  const quoter = updateLaborQuoter(row)
  if (!quoter || quoter === input.actorUnionId) return
  const beforeLabel = contractIssueStatusLabel(input.beforeStatus)
  const reasonLine = input.reason ? `\n更新说明：${input.reason}` : ''
  const body = `采购员${input.actorName}已从合同管理发起更新工费，本单已退回工费核算中。\n合同状态：待提交变更（原状态：${beforeLabel}）\n工费类型：更新工费\n下一步：请核对最新情况并重新核算工费，完成后提交老板审核。${reasonLine}`
  const notificationId = await writeNotification(client, {
    recipientUnionId: quoter,
    notificationType: 'labor.update_labor',
    title: '合同发起更新工费',
    body,
    entityType: 'labor_fee_confirmation',
    entityId: row.labor_id,
    actionUrl: laborEntityUrl(config, row.labor_business_id || row.labor_id),
    deliveryChannel: 'feishu',
    dedupeKey: `labor.update_labor:${row.labor_id}:${input.eventId}:${quoter}`,
    actorUnionId: input.actorUnionId,
  })
  if (notificationId) {
    await enqueueJob(client, 'feishu.notification.production.text', { notificationId })
  }
}

export async function initiateContractUpdateLabor(
  pool: Pool,
  config: AppConfig,
  input: {
    recordIds: string[]
    reason?: string
    actorUnionId: string
    actorName: string
    actorUserId: string
    actingAsRole?: string | null
    roles: Set<WorkspaceRole>
  },
) {
  const ids = [...new Set(input.recordIds.map((id) => id.trim()).filter(Boolean))]
  if (!ids.length) throw new ContractUpdateLaborError('contract_update_labor_empty', 400)
  const scopeRoles = contractJobRoles(input.roles) as Set<WorkspaceRole>
  if (!scopeRoles.size) throw new ContractUpdateLaborError('contract_update_labor_forbidden', 403)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const resolved = await loadUpdateLaborRows(client, ids, scopeRoles, input.actorUnionId)
    const selected: ContractUpdateLaborRow[] = []
    const seen = new Set<string>()
    for (const id of ids) {
      const row = resolveRequestedRow(resolved, id)
      if (!row) throw new ContractUpdateLaborError('contract_not_found', 404)
      if (seen.has(row.contract_id)) continue
      seen.add(row.contract_id)
      selected.push(row)
    }
    await lockUpdateLaborTargets(client, selected)
    const lockedRows = await loadUpdateLaborRows(
      client,
      selected.map((row) => row.contract_id),
      scopeRoles,
      input.actorUnionId,
    )
    const locked: ContractUpdateLaborRow[] = []
    for (const row of selected) {
      const fresh = lockedRows.find((item) => item.contract_id === row.contract_id)
      if (!fresh) throw new ContractUpdateLaborError('contract_not_found', 404)
      assertUpdateLaborAllowed(fresh)
      locked.push(fresh)
    }

    const reason = input.reason?.trim() ?? ''
    const actedAt = new Date().toISOString()
    const updated: Array<{ recordId: string; contractId: string; laborId: string; status: string; laborType: string; contractStatus: string }> = []
    for (const row of locked) {
      const beforeStatus = textValue(row.quote_contract_status) || textValue(row.contract_status) || '未下发'
      const transition = laborTransition('update_labor', {
        laborStatus: row.labor_status,
        laborType: row.labor_type,
        contractStatus: beforeStatus,
      })
      if (!transition) throw new ContractUpdateLaborError('contract_update_labor_failed', 500)
      const feishuFields = laborFeishuFields(transition)
      const quoteFeishuRecordId = textValue(row.quote_feishu_record_id)
      const laborFeishuRecordId = textValue(row.labor_feishu_record_id)
      const nextLaborVersion = Number(row.labor_version ?? 1) + 1
      const quoter = updateLaborQuoter(row)
      const laborId = row.labor_id
      if (!laborId) throw new ContractUpdateLaborError('contract_update_labor_failed', 500)

      const previouslyIssued = ['已下发', '已变更', '已变更已下发'].includes(beforeStatus)
        || await wasContractIssued(client, row.contract_id, laborId)

      await client.query(
        `UPDATE production_quotes
            SET labor_status = $2,
                status = $2,
                labor_type = COALESCE($3, labor_type),
                contract_status = COALESCE($4, contract_status),
                effective_quoter_union_id = COALESCE(NULLIF(BTRIM(effective_quoter_union_id), ''), $6),
                payload = jsonb_set(
                  COALESCE(payload, '{}'::jsonb),
                  '{fields}',
                  COALESCE(payload->'fields', '{}'::jsonb) || $5::jsonb,
                  true
                ),
                sync_status = CASE WHEN NULLIF(BTRIM(feishu_record_id), '') IS NULL THEN sync_status ELSE 'pending' END
          WHERE id = $1 AND deleted_at IS NULL`,
        [row.production_quote_id, transition.laborStatus, transition.laborType ?? null, transition.contractStatus ?? null, JSON.stringify(feishuFields), quoter],
      )

      await client.query(
        `UPDATE labor_fee_confirmations
            SET status = $2,
                version = version + 1,
                urgent_at = NULL,
                snapshot = jsonb_set(
                  COALESCE(snapshot, '{}'::jsonb),
                  '{fields}',
                  COALESCE(snapshot->'fields', '{}'::jsonb) || $3::jsonb,
                  true
                ),
                sync_status = CASE WHEN $4::boolean THEN 'pending' ELSE sync_status END
          WHERE id = $1 AND deleted_at IS NULL`,
        [laborId, transition.laborStatus, JSON.stringify(feishuFields), Boolean(laborFeishuRecordId || quoteFeishuRecordId)],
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

      await enqueueIssuedContractsForQuoteIfEnabled(client, config, row.production_quote_id, '来源状态变化')

      const productionRecordId = row.production_order_id ?? row.production_record_id
      if (row.production_order_workflow_status !== '已结单') {
        await setProductionWorkflowStatusByRecordId(client, productionRecordId, '工费确认中')
        await enqueueProductionOrderFieldUpdate(client, {
          recordId: productionRecordId,
          fields: productionProcurementOrderedAtFields(null),
          idempotencyKey: `feishu.production_order.labor:${laborId}:v${nextLaborVersion}:withdraw`,
        })
      }

      if (reason) {
        await client.query(
          `INSERT INTO labor_comments (labor_fee_confirmation_id, author_union_id, author_name, body, comment_type, approval_action)
           VALUES ($1, $2, $3, $4, 'general', 'update_labor')`,
          [laborId, input.actorUnionId, input.actorName, reason],
        )
      }

      await insertLaborFeishuStatus(client, {
        laborId,
        productionQuoteId: row.production_quote_id,
        recordId: quoteFeishuRecordId ?? '',
        action: 'update_labor',
        fromStatus: row.labor_status ?? '',
        fields: feishuFields,
        occurrenceId: laborStatusOccurrenceId(laborId, 'update_labor', row.labor_status ?? '', nextLaborVersion),
      })

      const beforeValue = { status: row.labor_status, laborType: row.labor_type, contractStatus: beforeStatus, ...(previouslyIssued && !['已下发', '已变更'].includes(beforeStatus) ? { previouslyIssued } : {}) }
      const afterValue = {
        status: transition.laborStatus,
        laborType: transition.laborType ?? '更新工费',
        contractStatus: '已撤回',
        reason: reason || null,
        contractId: row.contract_id,
      }
      const auditResult = await client.query<{ id: string }>(
        `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
         VALUES ($1, $2, 'labor.update_labor', 'labor_fee_confirmation', $3, $4, $5, 'web')
         RETURNING id::text AS id`,
        [input.actorUserId, input.actingAsRole ?? null, laborId, beforeValue, afterValue],
      )
      await insertLaborSaveRecord(client, {
        laborId,
        actorId: input.actorUserId,
        action: 'labor.update_labor.save',
        beforeValue,
        afterValue,
      })
      await insertContractSaveRecord(client, {
        contractId: row.contract_id,
        actorId: input.actorUserId,
        action: 'contract.update_labor',
        beforeValue: { status: beforeStatus, laborStatus: row.labor_status, laborType: row.labor_type },
        afterValue: { status: '已撤回', laborStatus: transition.laborStatus, laborType: transition.laborType ?? '更新工费', reason: reason || null },
      })

      const eventId = auditResult.rows[0]?.id || `${row.contract_id}:${nextLaborVersion}`
      await notifyQuoterUpdateLabor(client, config, row, {
        actorUnionId: input.actorUnionId,
        actorName: input.actorName,
        beforeStatus,
        reason,
        eventId,
      })
      await notifyLaborContractStatusChange(client, config, {
        action: 'update_labor',
        beforeContractStatus: beforeStatus,
        afterContractStatus: '已撤回',
        operatorUnionId: input.actorUnionId,
        operatorName: input.actorName,
        actedAt,
        auditId: eventId,
        reason,
        laborId,
        productionQuoteId: row.production_quote_id,
        feishuRecordId: quoteFeishuRecordId,
        purchaserUnionId: row.purchaser_union_id,
        supplierName: row.supplier_name,
      })

      updated.push({
        recordId: row.contract_id,
        contractId: row.contract_id,
        laborId,
        status: transition.laborStatus,
        laborType: transition.laborType ?? '更新工费',
        contractStatus: '已撤回',
      })
    }

    await client.query('COMMIT')
    return { ok: true as const, updated }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

export async function registerContractUpdateLaborRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post<{ Body: unknown }>('/api/supplier-contracts/update-labor', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool || !session.userId) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getContractWorkspaceRoles(pool, session)
    if (!hasContractWorkspaceAccess(roles)) return reply.code(403).send({ error: 'contract_workspace_forbidden' })
    if (!roles.has('purchaser') && !roles.has('super_admin')) {
      return reply.code(403).send({ error: 'contract_update_labor_forbidden' })
    }
    if (!await hasPolicyAction(pool, session, 'contract', 'contract.update_labor')) {
      return reply.code(403).send({ error: 'contract_update_labor_forbidden' })
    }
    const parsed = updateLaborBodySchema.safeParse(request.body ?? {})
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_contract_update_labor_request' })
    try {
      return await initiateContractUpdateLabor(pool, config, {
        recordIds: parsed.data.recordIds,
        reason: parsed.data.reason,
        actorUnionId: session.unionId,
        actorName: session.name?.trim() || '采购员',
        actorUserId: session.userId,
        actingAsRole: session.actingAsRole,
        roles,
      })
    } catch (error) {
      const failure = error instanceof ContractUpdateLaborError
        ? error
        : new ContractUpdateLaborError('contract_update_labor_failed', 500)
      if (failure.status >= 500) request.log.error({ err: error }, 'Contract update labor failed')
      return reply.code(failure.status).send({ error: failure.code, requestId: request.id })
    }
  })
}
