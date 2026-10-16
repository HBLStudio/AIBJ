import { parseRecognitionResult } from './recognition.js'
import {
  LEGACY_QUOTE_DETAILS_COMMENT_TITLE,
  LEGACY_QUOTE_DETAILS_FIELD,
  LEGACY_QUOTE_SYSTEM_ID_FIELD,
} from './legacy-quote.js'
import { extractLegacyMaterialStyle } from './legacy-quote-product.js'
import { isAllowedQuoteMaterial, isAllowedQuoteStyle } from './quote-product-options.js'

export {
  LEGACY_QUOTE_DETAILS_COMMENT_SOURCE_KEY,
  LEGACY_QUOTE_DETAILS_COMMENT_TITLE,
} from './legacy-quote.js'
export { extractLegacyMaterialStyle, normalizeLegacyImportMaterial, styleFromRecognitionParams } from './legacy-quote-product.js'

export const LEGACY_QUOTE_SOURCE_BASE_TOKEN = 'EIH3bJrSDaPR5fsCSc2cweB8nDd'
export const LEGACY_QUOTE_SOURCE_TABLE_ID = 'tblAQ3ZaYMmVY2VN'
export const LEGACY_QUOTE_IMPORT_CUSTOMER = '未填写'
const FEISHU_TEXT_MAX = 100_000
const MISSING_DESCRIPTION = '（旧系统导入）'

const GROUP_ALIASES: Record<string, string> = {
  链条电镀费明细: '链条电镀费',
  倒模电镀费明细: '倒模电镀费',
  焊接费明细: '焊接费',
  利润明细: '利润',
  其他费明细: '其他费',
  石位链工费明细: '石位链工费',
  镶工费明细: '镶工费',
  版费明细: '版费',
  执抛费明细: '执抛费',
  胚底费明细: '胚底费',
  珍珠费明细: '珍珠费',
}

const IMPORT_GROUPS = new Set([
  '链条明细', '配件明细', '石头明细', '链条电镀费', '倒模电镀费', '焊接费',
  '利润', '其他费', '石位链工费', '镶工费', '版费', '执抛费', '胚底费', '珍珠费',
  '倒模费', '基础工费', '补口费',
])

export type LegacyLocalUser = {
  id: string
  name: string
  unionId: string
  isActive: boolean
  defaultQuoterUnionId: string | null
  defaultQuoterName: string | null
}

export type LegacyPersonMatch =
  | { status: 'ok'; user: LegacyLocalUser; quoter: { unionId: string; name: string } }
  | { status: 'missing_salesperson'; name: string }
  | { status: 'ambiguous_salesperson'; name: string }
  | { status: 'inactive_salesperson'; name: string }
  | { status: 'missing_default_quoter'; name: string; unionId: string }

export type LegacyQuoteAttachment = { fileToken: string; name: string; size: number }

export type LegacyQuoteDetailRow = {
  id: string
  groupKey: string
  sourceType: 'custom'
  auxiliaryInfo: string
  unitPrice: string
  quantity: string
  subtotal: string
  note: string
  fieldValues?: Record<string, string>
}

export type LegacyMappedQuote = {
  legacyRecordId: string
  legacyBusinessId: string
  salespersonName: string
  material: string
  style: string
  description: string
  createdAt: string | null
  deleted: boolean
  images: LegacyQuoteAttachment[]
  recognitionResult: string
  legacyDetails: string
  detailRows: LegacyQuoteDetailRow[]
}

