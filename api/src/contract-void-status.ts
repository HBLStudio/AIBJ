import { CONTRACT_PENDING_CHANGE_LABEL } from '../../shared/contract-export-access.js'
import { contractFinalAmountChangedSql } from './contract-history.js'

export { contractStatusOptions as contractListStatusOptions } from '../../shared/contract-export-access.js'

// Shared projection: keep the saved workflow/issue states and historical files intact.
// Returns are a separate production outcome and must not become void contracts or labor records.
export const productionOrderVoidedSql = `(
  (production_order.production_order_workflow_status = '已作废'
    OR production_order.production_order_void_status = '作废')
  AND COALESCE(production_order.production_order_remake_result, '') <> '确认退货'
)`

export const contractVoidedSql = `(
  c.status = '已作废' OR ${productionOrderVoidedSql}
)`

export const laborVoidedSql = `(
  l.status = '已作废' OR pq.labor_status = '已作废' OR ${productionOrderVoidedSql}
)`

export const laborListStatusSql = `CASE WHEN ${laborVoidedSql} THEN '已作废'
  ELSE pq.labor_status END`

export const laborListContractStatusSql = `CASE WHEN ${laborVoidedSql} THEN '已作废'
  ELSE pq.contract_status END`

export const laborVoidedAtSql = `CASE WHEN ${laborVoidedSql}
  THEN production_order.production_order_void_confirmed_at ELSE NULL END`

export const contractListStatusSql = `CASE WHEN ${contractVoidedSql} THEN '已作废'
  ELSE COALESCE(NULLIF(BTRIM(pq.contract_status), ''), '未下发') END`

export const contractVoidedAtSql = `CASE WHEN ${contractVoidedSql}
  THEN production_order.production_order_void_confirmed_at ELSE NULL END`

const contractReissuedSql = `EXISTS (
  SELECT 1 FROM contract_export_items change_export
   WHERE change_export.contract_id = c.id
     AND change_export.previous_status = '已变更'
     AND change_export.next_status = '已下发'
)`

const contractChangeHistorySql = `(${contractReissuedSql}
  OR EXISTS (
    SELECT 1 FROM labor_save_records change_save
     WHERE change_save.labor_fee_confirmation_id = l.id
       AND ${contractFinalAmountChangedSql('change_save')}
  )
  OR EXISTS (
    SELECT 1 FROM audit_logs change_audit
     WHERE change_audit.entity_type = 'labor_fee_confirmation'
       AND change_audit.entity_id = l.id
       AND (change_audit.before_value->>'contractStatus' = '已变更'
         OR change_audit.after_value->>'contractStatus' = '已变更')
  )
)`

export const contractWorkspaceStatusSql = `CASE
  WHEN (${contractListStatusSql}) = '已下发' AND ${contractChangeHistorySql} THEN '已变更已下发'
  ELSE (${contractListStatusSql}) END`

export const contractListDisplayStatusSql = `CASE (${contractWorkspaceStatusSql})
  WHEN '已下发' THEN '已下发'
  WHEN '已变更' THEN '变更待下发'
  WHEN '已变更已下发' THEN '变更已重发'
  WHEN '已撤回' THEN '${CONTRACT_PENDING_CHANGE_LABEL}'
  WHEN '已作废' THEN '已作废'
  ELSE '待下发' END`
