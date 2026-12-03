export type ContractFileOperation = 'export' | 'issue'

export const CONTRACT_PENDING_CHANGE_LABEL = '待提交变更'
export const contractStatusOptions = ['未下发供应商', '已下发供应商', '已变更未下发', '已变更已下发', CONTRACT_PENDING_CHANGE_LABEL, '已作废']

export function normalizeContractStatusFilterValue(value: string) {
  if (value === '已撤回' || value === '撤回工费审核') return CONTRACT_PENDING_CHANGE_LABEL
  return value === '合同已变更' ? '已变更未下发' : value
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