export function parseLegacyCreatedDate(value: string): string {
  const trimmed = value.trim()
  const compact = trimmed.match(/^(\d{4})(\d{2})(\d{2})$/)
  if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`
  const dashed = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/)
  if (!dashed) throw new Error('legacy_created_date_invalid')
  return `${dashed[1]}-${dashed[2].padStart(2, '0')}-${dashed[3].padStart(2, '0')}`
}

export function legacyCreatedDateFilter(createdDate: string) {
  return {
    logic: 'and',
    conditions: [['创建日期', '==', `ExactDate(${parseLegacyCreatedDate(createdDate)})`]],
  }
}

export function firstSelectValue(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (Array.isArray(value)) {
    for (const item of value) {
      const text = firstSelectValue(item)
      if (text) return text
    }
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return firstSelectValue(record.text ?? record.name)
  }
  return ''
}

export function firstPerson(value: unknown): { id: string; name: string } {
  const item = Array.isArray(value) ? value[0] : value
  if (!item || typeof item !== 'object' || Array.isArray(item)) return { id: '', name: '' }
  const record = item as Record<string, unknown>
  return {
    id: typeof record.id === 'string' ? record.id.trim() : '',
    name: typeof record.name === 'string' ? record.name.trim() : '',
  }
}

export function matchLegacySalesperson(name: string, users: LegacyLocalUser[]): LegacyPersonMatch {
  const trimmed = name.trim()
  if (!trimmed) return { status: 'missing_salesperson', name: '' }
  const named = users.filter((user) => user.name === trimmed)
  if (named.length === 0) return { status: 'missing_salesperson', name: trimmed }
  const active = named.filter((user) => user.isActive)
  if (active.length > 1) return { status: 'ambiguous_salesperson', name: trimmed }
  if (active.length === 0) return { status: 'inactive_salesperson', name: trimmed }
  const user = active[0]!
  const quoterUnionId = user.defaultQuoterUnionId?.trim() || ''
  const quoterName = user.defaultQuoterName?.trim() || ''
  if (!quoterUnionId || !quoterName) {
    return { status: 'missing_default_quoter', name: trimmed, unionId: user.unionId }
  }
  return { status: 'ok', user, quoter: { unionId: quoterUnionId, name: quoterName } }
}

function asText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (Array.isArray(value)) return value.map(asText).filter(Boolean).join('、')
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return asText(record.text ?? record.name ?? record.value)
  }
  return ''
}

function digits(value: unknown): string {
  const match = asText(value).match(/\d+(?:\.\d+)?/)
  return match?.[0] ?? ''
}

function attachments(value: unknown): LegacyQuoteAttachment[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const record = item as Record<string, unknown>
    const fileToken = typeof record.file_token === 'string' ? record.file_token.trim() : ''
    if (!fileToken) return []
    return [{
      fileToken,
      name: typeof record.name === 'string' && record.name.trim() ? record.name.trim() : `${fileToken}.jpg`,
      size: typeof record.size === 'number' && Number.isFinite(record.size) ? record.size : 0,
    }]
  })
}

function isDeleted(value: unknown) {
  return firstSelectValue(value) === '是'
}

function isInternalLegacyDetailKey(key: string) {
  return key === '产品参数' || key.startsWith('__')
}

function objectAuxiliary(value: Record<string, unknown>) {
  return Object.entries(value)
    .flatMap(([key, item]) => {
      if (isInternalLegacyDetailKey(key)) return []
      const text = asText(item)
      return text ? [`${key}：${text}`] : []
    })
    .join('；')
}

function sanitizeLegacyDetailsValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => sanitizeLegacyDetailsValue(item))
  if (!value || typeof value !== 'object') return value
  const rest: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (isInternalLegacyDetailKey(key)) continue
    rest[key] = sanitizeLegacyDetailsValue(item)
  }
  return rest
}

function itemsOf(value: unknown): unknown[] {
  if (value == null || value === '') return []
  return Array.isArray(value) ? value : [value]
}

export function legacyDetailRowsFromRecognition(recognition: Record<string, unknown>, legacyRecordId: string): LegacyQuoteDetailRow[] {
  const rows: LegacyQuoteDetailRow[] = []
  for (const [rawKey, rawValue] of Object.entries(recognition)) {
    const groupKey = GROUP_ALIASES[rawKey] ?? rawKey
    if (!IMPORT_GROUPS.has(groupKey)) continue
    itemsOf(rawValue).forEach((item, index) => {
      const record = item && typeof item === 'object' && !Array.isArray(item) ? item as Record<string, unknown> : null
      const auxiliaryInfo = record ? objectAuxiliary(record) : asText(item)
      if (!auxiliaryInfo) return
      const quantity = digits(record?.配件数量 ?? record?.石头数量 ?? record?.焊接数量 ?? record?.数量 ?? record?.件数)
      const unitPrice = digits(record?.单价 ?? record?.费用)
      const length = digits(record?.链长 ?? record?.长度)
      const fieldValues: Record<string, string> = {}
      if (length) fieldValues.length = length
      if (quantity && groupKey !== '链条明细') fieldValues.quantity = quantity
      rows.push({
        id: `legacy:${legacyRecordId}:${groupKey}:${index}`,
        groupKey,
        sourceType: 'custom',
        auxiliaryInfo,
        unitPrice,
        quantity: groupKey === '链条明细' ? '' : (quantity || (unitPrice ? '1' : '')),
        subtotal: '',
        note: '',
        ...(Object.keys(fieldValues).length ? { fieldValues } : {}),
      })
    })
  }
  return rows
}

export function sanitizeLegacyQuoteDetails(raw: unknown): string {
  const original = typeof raw === 'string' ? raw.trim() : raw == null ? '' : JSON.stringify(raw)
  if (!original) return ''
  let parsed: unknown
  try {
    parsed = typeof raw === 'string' ? JSON.parse(original) : raw
  } catch {
    return original.slice(0, FEISHU_TEXT_MAX)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return original.slice(0, FEISHU_TEXT_MAX)
  const rest = sanitizeLegacyDetailsValue(parsed)
  if (!rest || typeof rest !== 'object' || Array.isArray(rest) || Object.keys(rest).length === 0) return ''
  return JSON.stringify(rest, null, 4).slice(0, FEISHU_TEXT_MAX)
}

function formatLegacyDetailValue(value: unknown): string {
  if (value == null || value === '') return ''
  if (Array.isArray(value)) {
    return value.map((item) => formatLegacyDetailValue(item)).filter(Boolean).join('\n')
  }
  if (typeof value === 'object') return objectAuxiliary(value as Record<string, unknown>)
  return asText(value)
}

export function formatLegacyQuoteDetailsComment(legacyDetails: string): string {
  const trimmed = legacyDetails.trim()
  if (!trimmed) return ''
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return `${LEGACY_QUOTE_DETAILS_COMMENT_TITLE}\n${trimmed}`.slice(0, FEISHU_TEXT_MAX)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return `${LEGACY_QUOTE_DETAILS_COMMENT_TITLE}\n${trimmed}`.slice(0, FEISHU_TEXT_MAX)
  }
  const lines: string[] = [LEGACY_QUOTE_DETAILS_COMMENT_TITLE]
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (isInternalLegacyDetailKey(key)) continue
    const formatted = formatLegacyDetailValue(value)
    if (!formatted) continue
    if (formatted.includes('\n')) lines.push('', `${key}：`, formatted)
    else lines.push(`${key}：${formatted}`)
  }
  return lines.length > 1 ? lines.join('\n').slice(0, FEISHU_TEXT_MAX) : ''
}

export function normalizeLegacyRecognition(raw: unknown): { recognitionResult: string; parsed: Record<string, unknown> } {
  const original = typeof raw === 'string' ? raw.trim() : raw == null ? '' : JSON.stringify(raw)
  const parsed = parseRecognitionResult(original) ?? (original ? { 原文: original.slice(0, FEISHU_TEXT_MAX) } : {})
  const 规格 = asText(parsed.规格) || asText(parsed.主规格)
  const 品质要求 = asText(parsed.品质要求) || asText(parsed.品质)
  const 倒模重量 = asText(parsed.倒模重量) || asText(parsed.预估银重) || asText(parsed.重量范围)
  const 报价数量 = digits(parsed.报价数量) || digits(parsed.件数)
  const normalized = {
    ...parsed,
    ...(规格 ? { 规格 } : {}),
    ...(品质要求 ? { 品质要求 } : {}),
    ...(倒模重量 ? { 倒模重量 } : {}),
    ...(报价数量 ? { 报价数量 } : {}),
  }
  const recognitionResult = JSON.stringify(normalized)
  return { recognitionResult, parsed: normalized }
}

export function mapLegacyQuoteRecord(
  recordId: string,
  fields: Record<string, unknown>,
  reviewData?: unknown,
): LegacyMappedQuote {
  const recognition = normalizeLegacyRecognition(fields.AI识别结果)
  const description = asText(fields.补充描述) || MISSING_DESCRIPTION
  const legacyBusinessId = asText(fields.ID)
  const product = extractLegacyMaterialStyle({
    recognition: recognition.parsed,
    description,
    columnMaterial: firstSelectValue(fields.材质),
    columnStyle: firstSelectValue(fields.款式),
  })
  return {
    legacyRecordId: recordId,
    legacyBusinessId,
    salespersonName: firstPerson(fields.业务员).name,
    material: product.material,
    style: product.style,
    description,
    createdAt: asText(fields.创建时间) || null,
    deleted: isDeleted(fields.删除标记),
    images: attachments(fields.产品图),
    recognitionResult: recognition.recognitionResult,
    legacyDetails: sanitizeLegacyQuoteDetails(reviewData),
    detailRows: legacyDetailRowsFromRecognition(recognition.parsed, recordId),
  }
}

export function recordsFromLegacyBaseList(list: {
  fields: string[]
  data: unknown[][]
  record_id_list: string[]
}): Array<{ recordId: string; fields: Record<string, unknown> }> {
  return list.record_id_list.map((recordId, index) => ({
    recordId,
    fields: Object.fromEntries(list.fields.map((name, fieldIndex) => [name, list.data[index]?.[fieldIndex] ?? null])),
  }))
}

export type LegacyImportBlocked = {
  mapped: LegacyMappedQuote
  match: Exclude<LegacyPersonMatch, { status: 'ok' }>
}

export type LegacyImportInvalidProduct = {
  mapped: LegacyMappedQuote
  reason: 'invalid_material_style'
}

export type LegacyImportMissingReview = {
  mapped: LegacyMappedQuote
  reason: 'missing_review_data'
}

export type LegacyImportReady = {
  mapped: LegacyMappedQuote
  match: Extract<LegacyPersonMatch, { status: 'ok' }>
}

export function planLegacyQuoteImport(
  records: Array<{ recordId: string; fields: Record<string, unknown> }>,
  users: LegacyLocalUser[],
  reviewDataByRecordId: Readonly<Record<string, unknown>> = {},
) {
  const skippedDeleted: LegacyMappedQuote[] = []
  const skippedNoImages: LegacyMappedQuote[] = []
  const blocked: LegacyImportBlocked[] = []
  const blockedInvalidProduct: LegacyImportInvalidProduct[] = []
  const blockedMissingReview: LegacyImportMissingReview[] = []
  const importable: LegacyImportReady[] = []
  for (const record of records) {
    const reviewData = Object.prototype.hasOwnProperty.call(reviewDataByRecordId, record.recordId)
      ? reviewDataByRecordId[record.recordId]
      : undefined
    const mapped = mapLegacyQuoteRecord(record.recordId, record.fields, reviewData)
    if (mapped.deleted) {
      skippedDeleted.push(mapped)
      continue
    }
    if (mapped.images.length === 0) {
      skippedNoImages.push(mapped)
      continue
    }
    const match = matchLegacySalesperson(mapped.salespersonName, users)
    if (match.status !== 'ok') {
      blocked.push({ mapped, match })
      continue
    }
    if (!isAllowedQuoteMaterial(mapped.material) || !isAllowedQuoteStyle(mapped.style)) {
      blockedInvalidProduct.push({ mapped, reason: 'invalid_material_style' })
      continue
    }
    if (!mapped.legacyDetails) {
      blockedMissingReview.push({ mapped, reason: 'missing_review_data' })
      continue
    }
    importable.push({ mapped, match })
  }
  return { skippedDeleted, skippedNoImages, blocked, blockedInvalidProduct, blockedMissingReview, importable }
}

export function legacyQuotePayloadFields(input: {
  quoteId: string
  mapped: LegacyMappedQuote
  salesperson: { unionId: string; name: string }
  quoter: { unionId: string; name: string }
}) {
  return {
    产品描述: input.mapped.description,
    材质: input.mapped.material,
    款式: input.mapped.style,
    客户名称: LEGACY_QUOTE_IMPORT_CUSTOMER,
    报价ID: input.quoteId,
    本地版本: 1,
    业务状态: '报价审核',
    识别状态: '识别中',
    触发识别: true,
    [LEGACY_QUOTE_SYSTEM_ID_FIELD]: input.mapped.legacyRecordId,
    [LEGACY_QUOTE_DETAILS_FIELD]: input.mapped.legacyDetails,
    业务员: [{ id: input.salesperson.unionId, name: input.salesperson.name, id_type: 'union_id' }],
    报价员: [{ id: input.quoter.unionId, name: input.quoter.name, id_type: 'union_id' }],
  }
}
