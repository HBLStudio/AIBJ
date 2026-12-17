import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { laborFeishuFields, laborTransition } from '../../shared/labor-actions.js'
import { canUpdateBitableLaborAsQuoter, bitableLaborSource } from './labor-bitable-update-access.js'
import type { PermissionSession } from './permission-policies.js'
import { testRecordAccessibleSql } from './test-record-scope.js'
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
  contract_payload: unknown
  quote_id: string
  quote_record_id: string | null
  labor_id: string
  labor_record_id: string | null
  labor_version: string | number
  labor_status: string
  labor_type: string | null
  production_record_id: string | null
  production_order_id: string | null
  production_order_status: string | null
  production_order_payload: unknown
  production_order_closed: boolean
  production_order_skipped_labor: boolean
  effective_quoter_union_id: string | null
  purchaser_union_id: string | null
  sku: string | null
  source_name: string | null
}

export function bitableLaborUpdateCandidateSql(base: string, table: string, actor: string) {
  return `SELECT sc.id AS contract_id, COALESCE(NULLIF(BTRIM(pq.contract_status), ''), sc.status) AS contract_status, sc.payload AS contract_payload,
      pq.id AS quote_id, pq.feishu_record_id AS quote_record_id,
      l.id AS labor_id, l.feishu_record_id AS labor_record_id, l.version AS labor_version,
      pq.labor_status AS labor_status, pq.labor_type, pq.production_record_id,
      po.id::text AS production_order_id, po.workflow_status AS production_order_status,
      po.payload AS production_order_payload, (po.workflow_status = '已结单') AS production_order_closed,
      (po.id IS NOT NULL AND CASE po.payload->>'skipLaborConfirmation'
        WHEN 'true' THEN true WHEN 'false' THEN false
        ELSE COALESCE(po.payload->>'laborFlow' IN ('直接合同下单', '否'), false) END) AS production_order_skipped_labor,
      pq.effective_quoter_union_id, pq.purchaser_union_id, pq.payload #>> '{fields,SKU}' AS sku,
      COALESCE(NULLIF(BTRIM(sc.payload #>> '{fields,供应商}'), ''), pq.supplier_name) AS source_name
    FROM labor_fee_confirmations l
    JOIN production_quotes pq ON pq.id = l.production_quote_id AND pq.deleted_at IS NULL
    JOIN supplier_contracts sc ON sc.production_quote_id = pq.id AND sc.deleted_at IS NULL
    LEFT JOIN LATERAL (
      SELECT candidate.* FROM production_orders candidate
       WHERE candidate.deleted_at IS NULL AND (
         candidate.id = pq.production_order_id OR (pq.production_order_id IS NULL
           AND candidate.feishu_record_id = NULLIF(BTRIM(pq.production_record_id), '')))
       ORDER BY CASE WHEN candidate.id = pq.production_order_id THEN 0 ELSE 1 END
       LIMIT 1
    ) po ON true
    WHERE l.id = $4 AND l.deleted_at IS NULL
      AND pq.source_base_token = ${base} AND pq.source_table_id = ${table}
      AND NULLIF(BTRIM(pq.feishu_record_id), '') IS NOT NULL
      AND NULLIF(BTRIM(l.legacy_labor_id), '') IS NULL
      AND pq.effective_quoter_union_id = ${actor}
      AND ${testRecordAccessibleSql('pq', actor)}
      AND pq.labor_status = '审核通过' AND l.status = '审核通过'
      AND COALESCE(BTRIM(pq.contract_status), '') NOT IN ('已撤回', '已作废')
      AND COALESCE(BTRIM(sc.status), '') NOT IN ('已撤回', '已作废')
      AND (po.id IS NULL OR (
        COALESCE(po.workflow_status, '') NOT IN ('待确认作废', '已作废')
        AND COALESCE(po.void_status, '') <> '作废'
        AND COALESCE(po.close_status, '') <> '待审核'
        AND CASE po.payload->>'skipLaborConfirmation'
          WHEN 'true' THEN false WHEN 'false' THEN true
          ELSE COALESCE(po.payload->>'laborFlow' NOT IN ('直接合同下单', '否'), true) END
      ))
      AND (SELECT COUNT(*) FROM supplier_contracts unique_sc
        WHERE unique_sc.production_quote_id = pq.id AND unique_sc.deleted_at IS NULL) = 1`
}

export async function updateBitableLabor(
  pool: Pool,
  config: AppConfig,
  session: Exclude<PermissionSession, null>,
  roles: Set<string>,
  laborId: string,
) {
  const source = bitableLaborSource(config)
  if (!source || !await canUpdateBitableLaborAsQuoter(pool, session, roles)) {
    throw new Error('labor_bitable_update_forbidden')
  }
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const candidateSql = bitableLaborUpdateCandidateSql('$1', '$2', '$3')
    const first = await client.query<Candidate>(`${candidateSql} AND l.id = $4`, [...source, session.unionId ?? '', laborId])
    if (first.rows.length !== 1) throw new Error('labor_bitable_update_not_allowed')
    const initial = first.rows[0]!
    if (initial.production_order_id) {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [initial.production_order_id])
      await client.query('SELECT id FROM production_orders WHERE id = $1 FOR UPDATE', [initial.production_order_id])
    }
    await client.query(
      `SELECT pq.id FROM production_quotes pq JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id
        WHERE l.id = $1 FOR UPDATE OF pq, l`,
      [laborId],
    )
    await client.query('SELECT id FROM supplier_contracts WHERE id = $1 FOR UPDATE', [initial.contract_id])
    if (!await canUpdateBitableLaborAsQuoter(client as unknown as Pool, session, roles)) {
      throw new Error('labor_bitable_update_forbidden')
    }
    const locked = await client.query<Candidate>(`${candidateSql} AND l.id = $4`, [...source, session.unionId ?? '', laborId])
    const row = locked.rows.length === 1 ? locked.rows[0] : null
    if (!row) throw new Error('labor_bitable_update_not_allowed')
    const beforeStatus = row.contract_status?.trim() || '已下发'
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
          sync_status = CASE WHEN NULLIF(BTRIM(feishu_record_id), '') IS NULL THEN sync_status ELSE 'pending' END
        WHERE id = $1`,
      [row.labor_id, transition.laborStatus, JSON.stringify(fields)],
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
    if (row.production_record_id && !row.production_order_closed) {
      await setProductionWorkflowStatusByRecordId(client, row.production_record_id, '工费确认中')
      await enqueueProductionOrderFieldUpdate(client, {
        recordId: row.production_record_id,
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
    await client.query('COMMIT')
    return {
      status: transition.laborStatus, laborType: '更新工费', contractStatus: '已撤回', auditId,
      previouslyIssued, laborId: row.labor_id, productionQuoteId: row.quote_id,
      feishuRecordId: quoteRecordId || null, contractId: row.contract_id, beforeContractStatus: beforeStatus,
      purchaserUnionId: row.purchaser_union_id, supplierName: row.source_name, quoterUnionId: row.effective_quoter_union_id,
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}
