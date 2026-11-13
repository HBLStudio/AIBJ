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

export const contractListStatusOptions = ['未下发供应商', '已下发供应商', '合同已变更', '撤回工费审核', '已作废']
export const contractListDisplayStatusSql = `CASE (${contractListStatusSql})
  WHEN '已下发' THEN '已下发供应商'
  WHEN '已变更' THEN '合同已变更'
  WHEN '已撤回' THEN '撤回工费审核'
  WHEN '已作废' THEN '已作废'
  ELSE '未下发供应商' END`
