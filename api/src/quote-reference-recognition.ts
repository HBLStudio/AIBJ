import type { Pool } from 'pg'
import { REFERENCE_COMPONENTS, STONE_TABLE, referenceDisplayFieldsFor, type ReferenceComponentConfig, type ReferenceDisplayField } from '../../shared/reference-config.js'
import { formatReferenceFieldValue } from '../../shared/reference-field-types.js'
import { isDetailGroupAllowed } from '../../shared/detail-rules.js'
import { calculateCastingWeight } from '../../shared/quote-calculation.js'
import { hasCastingFee } from '../../shared/casting-rules.js'
import { parseRecognitionResult } from '../../shared/recognition.js'
import { MAX_REFERENCE_CHILDREN, MAX_REFERENCE_PAYLOAD_DEPTH } from './quote-reference-images.js'
import { referenceMaterialFilter } from './quote-reference-filters.js'
import { currentReferenceImageUrl, loadStoneShapeCatalogMap } from './stone-shape-catalog.js'
import type { QuoteDetailRow } from './quote-detail-rows.js'

export type ResolvedRecognitionDetail = {
  key: string
  label: string
  value: string
  itemIndex?: number
  itemCount?: number
  imageUrl?: string
}

const SCALAR_RECOGNITION_KEYS = new Set(['规格', '品质要求', '倒模重量'])

export type RecognitionItem = {
  id: string
  extra: string
}

export function text(value: unknown, depth = 0): string {
  if (depth > MAX_REFERENCE_PAYLOAD_DEPTH) return ''
  if (Array.isArray(value)) return value.slice(0, MAX_REFERENCE_CHILDREN).map((item) => text(item, depth + 1)).filter(Boolean).join('、')
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value && typeof value === 'object') {
    const item = value as Record<string, unknown>
    return text(item.text ?? item.name ?? item.value, depth + 1)
  }
  return ''
}

export function parseRecognition(raw: string | null | undefined): Record<string, unknown> {
  return parseRecognitionResult(raw) ?? {}
}

export function recognitionItems(value: unknown): RecognitionItem[] {
  const values = Array.isArray(value) ? value : [value]
  return values
    .map((item) => {
      const raw = text(item).trim()
      if (!raw) return null
      const match = raw.match(/^([^,，]+)(?:[，,](.*))?$/)
      const id = (match?.[1] ?? raw).trim()
      if (!id) return null
      return { id, extra: (match?.[2] ?? '').trim() }
    })
    .filter((item): item is RecognitionItem => Boolean(item))
}

export function referenceFields(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== 'object') return {}
  const value = payload as Record<string, unknown>
  if (value.fields && typeof value.fields === 'object' && !Array.isArray(value.fields)) {
    return value.fields as Record<string, unknown>
  }
  return value
}

function isIdField(key: string): boolean {
  return key === 'record_id' || key.toLowerCase().endsWith('id') || key.endsWith('ID')
}

function isHiddenField(key: string): boolean {
  return isIdField(key)
    || key === '本地版本'
    || key === '报价ID'
    || key === '自动编号'
    || key === '汇总'
    || key === '分类汇总'
    || key.includes('候选')
    || key.startsWith('AI')
}

function firstValue(fields: Record<string, unknown>, keys: readonly string[]) {
  for (const key of keys) {
    const value = text(fields[key])
    if (value) return value
  }
  return ''
}

function formatSpecification(label: string, value: string, category?: string) {
  if (!['链条规格(mm)', '配件规格(mm)', '链条规格', '配件规格', '石头规格'].includes(label) && !(category === '石头表' && label === '规格')) return value
  return /mm\s*$/i.test(value) ? value : `${value}mm`
}

export function referenceDisplayFields(fields: Record<string, unknown>, config: ReferenceComponentConfig, displayFields?: readonly ReferenceDisplayField[]): Array<{ label: string; value: string }> {
  const configuredFields = displayFields ?? config.displayFields
  return configuredFields
    ? configuredFields
      .map((field) => ({
        label: field.label,
        value: formatSpecification(field.label, formatReferenceFieldValue(field.label, firstValue(fields, field.keys)), config.category),
      }))
      .filter((field) => field.value)
    : Object.entries(fields)
      .filter(([key, value]) => !isHiddenField(key) && Boolean(text(value)))
      .map(([label, value]) => {
        const displayLabel = label === '链条规格(mm)' ? '链条规格' : label === '配件规格(mm)' ? '配件规格' : label
        return { label: displayLabel, value: formatSpecification(displayLabel, formatReferenceFieldValue(displayLabel, text(value)), config.category) }
      })
}

