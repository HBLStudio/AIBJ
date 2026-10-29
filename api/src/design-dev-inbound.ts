import type { PoolClient } from 'pg'
import type { ExcelProductionOrderOrigin } from '../../shared/labor-actions.js'
import { normalizeLegacyImportMaterial } from '../../shared/legacy-quote-product.js'
import { isAllowedQuoteMaterial, isAllowedQuoteStyle, normalizeStyle } from '../../shared/quote-product-options.js'

export type { ExcelProductionOrderOrigin }

export const EXCEL_SUPPLIER_NOTE_SOURCE_KEY = 'excel_supplier_note'

export type DesignDevOrderSeed = {
  origin: ExcelProductionOrderOrigin
  gramWeight: string | null
  castingWeight: string | null
  unitPrice: number | null
  material: string | null
  style: string | null
  remark?: string | null
  handlerUnionId?: string | null
  packagingImages?: Array<Record<string, unknown>>
}

function payloadObject(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function textValue(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

function numericValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
  const parsed = Number(textValue(value))
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

export function parseQuoterProductionRequirements(text: string) {
  const trimmed = text.trim()
  let material = ''
  for (const match of trimmed.matchAll(/材质[：:]\s*([^\n]+)/g)) {
    const mapped = normalizeLegacyImportMaterial(match[1])
    if (isAllowedQuoteMaterial(mapped)) {
      material = mapped
      break
    }
  }
  if (!material && /(?:S)?925\s*(?:纯)?银/i.test(trimmed)) material = 'S925'
  const firstLine = trimmed.split(/\r?\n/, 1)[0]?.trim() ?? ''
  const style = normalizeStyle(firstLine)
  return {
    material,
    style: isAllowedQuoteStyle(style) ? style : '',
  }
}

export function applyDesignDevInboundSeed(fields: Record<string, unknown>, seed: DesignDevOrderSeed | null) {
  if (!seed) return fields
  if (seed.origin === 'quoter') {
    const next: Record<string, unknown> = { ...fields }
    if (seed.unitPrice != null) next.工费 = seed.unitPrice
    if (seed.castingWeight) next.倒模重量 = seed.castingWeight
    if (seed.material) next.材质 = seed.material
    if (seed.style) next.款式 = seed.style
    return next
  }
  const next: Record<string, unknown> = { ...fields, 材质: '不锈钢', 设计开发上传: true }
  if (seed.gramWeight) next.克重 = seed.gramWeight
  if (seed.packagingImages?.length) next.包装图 = seed.packagingImages
  return next
}

export async function loadDesignDevOrderSeed(
  client: Pick<PoolClient, 'query'>,
  productionRecordId: string | null,
): Promise<DesignDevOrderSeed | null> {
  if (!productionRecordId?.trim()) return null
  const result = await client.query<{ payload: unknown }>(
    `SELECT payload
       FROM production_orders
      WHERE feishu_record_id = $1
        AND payload ->> 'origin' IN ('design_dev', 'quoter')
      ORDER BY created_at DESC
      LIMIT 1`,
    [productionRecordId.trim()],
  )
  const payload = payloadObject(result.rows[0]?.payload)
  if (!result.rows[0]) return null
  const origin = payload.origin === 'quoter' ? 'quoter' : payload.origin === 'design_dev' ? 'design_dev' : null
  if (!origin) return null
  const packagingImages = Array.isArray(payload.packagingImages)
    ? payload.packagingImages.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
    : []
  return {
    origin,
    gramWeight: textValue(payload.gramWeight),
    castingWeight: textValue(payload.castingWeight),
    unitPrice: numericValue(payload.unitPrice),
    material: textValue(payload.material),
    style: textValue(payload.style),
    remark: textValue(payload.remark),
    handlerUnionId: textValue(payload.handlerId) ?? textValue(payload.salespersonUnionId),
    packagingImages,
  }
}

export async function insertDesignDevSupplierNote(
  client: Pick<PoolClient, 'query'>,
  laborId: string,
  seed: DesignDevOrderSeed | null,
) {
  const body = seed?.origin === 'design_dev' ? seed.remark?.trim() ?? '' : ''
  if (!seed || !laborId || !body) return
  const unionId = seed.handlerUnionId?.trim() ?? ''
  let authorName = '设计开发'
  if (unionId) {
    const user = await client.query<{ name: string | null }>(
      'SELECT name FROM users WHERE feishu_union_id = $1 LIMIT 1',
      [unionId],
    )
    const name = user.rows[0]?.name?.trim()
    if (name) authorName = name
  }
  await client.query(
    `INSERT INTO labor_comments (labor_fee_confirmation_id, author_union_id, author_name, body, comment_type, source_key)
     VALUES ($1, $2, $3, $4, 'supplier_note', $5)
     ON CONFLICT (labor_fee_confirmation_id, source_key)
     WHERE source_key IS NOT NULL AND visible_to_union_id IS NULL DO NOTHING`,
    [laborId, unionId, authorName, body, EXCEL_SUPPLIER_NOTE_SOURCE_KEY],
  )
}
