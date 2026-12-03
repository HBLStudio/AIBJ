import { CONTRACT_PENDING_CHANGE_LABEL } from '../../shared/contract-export-access'

export { contractStatusOptions } from '../../shared/contract-export-access'

export function displayContractStatus(value: string | null | undefined) {
  const status = value?.trim() || '未下发'
  return ({
    未下发: '未下发供应商',
    已下发: '已下发供应商',
    已变更: '已变更未下发',
    合同已变更: '已变更未下发',
    已撤回: CONTRACT_PENDING_CHANGE_LABEL,
    撤回工费审核: CONTRACT_PENDING_CHANGE_LABEL,
  } as Record<string, string>)[status] ?? status
}
