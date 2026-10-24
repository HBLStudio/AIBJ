export const LEGACY_LABOR_SOURCE_BASE_TOKEN = 'legacy-labor-import'
export const LEGACY_LABOR_SOURCE_TABLE_ID = 'tbl1chaUIR7FwxIA'
export const LEGACY_LABOR_COMMENT_SOURCE_KEY = 'legacy_labor_quote_details'

export type LegacyLaborRecord = {
  recordId: string
  fields: Record<string, unknown>
}

export type LegacyLaborMapped = {
  recordId: string
  fields: Record<string, unknown>
  status: string
  contractStatus: string
  laborType: string
  oldQuoteId: string | null
  supplierName: string | null
  quoterName: string | null
  finalPrice: number | null
  finalPlateFee: number | null
  quoteInfo: string
  createdAt: string | null
}

function text(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (Array.isArray(value)) return value.map(text).filter(Boolean).join('')
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return text(record.text ?? record.name ?? record.users ?? record.value)
  }
  return ''
}

export function legacyLaborProductPatch(current: Record<string, unknown>, source: Record<string, unknown>) {
  const patch: Record<string, string> = {}
  for (const key of ['SKU', '材质', '款式']) {
    const value = text(source[key])
    if (!text(current[key]) && value) patch[key] = value
  }
  return patch
}

export function numberOrNull(value: unknown): number | null {
  const raw = text(value).replace(/,/g, '').replace(/[^\d.-]/g, '')
  if (!raw) return null
  const valueNumber = Number(raw)
  return Number.isFinite(valueNumber) ? valueNumber : null
}

export function mapLegacyLaborStatus(value: unknown): string {
  switch (text(value)) {
    case '已确认': return '审核通过'
    case '退回报价': return '退回报价'
    case '退回跟单': return '退回跟单'
    case '未处理': return '报价处理'
    default: return '报价处理'
  }
}

export function mapLegacyContractStatus(value: unknown): string {
  const status = text(value)
  return ['未下发', '已下发', '已变更', '已撤回'].includes(status) ? status : '未下发'
}

export function parseLegacyLaborRecord(value: unknown): LegacyLaborRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const fields = record.fields
  const recordId = text(record.record_id ?? record.recordId ?? record.id ?? (fields && typeof fields === 'object' ? (fields as Record<string, unknown>).record_id : null))
  if (!recordId || !fields || typeof fields !== 'object' || Array.isArray(fields)) return null
  return { recordId, fields: fields as Record<string, unknown> }
}

export function mapLegacyLabor(record: LegacyLaborRecord): LegacyLaborMapped {
  const source = { ...record.fields }
  let snapshot: Record<string, unknown> = {}
  const rawSnapshot = text(source['确认工费报价快照'])
  if (rawSnapshot) {
    try {
      const parsed = JSON.parse(rawSnapshot) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) snapshot = { ...(parsed as Record<string, unknown>) }
    } catch { /* keep source fields when the legacy snapshot is malformed */ }
  }
  const oldQuoteId = text(source['报价ID']) || null
  const quoteInfo = text(source['报价信息'])
  const finalPrice = numberOrNull(snapshot['最终价格']) ?? numberOrNull(source['工费'])
  const finalPlateFee = numberOrNull(snapshot['最终版费'])
  const fields: Record<string, unknown> = {
    ...source,
    ...legacyLaborProductPatch(source, { SKU: source['SKU（跟单填写）'], 材质: snapshot['金属材质'], 款式: snapshot['款式'] }),
    ...(oldQuoteId ? { 关联报价ID: oldQuoteId } : {}),
    报价信息: quoteInfo,
    工费: null,
    版费: null,
    给供应商的版费: null,
    业务报给客户的版费: null,
  }
  delete fields['确认工费报价快照']
  return {
    recordId: record.recordId,
    fields,
    status: mapLegacyLaborStatus(source['状态']),
    contractStatus: mapLegacyContractStatus(source['供应商合同状态']),
    laborType: text(source['工费类型']) || '原始工费',
    oldQuoteId,
    supplierName: text(source['修改供应商']) || text(source['供应商']) || null,
    quoterName: text(source['报价员']) || null,
    finalPrice,
    finalPlateFee,
    quoteInfo,
    createdAt: text(source['创建日期']) || null,
  }
}

export function formatLegacyLaborComment(quoteInfo: string) {
  const trimmed = quoteInfo.trim()
  return trimmed ? `【旧报价明细】\n${trimmed}` : ''
}
