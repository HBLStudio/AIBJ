import { asIso, normalizeQuoteImageMetadata, text } from './quote-store-formatters.js'
import { personAvatarUrl, personName, personUnionId } from './quote-store-records.js'

const MAX_JSON_PARSE = 20_000
const MAX_IMAGE_TOKEN_LENGTH = 500
export const LABOR_IMAGE_FIELDS = ['产品图', '包装图', 'LOGO图', 'CAD图'] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

export function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if ((!trimmed.startsWith('[') && !trimmed.startsWith('{')) || trimmed.length >= MAX_JSON_PARSE) return value
  try {
    return JSON.parse(trimmed) as unknown
  } catch {
    return value
  }
}

export function payloadFieldText(value: unknown): string | null {
  const next = text(parseMaybeJson(value)).trim()
  return next || null
}

const PRODUCTION_ORDER_TYPE_BY_ID: Record<string, string> = {
  opt6hDLCw1: '样品',
  opt8j6VRYm: '大货',
}
const FEISHU_OPTION_ID = /^opt[A-Za-z0-9]+$/
const MAX_ORDER_TYPE_DEPTH = 8

function productionOrderTypeNames(value: unknown, depth = 0): string[] {
  if (depth > MAX_ORDER_TYPE_DEPTH || value == null) return []
  if (Array.isArray(value)) return value.flatMap((item) => productionOrderTypeNames(item, depth + 1))
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    return productionOrderTypeNames(record.text ?? record.name ?? record.id ?? record.value, depth + 1)
  }
  const raw = String(value).trim()
  if (!raw) return []
  const mapped = PRODUCTION_ORDER_TYPE_BY_ID[raw]
  if (mapped) return [mapped]
  if (FEISHU_OPTION_ID.test(raw)) return []
  return [raw]
}

export function displayProductionOrderType(value: unknown): string {
  return [...new Set(productionOrderTypeNames(parseMaybeJson(value)))].join('、')
}

export function recognitionResultText(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed || null
  }
  if (Array.isArray(value)) {
    const first = value[0]
    if (first && typeof first === 'object' && !Array.isArray(first) && 'text' in first) {
      return recognitionResultText((first as { text: unknown }).text)
    }
    return recognitionResultText(first)
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    if (typeof record.text === 'string') return recognitionResultText(record.text)
    try {
      const json = JSON.stringify(value)
      return json && json !== '{}' ? json : null
    } catch {
      return null
    }
  }
  return payloadFieldText(value)
}

export function payloadFields(value: unknown): Record<string, unknown> {
  const parsed = parseMaybeJson(value)
  if (!isRecord(parsed)) return {}
  return isRecord(parsed.fields) ? parsed.fields : parsed
}

export type FieldPerson = { unionId: string; name: string; avatarUrl: string | null }

export function personFromField(value: unknown): FieldPerson | null {
  const unionId = personUnionId(value)
  const name = personName(value)
  const avatarUrl = personAvatarUrl(value)
  if (unionId) return { unionId, name: name ?? unionId, avatarUrl }
  return name ? { unionId: '', name, avatarUrl } : null
}

const ROLE_TITLE_NAMES = new Set(['业务员', '跟单员', '报价员', '采购员'])

function personFromDisplayText(value: unknown): FieldPerson | null {
  const name = payloadFieldText(value)
  if (!name || ROLE_TITLE_NAMES.has(name)) return null
  return { unionId: '', name, avatarUrl: null }
}

export function firstAssignedPerson(...values: unknown[]): FieldPerson | null {
  const people: FieldPerson[] = []
  for (const value of values) {
    const person = personFromField(value) ?? personFromDisplayText(value)
    if (!person) continue
    if (ROLE_TITLE_NAMES.has(person.name) && !person.unionId) continue
    people.push(person)
  }
  return people.find((person) => person.unionId) ?? people[0] ?? null
}

export function laborNoteDisplayPerson(
  commentType: string | null | undefined,
  sourceKey: string | null | undefined,
  fields: Record<string, unknown>,
  relatedFields: Record<string, unknown> = {},
): FieldPerson | null {
  const type = commentType || sourceKey
  const candidates = type === 'business_note'
    ? [relatedFields.业务员, fields.业务员]
    : type === 'follower_note'
      ? [fields.跟单员, relatedFields.跟单员]
      : []
  return firstAssignedPerson(...candidates)
}

export function applyLaborNoteAuthor<T extends { commentType?: string | null; sourceKey?: string | null; authorUnionId?: string | null; authorName: string; authorAvatarUrl?: string | null }>(
  comment: T,
  fields: Record<string, unknown>,
  relatedFields: Record<string, unknown> = {},
): T & { authorUnionId: string | null; authorAvatarUrl: string | null } {
  const person = laborNoteDisplayPerson(comment.commentType, comment.sourceKey, fields, relatedFields)
  const storedUnionId = comment.authorUnionId?.trim() || null
  if (!person) return { ...comment, authorUnionId: storedUnionId, authorAvatarUrl: comment.authorAvatarUrl ?? null }
  return {
    ...comment,
    authorUnionId: person.unionId.trim() || storedUnionId,
    authorName: person.name,
    authorAvatarUrl: person.avatarUrl,
  }
}

export function fieldDisplayTime(value: unknown): string | null {
  return asIso(parseMaybeJson(value)) ?? payloadFieldText(value)
}

export type LaborImageDto = { url: string; name: string; fileToken: string }

export function laborImages(recordId: string, value: unknown, fallbackName: string, imageBase = '/api/labor-fee-confirmations'): LaborImageDto[] {
  return normalizeQuoteImageMetadata(parseMaybeJson(value)).flatMap((attachment, index) => {
    const assetId = text(attachment.asset_id).trim()
    const fileToken = text(attachment.file_token ?? attachment.attachmentToken ?? attachment.id).trim()
    const key = assetId || fileToken
    if (!key || key.length > MAX_IMAGE_TOKEN_LENGTH) return []
    return [{
      url: `${imageBase}/${encodeURIComponent(recordId)}/images/${encodeURIComponent(key)}`,
      name: text(attachment.name) || `${fallbackName} ${index + 1}`,
      fileToken: key,
    }]
  })
}

export function laborImagePayloadContainsToken(fields: Record<string, unknown>, targetToken: string) {
  if (!targetToken || targetToken.length > MAX_IMAGE_TOKEN_LENGTH) return false
  return LABOR_IMAGE_FIELDS.some((key) => laborImages('token-check', fields[key], key).some((image) => image.fileToken === targetToken))
}
