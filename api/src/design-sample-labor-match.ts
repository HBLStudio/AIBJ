import { displayProductionOrderType, payloadFieldText } from './new-quote-fields.js'
import { testRecordListSql, type TestRecordScope } from './test-record-scope.js'

type Queryable = {
  query<T extends Record<string, unknown> = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>
}

type MatchInput = {
  sku: string | null
  salespersonUnionId: string | null
  orderType: unknown
  material: string | null
  recordScope?: TestRecordScope
  purchaserUnionId?: string | null
}

type SampleRow = {
  labor_id: string
  production_quote_id: string
  fields: unknown
  final_amount: string | number | null
  final_price: string | number | null
  final_plate_fee?: string | number | null
  detail_rows?: unknown
}

export type DesignSampleLaborMatch = {
  sampleLaborId: string
  sampleProductionQuoteId: string
  approvedAt: string | null
  fields: Record<string, unknown>
  finalAmount: number | string | null
  finalPrice: number | string | null
  finalPlateFee: number | string | null
  detailRows: unknown[] | null
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...value as Record<string, unknown> } : {}
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function numberOrText(value: unknown): number | string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  return text(value)
}

function fieldTextSql(field: string) {
  const raw = `f.fields->'${field}'`
  const first = `(CASE WHEN jsonb_typeof(${raw}) = 'array' THEN ${raw}->0 ELSE ${raw} END)`
  return `NULLIF(BTRIM(COALESCE(${first}->>'text', ${first}->>'name', ${first}->>'value', ${first}->>'id', CASE WHEN jsonb_typeof(${first}) IN ('string', 'number') THEN ${first} #>> '{}' END)), '')`
}

const salespersonValueSql = `COALESCE(NULLIF(f.fields #> '{业务员,users}', 'null'::jsonb), f.fields->'业务员')`
const salespersonSql = `(CASE WHEN jsonb_typeof(${salespersonValueSql}) = 'array' THEN ${salespersonValueSql}->0 ELSE ${salespersonValueSql} END)`
const approvalTimeSql = `COALESCE(MAX(a.created_at), CASE WHEN (${fieldTextSql('老板已确认的时间')}) ~ '^[0-9]{13}$' THEN to_timestamp((${fieldTextSql('老板已确认的时间')})::double precision / 1000) END, l.updated_at)`

/**
 * Find the latest approved silver/non-steel sample for a design-development salesperson.
 * Approval audits take precedence over the legacy confirmation timestamp, then updated_at.
 */
