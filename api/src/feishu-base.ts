import type { AppConfig } from '../../shared/config.js'
import type { BaseImage } from './feishu-base-media.js'
import { FEISHU_API, isObject, requestBase, uploadBitableImage } from './feishu-base-media.js'
import { normalizeQuoteReadFields, readQuoteRecord } from './feishu-quote-read.js'
import { assertFeishuCreateToken } from './feishu-create-token.js'
export { downloadQuoteImage, FEISHU_MEDIA_FREQUENCY_LIMIT_CODE, feishuMediaDownloadPaths, isFeishuMediaFrequencyLimit, uploadBitableFile, uploadBitableImage } from './feishu-base-media.js'
export type { BaseImage } from './feishu-base-media.js'
export const QUOTE_LOCAL_ID_FIELD_ID = 'fldeoSdh0K'
export const QUOTE_SALESPERSON_FIELD_ID = 'fldrhCV1bN'
export const QUOTE_LOCAL_VERSION_FIELD_ID = 'fldDaD4p11'
export type BaseRecognition = {
  recordId: string
  status: string | null
  startedAt: string | null
  completedAt: string | null
  result: string | null
}
export type BaseQuoteRecord = BaseRecognition & {
  fields: Record<string, unknown>
  localId: string
  fileTokens: string[]
}

export type BaseRecord = { record_id: string; fields?: Record<string, unknown> }
export type BitableField = { field_id: string; field_name: string; type: number; ui_type?: string }

const MAX_BASE_FIELDS = 500
const MAX_BASE_VALUE_DEPTH = 12
const MAX_BASE_VALUE_CHILDREN = 400
const MAX_BASE_VALUE_STRING = 256_000
const MAX_BASE_VALUE_CHARS = 8 * 1024 * 1024

function normalizeBaseValue(value: unknown, depth: number, budget: { chars: number }): unknown | null {
  if (depth > MAX_BASE_VALUE_DEPTH) return null
  if (value == null || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string') {
    budget.chars += value.length
    return value.length <= MAX_BASE_VALUE_STRING && budget.chars <= MAX_BASE_VALUE_CHARS ? value : null
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_BASE_VALUE_CHILDREN) return null
    const items: unknown[] = []
    for (const item of value) {
      const normalized = normalizeBaseValue(item, depth + 1, budget)
      if (normalized === null && item !== null) return null
      items.push(normalized)
    }
    return items
  }
  if (!isObject(value)) return null
  const entries = Object.entries(value)
  if (entries.length > MAX_BASE_VALUE_CHILDREN) return null
  const normalizedEntries: Array<[string, unknown]> = []
  for (const [key, item] of entries) {
    budget.chars += key.length
    if (!key.trim() || key.length > 200 || budget.chars > MAX_BASE_VALUE_CHARS) return null
    const normalized = normalizeBaseValue(item, depth + 1, budget)
    if (normalized === null && item !== null) return null
    normalizedEntries.push([key, normalized])
  }
  return Object.fromEntries(normalizedEntries)
}

function normalizeBaseFields(value: unknown): Record<string, unknown> | null {
  if (!isObject(value)) return {}
  const entries = Object.entries(value)
  if (entries.length > MAX_BASE_FIELDS) return null
  const normalized = normalizeBaseValue(value, 0, { chars: 0 })
  return isObject(normalized) ? normalized : null
}

export function parseBaseRecord(value: unknown): BaseRecord | null {
  if (!isObject(value) || typeof value.record_id !== 'string' || !value.record_id.trim()) return null
  const fields = normalizeBaseFields(value.fields)
  if (!fields) return null
  return {
    record_id: value.record_id,
    fields,
  }
}

function requireBaseRecord(value: unknown): BaseRecord {
  const record = parseBaseRecord(value)
  if (!record) throw new Error('feishu_base_record_invalid')
  return record
}

function readText(value: unknown): string | null {
  if (typeof value === 'string') return value || null
  if (Array.isArray(value)) return value.map(readText).filter(Boolean).join(', ') || null
  if (value && typeof value === 'object') {
    const item = value as Record<string, unknown>
    return readText(item.text) ?? readText(item.name) ?? readText(item.value)
  }
  return null
}

