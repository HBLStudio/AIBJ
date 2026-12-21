import type { Pool, PoolClient } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { laborFeishuFields, laborTransition } from '../../shared/labor-actions.js'
import { canUpdateBitableLaborAsQuoter, bitableLaborSource, bitableLaborProductionMatchSql, bitableLaborUpdateContractSql } from './labor-bitable-update-access.js'
import type { PermissionSession } from './permission-policies.js'
import { laborStatusOccurrenceId } from './labor-fields.js'
import { insertLaborFeishuStatus } from './labor-outbox.js'
import { insertLaborSaveRecord } from './labor-save-records.js'
import { enqueueProductionOrderFieldUpdate, setProductionWorkflowStatusByRecordId } from './production-order-actions.js'
import { productionProcurementOrderedAtFields } from './production-order-fields.js'
import { enqueueIssuedContractsForQuoteIfEnabled } from './supplier-collaboration-outbox.js'
import { insertContractSaveRecord } from './contract-save-records.js'

type Candidate = {
  contract_id: string
  contract_status: string | null
  quote_id: string
  quote_record_id: string | null
  labor_id: string
  labor_record_id: string | null
  labor_version: string | number
  labor_status: string
  labor_type: string | null
  production_record_id: string | null
  production_order_id: string | null
  production_order_closed: boolean
  effective_quoter_union_id: string | null
  purchaser_union_id: string | null
  source_name: string | null
}

function laborUpdateCandidateSql(base: string, table: string, actor: string, unionId: string, laborIdCondition: string) {
  return `SELECT sc.id AS contract_id, COALESCE(NULLIF(BTRIM(pq.contract_status), ''), sc.status) AS contract_status,
      pq.id AS quote_id, pq.feishu_record_id AS quote_record_id,
      l.id AS labor_id, l.feishu_record_id AS labor_record_id, l.version AS labor_version,
      pq.labor_status AS labor_status, pq.labor_type, pq.production_record_id,
      po.id::text AS production_order_id, (po.workflow_status = '已结单') AS production_order_closed,
      pq.effective_quoter_union_id, pq.purchaser_union_id,
      COALESCE(NULLIF(BTRIM(sc.payload #>> '{fields,供应商}'), ''), pq.supplier_name) AS source_name
    FROM labor_fee_confirmations l
    JOIN production_quotes pq ON pq.id = l.production_quote_id AND pq.deleted_at IS NULL
    JOIN supplier_contracts sc ON sc.production_quote_id = pq.id AND sc.deleted_at IS NULL
    LEFT JOIN production_orders po ON ${bitableLaborProductionMatchSql} AND po.deleted_at IS NULL
    WHERE ${laborIdCondition} AND l.deleted_at IS NULL
      AND sc.id::text = ${bitableLaborUpdateContractSql(base, table, actor, unionId)}`
}

export function bitableLaborUpdateCandidateSql(base: string, table: string, actor: string, unionId = '') {
  return laborUpdateCandidateSql(base, table, actor, unionId, 'l.id::text = $4')
}

function bitableLaborUpdateCandidatesSql(base: string, table: string, actor: string, unionId: string) {
  return laborUpdateCandidateSql(base, table, actor, unionId, 'l.id::text = ANY($4::text[])')
}

export type BitableLaborUpdateResult = {
  status: string
  laborType: '更新工费'
  contractStatus: '已撤回'
  auditId: string
  previouslyIssued: boolean
  laborId: string
  productionQuoteId: string
  feishuRecordId: string | null
  contractId: string
  beforeContractStatus: string
  purchaserUnionId: string | null
  supplierName: string | null
  quoterUnionId: string | null
}

