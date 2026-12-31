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

// Older amount saves can lack a status snapshot. In that case use an actual
// earlier issue of the same contract to establish that it was already issued.
const contractAmountSaveStatusSql = `COALESCE(
  NULLIF(BTRIM(change_save.before_value->>'contractStatus'), ''),
  NULLIF(BTRIM(change_save.before_value #>> '{fields,合同状态}'), '')
)`

const contractIssuedBeforeAmountSaveSql = `CASE
  WHEN ${contractAmountSaveStatusSql} IN ('未下发', '未下发供应商') THEN false
  WHEN ${contractAmountSaveStatusSql} IN ('已下发', '已下发供应商', '已变更', '合同已变更', '已变更已下发') THEN true
  ELSE EXISTS (
    SELECT 1 FROM contract_export_items prior_issue
      JOIN contract_export_records prior_archive ON prior_archive.id = prior_issue.export_id
     WHERE prior_issue.contract_id = c.id
       AND prior_issue.previous_status IN ('未下发', '已变更')
       AND prior_issue.next_status = '已下发'
       AND prior_archive.exported_at < change_save.created_at
  ) END`

const contractChangeHistorySql = `(${contractReissuedSql}
  OR EXISTS (
    SELECT 1 FROM labor_save_records change_save
     WHERE change_save.labor_fee_confirmation_id = l.id
       AND ${contractFinalAmountChangedSql('change_save')}
       AND (${contractIssuedBeforeAmountSaveSql})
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