function readDate(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString()
  if (typeof value === 'string' && value) {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
  }
  return null
}

function quoteBaseConfig(config: AppConfig) {
  const baseToken = config.FEISHU_QUOTE_BASE_TOKEN
  const tableId = config.FEISHU_QUOTE_TABLE_ID
  if (!baseToken || !tableId) throw new Error('feishu_quote_base_not_configured')
  return { baseToken, tableId }
}

export type QuoteCreateExtraFields = {
  识别结果?: string
  识别状态?: string
  业务状态?: string
  报价员?: Array<{ id: string; name?: string }>
}

function quoteCreateExtraWriteFields(extraFields?: QuoteCreateExtraFields) {
  const extras: Record<string, unknown> = {}
  const recognitionResult = extraFields?.识别结果?.trim()
  if (recognitionResult) extras.识别结果 = recognitionResult
  const recognitionStatus = extraFields?.识别状态?.trim()
  if (recognitionStatus) extras.识别状态 = recognitionStatus
  const businessStatus = extraFields?.业务状态?.trim()
  if (businessStatus) extras.业务状态 = businessStatus
  const quoterId = extraFields?.报价员?.[0]?.id?.trim()
  if (quoterId && !quoterId.startsWith('ou_')) extras.报价员 = [{ id: quoterId }]
  return extras
}

export async function createQuoteRecord(
  config: AppConfig,
  product: {
    description: string
    material: string
    style: string
    customer: string
    images: BaseImage[]
    triggerRecognition?: boolean
    legacySystemId?: string
    legacyQuoteDetails?: string
    extraFields?: QuoteCreateExtraFields
  },
  localId: string,
  salesperson?: { id: string; name: string; idType?: 'union_id' } | null,
  localVersion = 1,
) {
  const { baseToken, tableId } = quoteBaseConfig(config)
  const fileTokens: string[] = []
  for (const image of product.images) fileTokens.push(await uploadBitableImage(config, image, baseToken))
  const triggerRecognition = product.triggerRecognition ?? true
  const extraFields = quoteCreateExtraWriteFields(product.extraFields)
  const fields: Record<string, unknown> = {
    产品描述: product.description,
    客户名称: product.customer,
    产品图片: fileTokens.map((file_token) => ({ file_token })),
    报价ID: localId,
    本地版本: localVersion,
    触发识别: triggerRecognition,
    ...extraFields,
  }
  if (product.material.trim()) fields.材质 = product.material
  if (product.style.trim()) fields.款式 = product.style
  const legacySystemId = product.legacySystemId?.trim()
  const legacyQuoteDetails = product.legacyQuoteDetails?.trim()
  if (legacySystemId) fields.旧系统ID = legacySystemId
  if (legacyQuoteDetails) fields.旧报价明细 = legacyQuoteDetails
  if (salesperson?.id) fields['业务员'] = [{ id: salesperson.id }]
  delete fields.SKU
  const data = await requestBase<{ record: BaseRecord }>(config, `/bitable/v1/apps/${baseToken}/tables/${tableId}/records`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fields }),
  })
  const record = requireBaseRecord(data.record)
  return {
    recordId: record.record_id,
    localId,
    fields: {
      产品描述: product.description,
      材质: product.material,
      款式: product.style,
      客户名称: product.customer,
      产品图片: fileTokens.map((file_token) => ({ file_token })),
      报价ID: localId,
      本地版本: localVersion,
      触发识别: triggerRecognition,
      ...extraFields,
      ...(legacySystemId ? { 旧系统ID: legacySystemId } : {}),
      ...(legacyQuoteDetails ? { 旧报价明细: legacyQuoteDetails } : {}),
      ...(salesperson ? { 业务员: [{ id: salesperson.id, name: salesperson.name }] } : {}),
    },
    fileTokens,
    status: null,
    startedAt: null,
    completedAt: null,
    result: null,
  } satisfies BaseQuoteRecord
}