function recognitionDisplayLabel(label: string) {
  if (label === '链条规格(mm)') return '链条规格'
  if (label === '配件规格(mm)') return '配件规格'
  return label
}

function formatDisplayFields(fields: Record<string, unknown>, config: ReferenceComponentConfig, displayFields?: readonly ReferenceDisplayField[]): string {
  const entries = referenceDisplayFields(fields, config, displayFields)
  return entries.map((entry) => `${recognitionDisplayLabel(entry.label)}：${entry.value}`).join('；') || '本地参考记录暂无可展示字段'
}

export function formatReferenceRecord(payload: unknown, config: ReferenceComponentConfig, displayFields?: readonly ReferenceDisplayField[]): string {
  return formatDisplayFields(referenceFields(payload), config, displayFields)
}

export async function resolveRecognitionDetails(pool: Pick<Pool, 'query'>, raw: string | null | undefined, material?: string | null, style?: string | null): Promise<ResolvedRecognitionDetail[]> {
  const recognition = parseRecognition(raw)
  const details: ResolvedRecognitionDetail[] = []

  for (const [key, value] of Object.entries(recognition)) {
    if (SCALAR_RECOGNITION_KEYS.has(key)) continue
    const config = REFERENCE_COMPONENTS[key]
    if (!config) continue
    if (style && !isDetailGroupAllowed(style, material, key)) continue

    const items = recognitionItems(value)
    if (!items.length) continue
    const ids = items.map((item) => item.id)
    const materialFilter = referenceMaterialFilter(config, material, 3)

    const result = await pool.query<{ business_id: string; payload: unknown }>(
      `SELECT business_id, payload
       FROM reference_records
       WHERE category = $1
         AND business_id = ANY($2::text[])
         AND deleted_at IS NULL${materialFilter.sql}`,
      [config.category, ids, ...materialFilter.values],
    )
    const records = new Map(result.rows.map((row) => [row.business_id, row.payload]))
    const catalogs = config.category === STONE_TABLE ? await loadStoneShapeCatalogMap(pool) : new Map()
    const values = items.map((item) => {
      const payload = records.get(item.id)
      const formatted = payload ? formatReferenceRecord(payload, config, referenceDisplayFieldsFor(key, material)) : '本地参考资料未同步'
      return item.extra ? `${formatted}；识别补充：${item.extra}` : formatted
    })
    values.forEach((displayValue, index) => {
      const detail: ResolvedRecognitionDetail = {
        key,
        label: key,
        value: displayValue,
      }
      const payload = records.get(items[index]!.id)
      const imageUrl = payload ? currentReferenceImageUrl(config.category, items[index]!.id, payload, catalogs) : undefined
      if (imageUrl) detail.imageUrl = imageUrl
      if (items.length > 1) {
        detail.itemIndex = index
        detail.itemCount = items.length
      }
      details.push(detail)
    })
  }

  return details
}

function initialWeightField(value: unknown) {
  const match = text(value).match(/\d+(?:\.\d+)?/)
  return match?.[0] ?? ''
}

function initialPriceField(fields: Record<string, unknown>) {
  for (const key of ['版费(CNY)', '单价(CNY)', '单价', '石头单价', '一克工费(CNY)', '一米单价', '单位工费(CNY)', '工费(CNY)', '工费']) {
    const value = initialWeightField(fields[key])
    if (value) return value
  }
  return ''
}

function recognizedMeasure(extra: string, fallbackUnit = '') {
  const value = initialWeightField(extra)
  const unit = extra.match(/(?:cm|厘米|inch|in|英寸|m|米)/i)?.[0]?.toLowerCase()
    ?? fallbackUnit.toLowerCase()
  if (!value) return ''
  if (unit === 'cm' || unit === '厘米') return String(Number(value) / 100)
  return value
}

function recognizedUnit(extra: string, fallbackUnit = '') {
  const unit = extra.match(/(?:cm|厘米|inch|in|英寸|m|米)/i)?.[0]?.toLowerCase()
    ?? fallbackUnit.toLowerCase()
  return unit === 'inch' || unit === 'in' || unit === '英寸' ? 'inch' : unit === 'cm' || unit === '厘米' ? 'cm' : 'm'
}

function initialReferenceRow(key: string, item: RecognitionItem, index: number, fields?: Record<string, unknown>): QuoteDetailRow {
  return {
    id: `ai:${key}:${index}`,
    groupKey: key,
    sourceType: 'reference',
    referenceBusinessId: item.id,
    referenceCategory: REFERENCE_COMPONENTS[key]!.category,
    ...(fields ? { referenceSnapshot: { sourceVersion: 1, fields } } : {}),
    auxiliaryInfo: fields ? item.extra : `本地参考资料未同步${item.extra ? `；识别补充：${item.extra}` : ''}`,
    unitPrice: fields ? initialPriceField(fields) : '',
    quantity: initialWeightField(item.extra) || '1',
    subtotal: '',
    note: '',
  }
}

