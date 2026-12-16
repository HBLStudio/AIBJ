import type { QuoteRow } from './quoteTypes'

export function quoteConfirmationDetails(rows: QuoteRow[], recordId: string) {
  const quote = rows.find((row) => row.feishuRecordId === recordId || row.localId === recordId || row.businessId === recordId)
  return [`单据编号：${quote?.businessId?.trim() || '未填写'}`, `SKU：${quote?.sku?.trim() || '未填写'}`, ...(quote?.customer ? [`客户：${quote.customer}`] : [])]
}

export function selectedQuoteDetails(rows: QuoteRow[], selected: Set<string>) {
  const matches = rows.filter((row) => {
    const id = row.feishuRecordId ?? row.localId
    return id && selected.has(id)
  })
  const details = matches.slice(0, 5).map((row, index) => `${index + 1}. 单据编号：${row.businessId?.trim() || '未填写'} · SKU：${row.sku?.trim() || '未填写'}`)
  if (matches.length > details.length) details.push(`本页另有 ${matches.length - details.length} 条已选报价。`)
  return details
}