export async function updateQuoteRecord(config: AppConfig, recordId: string, fields: Record<string, unknown>) {
  const { baseToken, tableId } = quoteBaseConfig(config)
  await requestBase<{ record: BaseRecord }>(config, `/bitable/v1/apps/${baseToken}/tables/${tableId}/records/${encodeURIComponent(recordId)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fields }),
  })
}

export async function markQuoteRecordDeleted(config: AppConfig, recordId: string) {
  await updateQuoteRecord(config, recordId, { 删除标记: '已删除' })
}

export async function createBitableRecord(config: AppConfig, baseToken: string, tableId: string, fields: Record<string, unknown>, clientToken?: string) {
  if (clientToken !== undefined) assertFeishuCreateToken(clientToken)
  const query = clientToken === undefined ? '' : `?client_token=${encodeURIComponent(clientToken)}`
  const data = await requestBase<{ record: BaseRecord }>(config, `/bitable/v1/apps/${baseToken}/tables/${tableId}/records${query}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fields }),
  })
  return requireBaseRecord(data.record)
}

export async function updateBitableRecord(config: AppConfig, baseToken: string, tableId: string, recordId: string, fields: Record<string, unknown>) {
  const data = await requestBase<{ record: BaseRecord }>(config, `/bitable/v1/apps/${encodeURIComponent(baseToken)}/tables/${encodeURIComponent(tableId)}/records/${encodeURIComponent(recordId)}`, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fields }),
  })
  return requireBaseRecord(data.record)
}

export async function deleteBitableRecord(config: AppConfig, baseToken: string, tableId: string, recordId: string) {
  await requestBase<Record<string, never>>(config, `/bitable/v1/apps/${encodeURIComponent(baseToken)}/tables/${encodeURIComponent(tableId)}/records/${encodeURIComponent(recordId)}`, {
    method: 'DELETE',
  })
}

export async function getQuoteRecognition(config: AppConfig, recordId: string): Promise<BaseRecognition> {
  const record = await getQuoteRecord(config, recordId)
  const fields = record.fields ?? {}
  return {
    recordId,
    status: readText(fields['识别状态']),
    startedAt: readDate(fields['识别开始时间']),
    completedAt: readDate(fields['识别完成时间']),
    result: readText(fields['识别结果']),
  }
}

export async function findQuoteRecordByLocalId(config: AppConfig, localId: string): Promise<BaseRecord | null> {
  const { baseToken, tableId } = quoteBaseConfig(config)
  const data = await requestBase<{ items?: BaseRecord[]; has_more?: boolean }>(
    config,
    `/bitable/v1/apps/${baseToken}/tables/${tableId}/records/search`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        field_names: ['报价ID', '本地版本'],
        filter: {
          conjunction: 'and',
          conditions: [{ field_name: '报价ID', operator: 'is', value: [localId] }],
        },
        automatic_fields: false,
      }),
    },
  )
  const items = Array.isArray(data.items) ? data.items.flatMap((item) => {
    const record = parseBaseRecord(item)
    return record ? [record] : []
  }) : []
  if (items.length > 1 || data.has_more) throw new Error('quote_creation_record_conflict')
  return items[0] ?? null
}

export async function deleteQuoteRecord(config: AppConfig, recordId: string) {
  const { baseToken, tableId } = quoteBaseConfig(config)
  await requestBase<Record<string, never>>(config, `/bitable/v1/apps/${baseToken}/tables/${tableId}/records/${encodeURIComponent(recordId)}`, {
    method: 'DELETE',
  })
}

export async function getQuoteRecord(config: AppConfig, recordId: string): Promise<BaseRecord> {
  const { baseToken, tableId } = quoteBaseConfig(config)
  const record = requireBaseRecord(await readQuoteRecord(config, baseToken, tableId, recordId))
  return requireBaseRecord({ ...record, fields: normalizeQuoteReadFields(record.fields ?? {}) })
}

/** Downloads an attachment that belongs to a Bitable field.  Bitable attachment
 * tokens are scoped to the source app/table/record and are not Drive media keys. */

