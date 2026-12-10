import crypto from 'node:crypto'
import { parseDecimal } from '../../shared/decimal.js'

export const LABOR_FEISHU_PUT_FIELDS = [
  '工费类型',
  '工费',
  '给供应商的版费',
  '修改供应商',
] as const

export const LABOR_FEISHU_STATUS_FIELDS = [
  '确认工费状态',
  '合同状态',
  '合同导出时间',
] as const

export const LABOR_OWNER_CONFIRMED_AT_FIELD = '老板已确认的时间'
export const CONTRACT_WORKSPACE_ENTERED_AT_FIELD = '合同模块进入时间'

export const LABOR_FEISHU_PROJECTED_FIELDS = [
  LABOR_OWNER_CONFIRMED_AT_FIELD,
  '银价',
  '链接',
  '半成品重量',
] as const

export const LABOR_FEISHU_LINK_FIELDS = ['关联报价ID'] as const

export const LABOR_FEISHU_UPDATE_FIELDS = [
  ...LABOR_FEISHU_PUT_FIELDS,
  ...LABOR_FEISHU_STATUS_FIELDS,
  ...LABOR_FEISHU_PROJECTED_FIELDS,
  ...LABOR_FEISHU_LINK_FIELDS,
] as const

export const LABOR_FEISHU_OWNED_FIELDS = [
  ...LABOR_FEISHU_PUT_FIELDS,
  '确认工费状态',
  '合同状态',
  '合同导出时间',
  ...LABOR_FEISHU_PROJECTED_FIELDS,
  ...LABOR_FEISHU_LINK_FIELDS,
] as const

const feishuUpdateKeys = new Set<string>(LABOR_FEISHU_UPDATE_FIELDS)

export const LABOR_FEISHU_NUMBER_FIELDS = [
  '工费',
  '给供应商的版费',
  '银价',
  '半成品重量',
  '合同导出时间',
  LABOR_OWNER_CONFIRMED_AT_FIELD,
] as const

const feishuNumberKeys = new Set<string>(LABOR_FEISHU_NUMBER_FIELDS)

function coerceFeishuNumberField(key: string, value: unknown): number | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'string' && !value.trim()) return null
  const parsed = parseDecimal(value)
  if (parsed == null) throw new Error(`new_quote_number_field_invalid:${key}`)
  return parsed
}

export function pickFeishuNewQuoteUpdateFields(fields: Record<string, unknown>) {
  const next: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(fields)) {
    if (!feishuUpdateKeys.has(key)) continue
    next[key] = feishuNumberKeys.has(key) ? coerceFeishuNumberField(key, value) : value
  }
  return next
}

export const LABOR_LOCAL_SYSTEM_FIELDS = [LABOR_OWNER_CONFIRMED_AT_FIELD, CONTRACT_WORKSPACE_ENTERED_AT_FIELD, '设计开发上传'] as const

export const LABOR_LOCAL_IMAGE_FIELDS = ['包装图'] as const

export const LABOR_LOCAL_PAYLOAD_FIELDS = [
  '材质',
  '款式',
  '规格',
  '品质要求',
  '客户名称',
  '下单数量',
  '报价数量',
  '倒模重量',
  '克重',
  '金价',
  '银价',
  '链接',
  '半成品重量',
] as const

export const LABOR_CONFIRMATION_AMOUNT_FIELDS = ['最终价格', '最终版费', '样品费'] as const
export const LABOR_REQUIREMENTS_FIELDS = ['生产要求'] as const
export const LABOR_SKU_FIELDS = ['SKU'] as const

export const LABOR_CLIENT_SAVE_FIELDS = [
  '工费',
  '给供应商的版费',
  '修改供应商',
  ...LABOR_LOCAL_PAYLOAD_FIELDS,
  ...LABOR_REQUIREMENTS_FIELDS,
  ...LABOR_SKU_FIELDS,
  ...LABOR_CONFIRMATION_AMOUNT_FIELDS,
] as const

export const LABOR_EDITABLE_FIELDS = [...LABOR_CLIENT_SAVE_FIELDS]

