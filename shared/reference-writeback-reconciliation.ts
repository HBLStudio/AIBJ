import { toFeishuWriteFieldsWithBusinessId } from './reference-feishu-write.js'
import { parseDecimal } from './decimal.js'
import { isReferenceAuditField, isReferenceFormulaField, isReferenceInternalField, scalarReferenceValue } from './reference-data-fields.js'
import { isReferenceImageField, isReferenceNumericField } from './reference-field-types.js'

export type VerifiedReferenceWriteInput = {
  category: string
  businessId: string
  feishuRecordId: string | null
  fields: Record<string, unknown>
  remote: {
    recordId: string
    fields: Record<string, unknown>
    fieldTypes: Record<string, string>
  }
}

export function alignedReferenceWriteJobOutboxIds(rows: Array<{ jobId: string; outboxId: string }>) {
  return {
    jobIds: rows.map((row) => row.jobId),
    outboxIds: rows.map((row) => row.outboxId),
  }
}

export function verifiedReferenceWriteTableId(payloadTableId: unknown, configuredTableId: string | null): string | null {
  if (typeof payloadTableId === 'string' && payloadTableId.trim()) return payloadTableId.trim()
  return configuredTableId?.trim() || null
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalize(record[key])]))
  }
  return value
}

function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(canonicalize(left)) === JSON.stringify(canonicalize(right))
}

function isNonComparableField(name: string) {
  return isReferenceFormulaField(name) || isReferenceImageField(name) || isReferenceInternalField(name)
    || isReferenceAuditField(name) || name === '自动编号' || name === '本地版本' || name === 'record_id'
}

function comparableValue(name: string, value: unknown, fieldType: string) {
  if (/select/i.test(fieldType)) {
    const values = Array.isArray(value) ? value : value == null || value === '' ? [] : [value]
    return values.map((item) => scalarReferenceValue(item)).filter(Boolean).sort()
  }
  if (isReferenceNumericField(name)) {
    if (value == null || value === '') return null
    return typeof value === 'number' ? (Number.isFinite(value) ? value : null) : parseDecimal(scalarReferenceValue(value))
  }
  if (value == null || typeof value === 'boolean' || typeof value === 'number') return value
  if (typeof value === 'string') return value.trim()
  return canonicalize(value)
}

export function verifiedReferenceWriteMatchesRemote(input: VerifiedReferenceWriteInput): boolean {
  const businessId = input.businessId.trim()
  if (!businessId || !input.feishuRecordId || input.feishuRecordId !== input.remote.recordId) return false

  let expected: Record<string, unknown>
  try {
    expected = toFeishuWriteFieldsWithBusinessId(input.category, input.fields, businessId)
  } catch {
    return false
  }
  if (Object.keys(expected).length === 0) return false

  return Object.entries(input.fields)
    .filter(([name]) => !isNonComparableField(name))
    .every(([name, value]) => {
      const fieldType = input.remote.fieldTypes[name]
      if (typeof fieldType !== 'string' || !fieldType.trim()) return false
      const expectedValue = Object.prototype.hasOwnProperty.call(expected, name) ? expected[name] : value
      return Object.prototype.hasOwnProperty.call(input.remote.fields, name)
        && sameValue(comparableValue(name, expectedValue, fieldType), comparableValue(name, input.remote.fields[name], fieldType))
    })
}