async function updateLockedBitableLabor(
  client: PoolClient,
  config: AppConfig,
  session: Exclude<PermissionSession, null>,
  row: Candidate,
): Promise<BitableLaborUpdateResult> {
  const beforeStatus = row.contract_status?.trim() || '未下发'
  const previouslyIssued = ['已下发', '已变更', '已变更已下发'].includes(beforeStatus)
    || (await client.query<{ issued: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM contract_export_items WHERE contract_id = $1
           AND previous_status IN ('未下发', '已变更') AND next_status = '已下发'
         UNION ALL
         SELECT 1 FROM audit_logs WHERE entity_type = 'supplier_contract' AND entity_id = $1
           AND action = 'contract.export' AND before_value->>'status' IN ('未下发', '已变更')
           AND after_value->>'status' = '已下发'
         UNION ALL
         SELECT 1 FROM audit_logs WHERE entity_type = 'labor_fee_confirmation' AND entity_id = $2
           AND action IN ('labor.update_labor', 'labor.withdraw_approval', 'labor.contract_return_modification')
           AND (before_value->>'contractStatus' IN ('已下发', '已变更', '已变更已下发')
             OR before_value->>'previouslyIssued' = 'true')
       ) AS issued`, [row.contract_id, row.labor_id],
    )).rows[0]?.issued === true
  const transition = laborTransition('update_labor', {
    laborStatus: row.labor_status,
    laborType: row.labor_type,
    contractStatus: beforeStatus,
  })
  if (!transition) throw new Error('labor_bitable_update_not_allowed')
  const fields = laborFeishuFields(transition)
  const quoteRecordId = row.quote_record_id?.trim() || ''
  const nextVersion = Number(row.labor_version) + 1
  await client.query(
    `UPDATE production_quotes SET labor_status = $2, status = $2, labor_type = $3,
        contract_status = '已撤回', payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{fields}',
        COALESCE(payload->'fields', '{}'::jsonb) || $4::jsonb, true),
        sync_status = CASE WHEN NULLIF(BTRIM(feishu_record_id), '') IS NULL THEN sync_status ELSE 'pending' END
      WHERE id = $1`,
    [row.quote_id, transition.laborStatus, transition.laborType ?? '更新工费', JSON.stringify(fields)],
  )
  await client.query(
    `UPDATE labor_fee_confirmations SET status = $2, version = version + 1, urgent_at = NULL,
        snapshot = jsonb_set(COALESCE(snapshot, '{}'::jsonb), '{fields}',
        COALESCE(snapshot->'fields', '{}'::jsonb) || $3::jsonb, true),
        sync_status = CASE WHEN $4::boolean THEN 'pending' ELSE sync_status END
      WHERE id = $1`,
    [row.labor_id, transition.laborStatus, JSON.stringify(fields), Boolean(row.labor_record_id || quoteRecordId)],
  )
  await client.query(
    `UPDATE supplier_contracts SET status = '已撤回', version = version + 1,
        payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{fields}',
        COALESCE(payload->'fields', '{}'::jsonb) || '{"合同状态":"已撤回","合同导出时间":null}'::jsonb, true),
        sync_status = CASE WHEN NULLIF(BTRIM(feishu_record_id), '') IS NULL THEN sync_status ELSE 'pending' END
      WHERE id = $1`,
    [row.contract_id],
  )
  await enqueueIssuedContractsForQuoteIfEnabled(client, config, row.quote_id, '来源状态变化')
  const productionRecordId = row.production_order_id || row.production_record_id
  if (productionRecordId && !row.production_order_closed) {
    await setProductionWorkflowStatusByRecordId(client, productionRecordId, '工费确认中')
    await enqueueProductionOrderFieldUpdate(client, {
      recordId: productionRecordId,
      fields: productionProcurementOrderedAtFields(null),
      idempotencyKey: `feishu.production_order.labor:${row.labor_id}:v${nextVersion}:withdraw`,
    })
  }
  await insertLaborFeishuStatus(client, {
    laborId: row.labor_id,
    productionQuoteId: row.quote_id,
    recordId: quoteRecordId,
    action: 'update_labor',
    fromStatus: row.labor_status,
    fields,
    occurrenceId: laborStatusOccurrenceId(row.labor_id, 'update_labor', row.labor_status, nextVersion),
  })
  const beforeValue = { status: row.labor_status, laborType: row.labor_type, contractStatus: beforeStatus, previouslyIssued }
  const afterValue = { status: transition.laborStatus, laborType: '更新工费', contractStatus: '已撤回' }
  const audit = await client.query<{ id: string }>(
    `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
     VALUES ($1, $2, 'labor.update_labor', 'labor_fee_confirmation', $3, $4, $5, 'web') RETURNING id::text AS id`,
    [session.userId, session.actingAsRole ?? null, row.labor_id, beforeValue, afterValue],
  )
  await insertLaborSaveRecord(client, {
    laborId: row.labor_id, actorId: session.userId!, action: 'labor.update_labor.save', beforeValue, afterValue,
  })
  await insertContractSaveRecord(client as never, {
    contractId: row.contract_id, actorId: session.userId, action: 'contract.update_labor',
    beforeValue: { status: beforeStatus, laborStatus: row.labor_status, laborType: row.labor_type },
    afterValue: { status: '已撤回', laborStatus: transition.laborStatus, laborType: '更新工费' },
  })
  const auditId = audit.rows[0]?.id ?? `${row.contract_id}:${nextVersion}`
  if (row.production_order_id) {
    await client.query(
      `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
       VALUES ($1, $2, 'contract.update_labor', 'supplier_contract', $3, $4, $5, 'web')`,
      [session.userId, session.actingAsRole ?? null, row.contract_id,
        { status: beforeStatus, laborStatus: row.labor_status, laborType: row.labor_type },
        { status: '已撤回', laborStatus: transition.laborStatus, laborType: '更新工费' }],
    )
  }
  return {
    status: transition.laborStatus, laborType: '更新工费', contractStatus: '已撤回', auditId,
    previouslyIssued, laborId: row.labor_id, productionQuoteId: row.quote_id,
    feishuRecordId: quoteRecordId || null, contractId: row.contract_id, beforeContractStatus: beforeStatus,
    purchaserUnionId: row.purchaser_union_id, supplierName: row.source_name, quoterUnionId: row.effective_quoter_union_id,
  }
}

export async function updateBitableLaborBatch(
  pool: Pool,
  config: AppConfig,
  session: Exclude<PermissionSession, null>,
  roles: Set<string>,
  laborIds: string[],
) {
  const ids = [...new Set(laborIds.map((id) => id.trim()).filter(Boolean))]
  if (!ids.length) throw new Error('labor_bitable_update_empty')
  const source = bitableLaborSource(config) ?? [null, null]
  if (!await canUpdateBitableLaborAsQuoter(pool, session, roles)) {
    throw new Error('labor_bitable_update_forbidden')
  }
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const candidateSql = bitableLaborUpdateCandidatesSql('$1', '$2', '$3', session.unionId ?? '')
    const initial = await client.query<Candidate>(candidateSql, [...source, session.unionId ?? '', ids])
    const initialById = new Map(initial.rows.map((row) => [row.labor_id, row]))
    if (initial.rows.length !== ids.length || ids.some((id) => !initialById.has(id))) {
      throw new Error('labor_bitable_update_not_allowed')
    }
    const initialRows = [...initial.rows].sort((left, right) => left.labor_id.localeCompare(right.labor_id))
    const productionOrderIds = [...new Set(initialRows.map((row) => row.production_order_id).filter((id): id is string => Boolean(id)))].sort()
    for (const productionOrderId of productionOrderIds) {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [productionOrderId])
      await client.query('SELECT id FROM production_orders WHERE id::text = $1 FOR UPDATE', [productionOrderId])
    }
    const quoteIds = [...new Set(initialRows.map((row) => row.quote_id))].sort()
    await client.query(
      `SELECT pq.id FROM production_quotes pq JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id
        WHERE pq.id::text = ANY($1::text[]) AND l.id::text = ANY($2::text[])
        ORDER BY pq.id::text, l.id::text FOR UPDATE OF pq, l`,
      [quoteIds, ids],
    )
    const contractIds = [...new Set(initialRows.map((row) => row.contract_id))].sort()
    await client.query(
      'SELECT id FROM supplier_contracts WHERE id::text = ANY($1::text[]) ORDER BY id::text FOR UPDATE',
      [contractIds],
    )
    if (!await canUpdateBitableLaborAsQuoter(client as unknown as Pool, session, roles)) {
      throw new Error('labor_bitable_update_forbidden')
    }
    const locked = await client.query<Candidate>(candidateSql, [...source, session.unionId ?? '', ids])
    const lockedById = new Map(locked.rows.map((row) => [row.labor_id, row]))
    if (locked.rows.length !== ids.length || ids.some((id) => {
      const before = initialById.get(id)
      const after = lockedById.get(id)
      return !before || !after || after.contract_id !== before.contract_id || after.quote_id !== before.quote_id
        || after.production_order_id !== before.production_order_id || after.production_record_id !== before.production_record_id
    })) {
      throw new Error('labor_bitable_update_not_allowed')
    }
    const results: BitableLaborUpdateResult[] = []
    for (const row of [...locked.rows].sort((left, right) => left.labor_id.localeCompare(right.labor_id))) {
      results.push(await updateLockedBitableLabor(client, config, session, row))
    }
    await client.query('COMMIT')
    const resultsById = new Map(results.map((result) => [result.laborId, result]))
    return ids.map((id) => resultsById.get(id)!)
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

export async function updateBitableLabor(
  pool: Pool,
  config: AppConfig,
  session: Exclude<PermissionSession, null>,
  roles: Set<string>,
  laborId: string,
) {
  const [result] = await updateBitableLaborBatch(pool, config, session, roles, [laborId])
  if (!result) throw new Error('labor_bitable_update_not_allowed')
  return result
}
