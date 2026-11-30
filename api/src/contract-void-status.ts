export { contractStatusOptions as contractListStatusOptions } from '../../shared/contract-export-access.js'

// Contract-only projection: keep the saved issue state and historical files intact.
// Returns are a separate production outcome and must not become void contracts.
export const contractVoidedSql = `(
  (production_order.production_order_workflow_status = '已作废'
    OR production_order.production_order_void_status = '作废')
  AND COALESCE(production_order.production_order_remake_result, '') <> '确认退货'
)`

export const contractListStatusSql = `CASE WHEN ${contractVoidedSql} THEN '已作废'
  ELSE COALESCE(NULLIF(BTRIM(pq.contract_status), ''), '未下发') END`

export const contractVoidedAtSql = `CASE WHEN ${contractVoidedSql}
  THEN production_order.production_order_void_confirmed_at ELSE NULL END`

export const contractReissuedSql = `EXISTS (
  SELECT 1 FROM contract_export_items change_export
   WHERE change_export.contract_id = c.id
     AND change_export.previous_status = '已变更'
     AND change_export.next_status = '已下发'
)`

export const contractWorkspaceStatusSql = `CASE
  WHEN (${contractListStatusSql}) = '已下发' AND ${contractReissuedSql} THEN '已变更已下发'
  ELSE (${contractListStatusSql}) END`

export const contractListDisplayStatusSql = `CASE (${contractWorkspaceStatusSql})
  WHEN '已下发' THEN '已下发供应商'
  WHEN '已变更' THEN '已变更未下发'
  WHEN '已变更已下发' THEN '已变更已下发'
  WHEN '已撤回' THEN '撤回工费审核'
  WHEN '已作废' THEN '已作废'
  ELSE '未下发供应商' END`
