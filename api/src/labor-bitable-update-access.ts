import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { getPolicyRoles, type PermissionSession } from './permission-policies.js'
import { testRecordAccessibleSql } from './test-record-scope.js'
import { LEGACY_LABOR_SOURCE_BASE_TOKEN, LEGACY_LABOR_SOURCE_TABLE_ID } from '../../shared/legacy-labor-import.js'

export const BITABLE_LABOR_UPDATE_POLICY = 'labor.update_bitable_labor'

export function bitableLaborSource(config: Pick<AppConfig, 'FEISHU_LABOR_CONTRACT_BASE_TOKEN' | 'FEISHU_NEW_QUOTE_TABLE_ID'>) {
  const base = config.FEISHU_LABOR_CONTRACT_BASE_TOKEN?.trim()
  const table = config.FEISHU_NEW_QUOTE_TABLE_ID?.trim()
  return base && table ? [base, table] as const : null
}

export async function canUpdateBitableLaborAsQuoter(pool: Pool, session: PermissionSession, roles: Set<string>) {
  return roles.has('quoter') && Boolean(session?.unionId)
    && (await getPolicyRoles(pool, session, ['labor'], BITABLE_LABOR_UPDATE_POLICY, ['quoter'])).has('quoter')
}

// A historical production association, when present, comes from the saved IDs only.
export const bitableLaborProductionMatchSql = `(po.id = pq.production_order_id OR (
  pq.production_order_id IS NULL AND po.feishu_record_id = NULLIF(BTRIM(pq.production_record_id), '')
))`

// Returns the one eligible active contract for the same checks in the list and in the transaction.
export function bitableLaborUpdateContractSql(base: string, table: string, actor: string, unionId = '') {
  return `(SELECT MIN(sc.id::text) FROM supplier_contracts sc
    WHERE sc.production_quote_id = pq.id AND sc.deleted_at IS NULL
      AND (
        (pq.source_base_token = ${base} AND pq.source_table_id = ${table}
          AND NULLIF(BTRIM(pq.feishu_record_id), '') IS NOT NULL)
        OR (pq.source_base_token = 'local' AND pq.source_table_id = 'production_orders'
          AND pq.feishu_record_id IS NULL AND pq.payload #>> '{source,origin}' = 'local_production_order'
          AND EXISTS (SELECT 1 FROM production_orders local_po WHERE local_po.id = pq.production_order_id
            AND local_po.deleted_at IS NULL)
          AND NOT EXISTS (SELECT 1 FROM production_quotes other_pq
            WHERE other_pq.production_order_id = pq.production_order_id AND other_pq.deleted_at IS NULL
              AND other_pq.id <> pq.id))
        OR (NULLIF(BTRIM(l.legacy_labor_id), '') IS NOT NULL
          AND pq.source_base_token = '${LEGACY_LABOR_SOURCE_BASE_TOKEN}:' || l.legacy_labor_id
          AND pq.source_table_id = '${LEGACY_LABOR_SOURCE_TABLE_ID}'
          AND NULLIF(BTRIM(pq.feishu_record_id), '') IS NULL
          AND pq.payload #>> '{source,origin}' = 'legacy_labor_import'
          AND pq.payload #>> '{source,legacy_record_id}' = l.legacy_labor_id
          AND pq.production_order_id IS NULL
          AND NULLIF(BTRIM(pq.production_record_id), '') IS NULL)
      )
      AND pq.effective_quoter_union_id = ${actor}
      AND ${testRecordAccessibleSql('pq', unionId)}
      AND pq.labor_status = '审核通过' AND l.status = '审核通过'
      AND NOT EXISTS (SELECT 1 FROM labor_fee_confirmations other_l
        WHERE other_l.production_quote_id = pq.id AND other_l.deleted_at IS NULL AND other_l.id <> l.id)
      AND COALESCE(BTRIM(pq.contract_status), '') NOT IN ('已撤回', '已作废')
      AND NOT EXISTS (
        SELECT 1 FROM production_orders po WHERE ${bitableLaborProductionMatchSql}
          AND (po.deleted_at IS NOT NULL OR po.workflow_status IN ('待确认作废', '已作废') OR po.void_status = '作废'
            OR po.close_status = '待审核'
            OR po.pause_status IN ('待确认暂停', '已暂停', '待确认启用')
            OR (CASE po.payload->>'skipLaborConfirmation'
                  WHEN 'true' THEN true WHEN 'false' THEN false
                  ELSE COALESCE(po.payload->>'laborFlow' IN ('直接合同下单', '否'), false) END))
      )
    HAVING COUNT(*) = 1 AND BOOL_AND(COALESCE(BTRIM(sc.status), '') NOT IN ('已撤回', '已作废')))`
}
