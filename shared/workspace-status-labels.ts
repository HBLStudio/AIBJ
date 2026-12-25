export function displayQuoteStatus(value: string | null | undefined): string {
  const status = value?.trim() ?? ''
  if (!status) return ''
  return ({
    业务确认: '业务审核中',
    business_confirmation: '业务审核中',
    报价审核: '报价核算中',
    quote_review: '报价核算中',
    退回业务: '退回提交',
    returned: '退回提交',
    审核通过: '报价已通过',
    approved: '报价已通过',
  } as Record<string, string>)[status] ?? status
}

export function normalizeQuoteStatusValue(value: string): string {
  const status = value.trim()
  return ({
    业务审核中: '业务确认',
    报价核算中: '报价审核',
    退回提交: '退回业务',
    报价已通过: '审核通过',
  } as Record<string, string>)[status] ?? status
}

export function displayLaborStatus(value: string | null | undefined): string {
  const status = value?.trim() ?? ''
  if (!status) return ''
  return ({
    报价处理: '工费核算中',
    老板审核: '工费终审中',
    审核通过: '工费已通过',
    退回报价: '已退回核算',
    退回跟单: '已退回跟单',
    已作废: '已作废',
  } as Record<string, string>)[status] ?? status
}

export function normalizeLaborStatusValue(value: string): string {
  const status = value.trim()
  return ({
    工费核算中: '报价处理',
    工费终审中: '老板审核',
    工费已通过: '审核通过',
    已退回核算: '退回报价',
    已退回跟单: '退回跟单',
    已作废: '已作废',
  } as Record<string, string>)[status] ?? status
}

export function displayRelatedOrderStatus(value: string | null | undefined): string {
  const status = value?.trim() ?? ''
  if (!status) return '—'
  return ({
    未下发: '待下发',
    未下发供应商: '待下发',
    已下发: '已下发',
    已下发供应商: '已下发',
    已变更: '变更待下发',
    合同已变更: '变更待下发',
    已变更未下发: '变更待下发',
    已变更已下发: '变更已重发',
    已撤回: '待提交变更',
    撤回工费审核: '待提交变更',
    待提交变更: '待提交变更',
    工费报价处理中: '工费核算中',
    工费待审核: '工费终审中',
    工费审核通过: '工费已通过',
    工费退回报价: '已退回核算',
    工费退回跟单: '已退回跟单',
    未下生产单: '未转生产单',
    已下生产单: '已转生产单',
    已作废: '已作废',
  } as Record<string, string>)[status] ?? status
}
