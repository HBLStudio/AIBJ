import { WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH, workspaceColumnHeaderMinWidth, type WorkspaceField } from './WorkspaceListControls'
import { formatLaborAmount, laborRecordKey, laborTypeOptions, type LaborListRecord, type LaborPerson } from './laborTypes'
import { contractStatusOptions, displayContractStatus } from './contractStatus'
import { pinWorkspaceStatusColumn } from './workspaceStatusColumn'

export { contractStatusOptions, displayContractStatus } from './contractStatus'

export { formatLaborAmount, laborRecordKey, laborTypeOptions }
export type { LaborPerson }

export const MAX_CONTRACT_EXPORT_RECORDS = 100
export const CONTRACT_ISSUE_ACTION = '下发供应商'
export const CONTRACT_ISSUE_RESULT = '（导出文件）'
export const CONTRACT_ISSUE_LABEL = CONTRACT_ISSUE_ACTION + CONTRACT_ISSUE_RESULT
export const WITHDRAWN_CONTRACT_STATUS = '已撤回'
export const withdrawnContractRowClass = 'bg-[#fffaf3] hover:bg-[#fff4e3]'
export const withdrawnContractAccentClass = 'border-l-[3px] border-l-[#c9a84c]'
export const withdrawnContractCardClass = 'border-2 border-[#c9a84c] bg-[#fffdf8]'

export function isWithdrawnContract(status: string | null | undefined) {
  return status?.trim() === WITHDRAWN_CONTRACT_STATUS
}

export function withdrawnListRowTone(input: { withdrawn: boolean; selected: boolean }) {
  if (input.selected) {
    return {
      row: 'bg-brand-surface hover:bg-[#e1f2eb]',
      action: 'bg-brand-surface group-hover:bg-[#e1f2eb]',
    }
  }
  if (input.withdrawn) {
    return {
      row: withdrawnContractRowClass,
      action: 'bg-[#fffaf3] group-hover:bg-[#fff4e3]',
    }
  }
  return {
    row: 'hover:bg-surface-muted',
    action: 'bg-white group-hover:bg-surface-muted',
  }
}

export type ContractListRecord = Omit<LaborListRecord, 'laborStatus' | 'finalAmount'> & {
  laborStatus?: string | null
  finalAmount?: number | null
  finalPrice: number | null
  finalPlateFee: number | null
  sampleFee?: number | null
  ownerConfirmedAt: string | null
  exportedAt: string | null
  voidedAt?: string | null
  hasLaborRecord?: boolean
}

function contractField(id: string, label: string, type: WorkspaceField['type'], width: number, extra?: Partial<WorkspaceField>): WorkspaceField {
  return { id, label, type, width: Math.max(width, workspaceColumnHeaderMinWidth(label)), ...extra }
}

export const contractFields: WorkspaceField[] = [
  contractField('contractStatus', '流程状态', 'status', 128, { options: contractStatusOptions }),
  contractField('image', '产品图', 'image', 120),
  contractField('materialStyle', '材质·款式', 'text', 176),
  contractField('sku', 'SKU', 'text', 160),
  contractField('productionRequirements', '生产要求', 'text', 300),
  contractField('supplier', '供应商', 'text', 140),
  contractField('quoter', '报价员', 'person', 128),
  contractField('purchaser', '采购员', 'person', 128),
  contractField('laborType', '工费类型', 'text', 128, { options: laborTypeOptions }),
  contractField('quantity', '下单数量', 'number', 96),
  contractField('finalPrice', '核定工费', 'number', 128),
  contractField('finalPlateFee', '供应商版费', 'number', 148),
  contractField('sampleFee', '样品费', 'number', 128),
  contractField('ownerConfirmedAt', '工费通过时间', 'time', WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH),
  contractField('exportedAt', '合同下发时间', 'time', WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH),
  contractField('voidedAt', '作废时间', 'time', WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH),
  contractField('updatedAt', '更新时间', 'time', WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH),
  contractField('recordId', '单据编号', 'text', 168),
  contractField('syncStatus', '同步状态', 'status', 128, { options: ['synced', 'pending', 'failed'] }),
]

export const defaultContractColumnOrder = contractFields.map((field) => field.id)
export const defaultContractVisibleFields = [
  'contractStatus', 'image', 'materialStyle', 'sku', 'productionRequirements', 'supplier', 'quoter', 'purchaser',
  'laborType', 'quantity', 'finalPrice', 'finalPlateFee', 'sampleFee', 'ownerConfirmedAt', 'exportedAt', 'voidedAt',
]
export const contractColumnStorageKey = 'aibj.contract-table-columns.v2'
export const contractFieldById = new Map(contractFields.map((field) => [field.id, field]))

export function mergeContractColumnOrder(savedOrder: string[]): string[] {
  const result = pinWorkspaceStatusColumn(savedOrder.filter((id) => contractFieldById.has(id)), 'contractStatus')
  for (const id of defaultContractColumnOrder) {
    if (result.includes(id)) continue
    const defaultIndex = defaultContractColumnOrder.indexOf(id)
    let insertAt = result.length
    for (let i = defaultIndex - 1; i >= 0; i -= 1) {
      const previous = defaultContractColumnOrder[i]
      const pos = previous ? result.indexOf(previous) : -1
      if (pos >= 0) {
        insertAt = pos + 1
        break
      }
    }
    result.splice(insertAt, 0, id)
  }
  return result
}

export function contractFieldValue(field: string, record: ContractListRecord): string {
  if (field === 'image') return record.image ?? ''
  if (field === 'materialStyle') return [record.material, record.style].map((part) => part?.trim()).filter(Boolean).join('·')
  if (field === 'sku') return record.sku ?? ''
  if (field === 'productionRequirements') return record.productionRequirements ?? ''
  if (field === 'supplier') return record.supplierName ?? ''
  if (field === 'quoter') return record.quoter?.name ?? ''
  if (field === 'purchaser') return record.purchaser?.name ?? ''
  if (field === 'laborType') return displayContractLaborType(record.laborType)
  if (field === 'quantity') return record.quantity ?? ''
  if (field === 'finalPrice') return record.finalPrice == null ? '' : String(record.finalPrice)
  if (field === 'finalPlateFee') return record.finalPlateFee == null ? '' : String(record.finalPlateFee)
  if (field === 'sampleFee') return record.sampleFee == null ? '' : String(record.sampleFee)
  if (field === 'contractStatus') return displayContractStatus(record.contractStatus)
  if (field === 'ownerConfirmedAt') return record.ownerConfirmedAt ?? ''
  if (field === 'exportedAt') return record.exportedAt ?? ''
  if (field === 'voidedAt') return record.voidedAt ?? ''
  if (field === 'updatedAt') return record.updatedAt ?? ''
  if (field === 'recordId') return record.businessId || record.feishuRecordId || record.id
  return record.syncStatus ?? ''
}

export function displayContractLaborType(value: string | null | undefined) {
  return value?.trim() || '原始工费'
}
