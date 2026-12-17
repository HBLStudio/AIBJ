import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { getPolicyRoles, type PermissionSession } from './permission-policies.js'
import { testRecordAccessibleSql } from './test-record-scope.js'

export const BITABLE_LABOR_UPDATE_POLICY = 'labor.update_bitable_labor'

export function bitableLaborSource(config: Pick<AppConfig, 'FEISHU_LABOR_CONTRACT_BASE_TOKEN' | 'FEISHU_NEW_QUOTE_TABLE_ID'>) {
  const base = config.FEISHU_LABOR_CONTRACT_BASE_TOKEN?.trim()
  const table = config.FEISHU_NEW_QUOTE_TABLE_ID?.trim()
  return base && table ? [base, table] : null
}

export async function canUpdateBitableLaborAsQuoter(pool: Pool, session: PermissionSession, roles: Set<string>) {
  return roles.has('quoter') && Boolean(session?.unionId)
    && (await getPolicyRoles(pool, session, ['labor'], BITABLE_LABOR_UPDATE_POLICY, ['quoter'])).has('quoter')
}

// A historical production association, when present, comes from the saved IDs only.
export const bitableLaborProductionMatchSql = `(po.id = pq.production_order_id OR (
  pq.production_order_id IS NULL AND po.feishu_record_id = NULLIF(BTRIM(pq.production_record_id), '')
))`

// Returns the one eligible active contract, or NULL. Used for both button visibility and locked writes.
export function bitableLaborUpdateContractSql(base: string, table: string, actor: string) {
  return `(SELECT MIN(sc.id::text) FROM supplier_contracts sc
    WHERE sc.production_quote_id = pq.id AND sc.deleted_at IS NULL
      AND pq.source_base_token = ${base} AND pq.source_table_id = ${table}
      AND NULLIF(BTRIM(pq.feishu_record_id), '') IS NOT NULL
      AND NULLIF(BTRIM(l.legacy_labor_id), '') IS NULL
      AND pq.effective_quoter_union_id = ${actor}
      AND ${testRecordAccessibleSql('pq', actor)}
      AND pq.labor_status = '审核通过' AND l.status = '审核通过'
      AND COALESCE(BTRIM(pq.contract_status), '') NOT IN ('已撤回', '已作废')
      AND NOT EXISTS (
        SELECT 1 FROM production_orders po WHERE ${bitableLaborProductionMatchSql}
          AND (po.deleted_at IS NOT NULL OR po.workflow_status IN ('待确认作废', '已作废') OR po.void_status = '作废'
            OR po.close_status = '待审核'
            OR (CASE po.payload->>'skipLaborConfirmation'
                  WHEN 'true' THEN true WHEN 'false' THEN false
                  ELSE COALESCE(po.payload->>'laborFlow' IN ('直接合同下单', '否'), false) END))
      )
    HAVING COUNT(*) = 1 AND BOOL_AND(COALESCE(BTRIM(sc.status), '') NOT IN ('已撤回', '已作废')))`
}