export async function findLatestDesignSampleLabor(
  client: Queryable,
  input: MatchInput,
): Promise<DesignSampleLaborMatch | null> {
  const sku = text(input.sku)
  const salesperson = text(input.salespersonUnionId)
  if (!sku || !salesperson || salesperson.startsWith('ou_') || displayProductionOrderType(input.orderType) !== '大货') return null
  const material = text(input.material)
  if (material && /不锈钢/i.test(material.replace(/\s+/g, ''))) return null
  // A caller without the final persisted target range must create normally
  // without copying sample prices or details.
  if (!input.recordScope) return null

  const select = (laborId?: string) => client.query<SampleRow & { approved_at: string | null }>(
    `SELECT l.id AS labor_id, pq.id AS production_quote_id,
            f.fields, l.final_amount, l.final_price, l.final_plate_fee,
            (SELECT d.rows FROM labor_detail_sets d
              WHERE d.labor_fee_confirmation_id = l.id) AS detail_rows,
            ${approvalTimeSql}::text AS approved_at
       FROM labor_fee_confirmations l
       JOIN production_quotes pq ON pq.id = l.production_quote_id AND pq.deleted_at IS NULL
       JOIN users u ON u.feishu_union_id = $2 AND u.is_active = true
       JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       JOIN roles r ON r.id = ra.role_id AND r.code = 'design_dev'
       CROSS JOIN LATERAL (SELECT COALESCE(pq.payload->'fields', '{}'::jsonb) || COALESCE(l.snapshot->'fields', '{}'::jsonb) AS fields) f
       LEFT JOIN audit_logs a ON a.entity_type = 'labor_fee_confirmation'
                             AND a.entity_id = l.id AND a.action = 'labor.approve'
      WHERE l.deleted_at IS NULL AND l.status = '审核通过' AND pq.labor_status = '审核通过'
        AND ${testRecordListSql('pq', input.recordScope, input.purchaserUnionId ?? '')}
        ${laborId ? 'AND l.id::text = $3' : ''}
        AND ${fieldTextSql('SKU')} = $1
        AND COALESCE(${salespersonSql}->>'union_id', ${salespersonSql}->>'id') = $2
        AND COALESCE(${salespersonSql}->>'id_type', ${salespersonSql}->>'idType', 'union_id') = 'union_id'
        AND ${fieldTextSql('订单类型')} IN ('样品', 'opt6hDLCw1')
        AND regexp_replace(COALESCE(${fieldTextSql('材质')}, ''), '\\s+', '', 'g') !~* '不锈钢'
      GROUP BY l.id, pq.id, f.fields
      ORDER BY ${approvalTimeSql} DESC, l.updated_at DESC, l.id DESC
      LIMIT 1`,
    [sku, salesperson, ...(laborId ? [laborId] : [])],
  )
  const candidate = (await select()).rows[0]
  if (!candidate) return null
  // Aggregate selection cannot lock rows. Hold both live source rows, then
  // rerun the business and range conditions after any concurrent writer.
  const locked = await client.query(
    `SELECT pq.id FROM production_quotes pq JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id
      WHERE pq.id::text = $1 AND l.id::text = $2 AND pq.deleted_at IS NULL AND l.deleted_at IS NULL
      FOR SHARE OF pq, l`, [candidate.production_quote_id, candidate.labor_id],
  )
  if (!locked.rows.length) return null
  const row = (await select(candidate.labor_id)).rows[0]
  if (!row) return null
  const detailRows = Array.isArray(row.detail_rows) ? row.detail_rows : null
  return {
    sampleLaborId: row.labor_id,
    sampleProductionQuoteId: row.production_quote_id,
    approvedAt: row.approved_at,
    fields: objectValue(row.fields),
    finalAmount: numberOrText(row.final_amount),
    finalPrice: numberOrText(row.final_price),
    finalPlateFee: numberOrText(row.final_plate_fee),
    detailRows,
  }
}

const PRESERVED_TARGET_FIELDS = new Set([
  'SKU', '数量', '下单数量', '订单类型', '业务员', '跟单员', '报价员', '采购员',
  '确认工费状态', '合同状态', '建单身份', '设计开发上传', '工费审核状态',
  '工费状态', '审核状态', '审批状态',
  '报价单ID', '生产单记录ID', '关联生产单', '关联报价ID', '备份报价员',
  '合同导出时间', '老板已确认的时间', '合同模块进入时间', '工费类型',
])

export function applyDesignSampleLaborMatch(
  targetFields: Record<string, unknown>,
  match: Pick<DesignSampleLaborMatch, 'fields'>,
) {
  const copiedSampleFields = Object.fromEntries(
    Object.entries(match.fields).filter(([key]) => !PRESERVED_TARGET_FIELDS.has(key)),
  )
  const merged = { ...targetFields, ...copiedSampleFields }
  const supplier = matchedSupplierName(match.fields, '')
  if (supplier) merged.修改供应商 = supplier
  for (const key of PRESERVED_TARGET_FIELDS) {
    if (Object.hasOwn(targetFields, key)) merged[key] = targetFields[key]
  }
  return merged
}

export async function copyDesignSampleLaborDetails(client: Queryable, laborId: string, match: DesignSampleLaborMatch) {
  if (match.detailRows === null) return
  await client.query(
    `INSERT INTO labor_detail_sets (labor_fee_confirmation_id, version, rows)
     VALUES ($1, 1, $2::jsonb)
     ON CONFLICT (labor_fee_confirmation_id) DO NOTHING`,
    [laborId, JSON.stringify(match.detailRows)],
  )
}

export function matchedSupplierName(fields: Record<string, unknown>, fallback: string) {
  return payloadFieldText(fields.修改供应商) ?? payloadFieldText(fields.供应商) ?? fallback
}
