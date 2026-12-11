export type ContractFileOperation = 'export' | 'issue'

export const CONTRACT_PENDING_CHANGE_LABEL = '待提交变更'
export const contractStatusOptions = ['待下发', '已下发', '变更待下发', '变更已重发', CONTRACT_PENDING_CHANGE_LABEL, '已作废']

export function normalizeContractStatusFilterValue(value: string) {
  const trimmed = value.trim()
  if (trimmed === '未下发' || trimmed === '未下发供应商' || trimmed === '待下发') return '待下发'
  if (trimmed === '已下发' || trimmed === '已下发供应商') return '已下发'
  if (trimmed === '已变更' || trimmed === '合同已变更' || trimmed === '已变更未下发' || trimmed === '变更待下发') return '变更待下发'
  if (trimmed === '已变更已下发' || trimmed === '变更已重发') return '变更已重发'
  if (trimmed === '已撤回' || trimmed === '撤回工费审核' || trimmed === CONTRACT_PENDING_CHANGE_LABEL) return CONTRACT_PENDING_CHANGE_LABEL
  return trimmed
}

export const CONTRACT_EXPORTABLE_STATUSES = new Set(['未下发', '已下发', '已变更', '已变更已下发'])
export const CONTRACT_ISSUE_STATUSES = new Set(['未下发', '已变更'])

export function contractExportDenial(laborStatus: string | null | undefined, contractStatus: string | null | undefined, operation: ContractFileOperation = 'export') {
  const status = contractStatus?.trim() || '未下发'
  if (status === '已撤回') return 'contract_approval_withdrawn'
  if (laborStatus !== '审核通过') return 'contract_not_approved'
  if (!CONTRACT_EXPORTABLE_STATUSES.has(status)) return 'contract_export_record_forbidden'
  if (operation === 'issue' && !CONTRACT_ISSUE_STATUSES.has(status)) return 'contract_issue_status_forbidden'
  return null
}

export function contractUpdateLaborDenial(contractStatus: string | null | undefined) {
  return contractStatus?.trim() === '已作废' ? 'contract_update_labor_not_allowed' : null
}

export function contractUpdateLaborBusinessDenial(input: {
  contractStatus: string | null | undefined
  laborStatus: string | null | undefined
  hasLabor: boolean
  skipsLabor: boolean
  productionStatus: string | null | undefined
  closeStatus: string | null | undefined
  productionVoidStatus: string | null | undefined
}) {
  if (contractUpdateLaborDenial(input.contractStatus)
    || ['待确认作废', '已作废'].includes(input.productionStatus?.trim() || '')
    || input.productionVoidStatus?.trim() === '作废') return 'contract_update_labor_not_allowed'
  if (!input.hasLabor || input.skipsLabor) return 'contract_update_labor_missing_labor'
  if (input.closeStatus?.trim() === '待审核') return 'contract_update_labor_close_pending'
  if (input.contractStatus?.trim() === '已撤回' || input.laborStatus !== '审核通过') return 'contract_update_labor_status_forbidden'
  return null
}