export async function findBitableRecordByField(
  config: AppConfig,
  baseToken: string,
  tableId: string,
  fieldName: string,
  value: string,
): Promise<BaseRecord | null> {
  const data = await requestBase<{ items?: BaseRecord[] }>(
    config,
    `/bitable/v1/apps/${encodeURIComponent(baseToken)}/tables/${encodeURIComponent(tableId)}/records/search`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        field_names: [fieldName],
        filter: { conjunction: 'and', conditions: [{ field_name: fieldName, operator: 'is', value: [value] }] },
        automatic_fields: false,
      }),
    },
  )
  return Array.isArray(data.items) ? data.items.map(parseBaseRecord).find((record): record is BaseRecord => Boolean(record)) ?? null : null
}

export async function getBitableRecord(config: AppConfig, baseToken: string, tableId: string, recordId: string): Promise<BaseRecord> {
  const data = await requestBase<{ record: BaseRecord }>(
    config,
    `/bitable/v1/apps/${encodeURIComponent(baseToken)}/tables/${encodeURIComponent(tableId)}/records/${encodeURIComponent(recordId)}`,
  )
  return requireBaseRecord(data.record)
}

function parseBitableField(value: unknown): BitableField | null {
  if (!isObject(value) || typeof value.field_name !== 'string' || !value.field_name.trim()) return null
  if (typeof value.type !== 'number' || !Number.isInteger(value.type)) return null
  const fieldId = typeof value.field_id === 'string' && value.field_id.trim() ? value.field_id : value.field_name
  const uiType = typeof value.ui_type === 'string' ? value.ui_type : undefined
  return { field_id: fieldId, field_name: value.field_name, type: value.type, ui_type: uiType }
}

export async function listBitableRecords(config: AppConfig, baseToken: string, tableId: string): Promise<BaseRecord[]> {
  const records: BaseRecord[] = []
  const seenPageTokens = new Set<string>()
  let pageToken: string | null = null
  do {
    const url = new URL(`${FEISHU_API}/bitable/v1/apps/${encodeURIComponent(baseToken)}/tables/${encodeURIComponent(tableId)}/records`)
    url.searchParams.set('page_size', '500')
    if (pageToken) url.searchParams.set('page_token', pageToken)
    const path = `${url.pathname.replace('/open-apis', '')}${url.search}`
    const data = await requestBase<{ items?: unknown[]; has_more?: boolean; page_token?: string }>(config, path)
    const items = Array.isArray(data.items) ? data.items : []
    for (const item of items) {
      const record = parseBaseRecord(item)
      if (!record) throw new Error('feishu_base_record_invalid')
      records.push(record)
    }
    if (!data.has_more) break
    const nextPageToken = typeof data.page_token === 'string' ? data.page_token : ''
    if (!nextPageToken || seenPageTokens.has(nextPageToken)) throw new Error('feishu_base_pagination_invalid')
    seenPageTokens.add(nextPageToken)
    pageToken = nextPageToken
  } while (records.length <= 50_000)
  if (records.length > 50_000) throw new Error('feishu_base_record_limit_exceeded')
  return records
}

export async function listBitableFields(config: AppConfig, baseToken: string, tableId: string): Promise<BitableField[]> {
  const fields: BitableField[] = []
  let pageToken = ''
  for (let page = 0; page < 20; page += 1) {
    const path = `/bitable/v1/apps/${encodeURIComponent(baseToken)}/tables/${encodeURIComponent(tableId)}/fields?page_size=100${
      pageToken ? `&page_token=${encodeURIComponent(pageToken)}` : ''
    }`
    const data = await requestBase<{ items?: unknown[]; page_token?: string; has_more?: boolean }>(config, path)
    const items = Array.isArray(data.items) ? data.items : []
    for (const item of items) {
      const field = parseBitableField(item)
      if (field) fields.push(field)
    }
    if (!data.has_more || typeof data.page_token !== 'string' || !data.page_token) break
    pageToken = data.page_token
  }
  return fields
}