function sortedFieldRecord(fields: Record<string, unknown>) {
  const normalized: Record<string, unknown> = {}
  for (const key of Object.keys(fields).sort()) normalized[key] = fields[key]
  return normalized
}

export function laborFieldsFingerprint(fields: Record<string, unknown>) {
  return crypto.createHash('sha256').update(JSON.stringify(sortedFieldRecord(fields))).digest('hex')
}

export function newQuoteUpdateIdempotencyKey(entityId: string, fields: Record<string, unknown>) {
  return `feishu.new_quote.update:${entityId}:${laborFieldsFingerprint(fields)}`
}

export function laborFeishuUpdateIdempotencyKey(laborId: string, fields: Record<string, unknown>) {
  return newQuoteUpdateIdempotencyKey(laborId, fields)
}

export function laborStatusIdempotencyKey(laborId: string, action: string, fromStatus: string, occurrenceId: string) {
  return `feishu.new_quote.status:${laborId}:${action}:${fromStatus}:${occurrenceId}`
}

export function laborStatusOccurrenceId(laborId: string, action: string, fromStatus: string, version: unknown) {
  const raw = `${laborId}:${action}:${fromStatus}:v${Number.isSafeInteger(Number(version)) ? Number(version) : 1}`
  const hex = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 32)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function isFollowerLaborResubmit(localStatus: string | null | undefined, inboundStatus: string | null | undefined) {
  return localStatus === '退回跟单' && inboundStatus === '报价处理'
}

export function inboundFieldEmpty(value: unknown) {
  if (value === null || value === undefined) return true
  if (typeof value === 'string' && !value.trim()) return true
  if (Array.isArray(value) && value.length === 0) return true
  return false
}

function payloadObject(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function payloadFieldsRecord(value: unknown) {
  const record = payloadObject(value)
  const fields = record.fields
  return fields && typeof fields === 'object' && !Array.isArray(fields) ? fields as Record<string, unknown> : {}
}

export function mergeInboundNewQuotePayload(
  localPayload: unknown,
  inboundPayload: { source?: unknown; fields?: Record<string, unknown> },
  options: { localPending: boolean; increaseLabor: boolean; localLaborStatus?: string | null },
) {
  const localRecord = payloadObject(localPayload)
  const localFields = payloadFieldsRecord(localPayload)
  const inboundFields = inboundPayload.fields && typeof inboundPayload.fields === 'object' && !Array.isArray(inboundPayload.fields)
    ? inboundPayload.fields
    : {}
  const merged = { ...inboundFields }
  delete merged[CONTRACT_WORKSPACE_ENTERED_AT_FIELD]
  if (options.localLaborStatus === '审核通过') {
    merged.生产要求 = localFields.生产要求 ?? null
  }
  for (const key of [...LABOR_LOCAL_PAYLOAD_FIELDS, ...LABOR_LOCAL_SYSTEM_FIELDS, ...LABOR_LOCAL_IMAGE_FIELDS, ...LABOR_CONFIRMATION_AMOUNT_FIELDS]) {
    if (Object.prototype.hasOwnProperty.call(localFields, key)) merged[key] = localFields[key]
  }
  if (options.localPending || options.increaseLabor) {
    for (const key of LABOR_FEISHU_OWNED_FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(localFields, key)) continue
      if (options.localPending || inboundFieldEmpty(inboundFields[key])) merged[key] = localFields[key]
    }
  }
  if (!inboundFieldEmpty(localFields.关联报价ID) && inboundFieldEmpty(inboundFields.关联报价ID)) {
    merged.关联报价ID = localFields.关联报价ID
  }
  return {
    ...localRecord,
    ...inboundPayload,
    source: inboundPayload.source ?? localRecord.source,
    fields: merged,
  }
}

export function pickInboundColumn<T>(input: {
  localPending: boolean
  increaseLabor: boolean
  localValue: T | undefined
  inboundValue: T
  inboundEmpty?: boolean
}): T {
  if (input.localPending && input.localValue !== undefined) return input.localValue
  if (input.increaseLabor && input.inboundEmpty && input.localValue !== undefined) return input.localValue
  return input.inboundValue
}
