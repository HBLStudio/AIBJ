export const contractStatusOptions = ['未下发供应商', '已下发供应商', '合同已变更', '撤回工费审核', '已作废']

export function displayContractStatus(value: string | null | undefined) {
  const status = value?.trim() || '未下发'
  return ({
    未下发: '未下发供应商',
    已下发: '已下发供应商',
    已变更: '合同已变更',
    已撤回: '撤回工费审核',
  } as Record<string, string>)[status] ?? status
}