/**
 * Before detail rows are saved, the client renders AI matches locally. Derive
 * their material weights here so pricing does not briefly treat that list as empty.
 */
export async function resolveInitialWeightRows(
  pool: Pick<Pool, 'query'>,
  raw: string | null | undefined,
  material?: string | null,
  style?: string | null,
): Promise<QuoteDetailRow[]> {
  const recognition = parseRecognition(raw)
  const rows: QuoteDetailRow[] = []

  for (const key of ['链条明细', '配件明细'] as const) {
    if (style && !isDetailGroupAllowed(style, material, key)) continue
    const config = REFERENCE_COMPONENTS[key]
    const items = recognitionItems(recognition[key])
    if (!items.length) continue
    const materialFilter = referenceMaterialFilter(config, material, 3)
    const result = await pool.query<{ business_id: string; payload: unknown }>(
      `SELECT business_id, payload
       FROM reference_records
       WHERE category = $1
         AND business_id = ANY($2::text[])
         AND deleted_at IS NULL${materialFilter.sql}`,
      [config.category, items.map((item) => item.id), ...materialFilter.values],
    )
    const records = new Map(result.rows.map((row) => [row.business_id, referenceFields(row.payload)]))

    for (const [index, item] of items.entries()) {
      const fields = records.get(item.id)
      const base = initialReferenceRow(key, item, index, fields)
      if (!fields) { rows.push(base); continue }
      const unitWeight = initialWeightField(fields.单位重量 ?? fields['单位重量(g)'] ?? fields.每米重量)
      if (key === '链条明细') {
        const unit = recognizedUnit(item.extra, text(fields.单位))
        const factor = unit === 'inch' ? 0.0254 : 1
        rows.push({
          ...base,
          groupKey: key,
          unitPrice: initialPriceField(fields),
          fieldValues: {
            unit: unit === 'cm' ? 'm' : unit,
            ...(unitWeight ? { unitWeight: String(Number(unitWeight) * factor) } : {}),
            length: recognizedMeasure(item.extra, text(fields.单位)),
            unitFee: initialPriceField(fields),
          },
        })
      } else {
        rows.push({
          ...base,
          groupKey: key,
          unitPrice: initialPriceField(fields),
          fieldValues: {
            ...(unitWeight ? { unitWeight } : {}),
            quantity: initialWeightField(item.extra) || '1',
          },
        })
      }
    }
  }

  return rows
}

export async function resolveInitialPricingRows(
  pool: Pick<Pool, 'query'>,
  raw: string | null | undefined,
  material?: string | null,
  style?: string | null,
  currentFields?: Record<string, unknown>,
): Promise<QuoteDetailRow[]> {
  const rows = await resolveInitialWeightRows(pool, raw, material, style)
  const recognition = parseRecognition(raw)
  for (const [key, value] of Object.entries(recognition)) {
    if (key === '链条明细' || key === '配件明细' || SCALAR_RECOGNITION_KEYS.has(key)) continue
    if (style && !isDetailGroupAllowed(style, material, key)) continue
    const config = REFERENCE_COMPONENTS[key]
    if (!config) continue
    const items = recognitionItems(value)
    if (!items.length) continue
    const materialFilter = referenceMaterialFilter(config, material, 3)
    const result = await pool.query<{ business_id: string; payload: unknown }>(
      `SELECT business_id, payload
       FROM reference_records
       WHERE category = $1
         AND business_id = ANY($2::text[])
         AND deleted_at IS NULL${materialFilter.sql}`,
      [config.category, items.map((item) => item.id), ...materialFilter.values],
    )
    const records = new Map(result.rows.map((row) => [row.business_id, referenceFields(row.payload)]))
    for (const [index, item] of items.entries()) {
      const fields = records.get(item.id)
      const base = initialReferenceRow(key, item, index, fields)
      rows.push({
        ...base,
        fieldValues: { unitPrice: base.unitPrice, quantity: base.quantity },
      })
    }
  }
  const castingWeight = calculateCastingWeight(currentFields ?? { 识别结果: raw })
  if (hasCastingFee(material, style) && castingWeight > 0) {
    rows.push({ id: 'ai:倒模费', groupKey: '倒模费', sourceType: 'custom', unitPrice: '0.4', quantity: String(castingWeight), subtotal: String(castingWeight * 0.4), auxiliaryInfo: `${castingWeight}g`, note: '' })
  }
  return rows
}
