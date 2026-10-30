import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { pearlPriceBaseToken, pearlPriceTableId, preRecognitionTableId, supplierRosterBaseToken, supplierRosterTableId } from '../../shared/config.js'
import {
  DEFAULT_FEISHU_SYNC_RECORD_TABLE_ID,
  DEFAULT_FEISHU_SYNC_TYPE_TABLE_ID,
} from '../../shared/config.js'
import { createBitableRecord, findBitableRecordByField, updateBitableRecord } from './feishu-base.js'

const FEISHU_BITABLE_WEB_ORIGIN = 'https://o5mmr8ceee.feishu.cn'
const MAX_SYNC_ERROR_LENGTH = 500

export type FeishuEventAction = 'added' | 'changed' | 'deleted'
export type FeishuSyncStatus = 'pending' | 'retrying' | 'succeeded' | 'failed'
export type FeishuSyncKind = 'created' | 'updated' | 'deleted'

type Queryable = { query: (sql: string, params?: unknown[]) => Promise<unknown> }

function queryRows<T extends Record<string, unknown>>(result: unknown) {
  const rows = result && typeof result === 'object' && 'rows' in result ? (result as { rows?: T[] }).rows : undefined
  const rowCount = result && typeof result === 'object' && 'rowCount' in result ? (result as { rowCount?: number | null }).rowCount : undefined
  return { rows: rows ?? [], rowCount: rowCount ?? rows?.length ?? 0 }
}

export type FeishuSyncTypeDefinition = {
  id: string
  eventName: string
  sourceTableName: string
  localTableName: string
  jobType: string
  kind: FeishuSyncKind
}

export const FEISHU_SYNC_TYPE_DEFINITIONS: FeishuSyncTypeDefinition[] = [
  { id: 'labor.record.created', eventName: '确认工费记录新增同步', sourceTableName: '新报价单', localTableName: 'labor_fee_confirmations', jobType: 'feishu.new_quote.sync', kind: 'created' },
  { id: 'labor.record.updated', eventName: '确认工费记录修改同步', sourceTableName: '新报价单', localTableName: 'labor_fee_confirmations', jobType: 'feishu.new_quote.sync', kind: 'updated' },
  { id: 'labor.record.deleted', eventName: '确认工费记录删除同步', sourceTableName: '新报价单', localTableName: 'labor_fee_confirmations', jobType: 'feishu.new_quote.sync', kind: 'deleted' },
  { id: 'quote.record.created', eventName: '珠宝报价记录新增同步', sourceTableName: '珠宝报价记录', localTableName: 'quotes', jobType: 'feishu.quote.sync', kind: 'created' },
  { id: 'quote.record.updated', eventName: '珠宝报价记录修改同步', sourceTableName: '珠宝报价记录', localTableName: 'quotes', jobType: 'feishu.quote.sync', kind: 'updated' },
  { id: 'quote.record.deleted', eventName: '珠宝报价记录删除同步', sourceTableName: '珠宝报价记录', localTableName: 'quotes', jobType: 'feishu.quote.sync', kind: 'deleted' },
  { id: 'role.record.created', eventName: '人员角色记录新增同步', sourceTableName: '人员表', localTableName: 'users', jobType: 'feishu.role.sync', kind: 'created' },
  { id: 'role.record.updated', eventName: '人员角色记录修改同步', sourceTableName: '人员表', localTableName: 'users', jobType: 'feishu.role.sync', kind: 'updated' },
  { id: 'role.record.deleted', eventName: '人员角色记录删除同步', sourceTableName: '人员表', localTableName: 'users', jobType: 'feishu.role.sync', kind: 'deleted' },
  { id: 'reference.record.created', eventName: '参考资料记录新增同步', sourceTableName: '参考资料', localTableName: 'reference_records', jobType: 'feishu.reference.sync', kind: 'created' },
  { id: 'reference.record.updated', eventName: '参考资料记录修改同步', sourceTableName: '参考资料', localTableName: 'reference_records', jobType: 'feishu.reference.sync', kind: 'updated' },
  { id: 'reference.record.deleted', eventName: '参考资料记录删除同步', sourceTableName: '参考资料', localTableName: 'reference_records', jobType: 'feishu.reference.sync', kind: 'deleted' },
  { id: 'pre_recognition.record.created', eventName: '生产要求预识别新增同步', sourceTableName: '生产要求预识别', localTableName: 'quote_pre_recognition_jobs', jobType: 'feishu.pre_recognition.sync', kind: 'created' },
  { id: 'pre_recognition.record.updated', eventName: '生产要求预识别修改同步', sourceTableName: '生产要求预识别', localTableName: 'quote_pre_recognition_jobs', jobType: 'feishu.pre_recognition.sync', kind: 'updated' },
  { id: 'pre_recognition.record.deleted', eventName: '生产要求预识别删除同步', sourceTableName: '生产要求预识别', localTableName: 'quote_pre_recognition_jobs', jobType: 'feishu.pre_recognition.sync', kind: 'deleted' },
  { id: 'pearl_price.record.created', eventName: '珍珠单价新增同步', sourceTableName: '珍珠采购明细', localTableName: 'reference_records', jobType: 'feishu.pearl_price.sync', kind: 'created' },
  { id: 'pearl_price.record.updated', eventName: '珍珠单价修改同步', sourceTableName: '珍珠采购明细', localTableName: 'reference_records', jobType: 'feishu.pearl_price.sync', kind: 'updated' },
  { id: 'pearl_price.record.deleted', eventName: '珍珠单价删除同步', sourceTableName: '珍珠采购明细', localTableName: 'reference_records', jobType: 'feishu.pearl_price.sync', kind: 'deleted' },
]

const SYNC_TYPE_BY_JOB_AND_KIND = new Map(
  FEISHU_SYNC_TYPE_DEFINITIONS.map((item) => [`${item.jobType}:${item.kind}`, item]),
)

export const INBOUND_SYNC_JOB_TYPES = new Set(FEISHU_SYNC_TYPE_DEFINITIONS.map((item) => item.jobType))

const SYNC_STATUS_LABELS: Record<FeishuSyncStatus, string> = {
  pending: '待同步',
  retrying: '同步中',
  succeeded: '成功',
  failed: '失败',
}

export function feishuBitableTableUrl(baseToken?: string | null, tableId?: string | null) {
  if (!baseToken) return null
  return tableId
    ? `${FEISHU_BITABLE_WEB_ORIGIN}/base/${baseToken}?table=${tableId}`
    : `${FEISHU_BITABLE_WEB_ORIGIN}/base/${baseToken}`
}

export function feishuBitableRecordUrl(baseToken?: string | null, tableId?: string | null, recordId?: string | null) {
  if (!tableId?.trim()) return null
  const tableUrl = feishuBitableTableUrl(baseToken, tableId)
  const normalizedRecordId = recordId?.trim()
  return tableUrl && normalizedRecordId ? `${tableUrl}&record=${encodeURIComponent(normalizedRecordId)}` : null
}

export function feishuSyncKind(action: FeishuEventAction): FeishuSyncKind {
  if (action === 'added') return 'created'
  if (action === 'deleted') return 'deleted'
  return 'updated'
}

export function inboundSyncReadAction(action: string | undefined): 'changed' | 'deleted' {
  return action === 'deleted' ? 'deleted' : 'changed'
}

export function resolveFeishuSyncType(jobType: string, action: FeishuEventAction) {
  return SYNC_TYPE_BY_JOB_AND_KIND.get(`${jobType}:${feishuSyncKind(action)}`) ?? null
}

export function feishuSyncStatusLabel(status: string) {
  return SYNC_STATUS_LABELS[status as FeishuSyncStatus] ?? status
}

export function sourceTableForJob(jobType: string, config: AppConfig, tableId: string) {
  if (jobType === 'feishu.new_quote.sync') {
    return { baseToken: config.FEISHU_LABOR_CONTRACT_BASE_TOKEN, tableId: config.FEISHU_NEW_QUOTE_TABLE_ID ?? tableId }
  }
  if (jobType === 'feishu.role.sync') {
    return { baseToken: config.FEISHU_ROLE_BASE_TOKEN, tableId: config.FEISHU_ROLE_TABLE_ID ?? tableId }
  }
  if (jobType === 'feishu.quote.sync') {
    return { baseToken: config.FEISHU_QUOTE_BASE_TOKEN, tableId: config.FEISHU_QUOTE_TABLE_ID ?? tableId }
  }
  if (jobType === 'feishu.pre_recognition.sync') {
    return { baseToken: config.FEISHU_QUOTE_BASE_TOKEN, tableId: preRecognitionTableId(config) }
  }
  if (jobType === 'feishu.pearl_price.sync') {
    return { baseToken: pearlPriceBaseToken(config), tableId: pearlPriceTableId(config) }
  }
  if (jobType === 'feishu.reference.sync' && tableId === supplierRosterTableId(config)) {
    return { baseToken: supplierRosterBaseToken(config), tableId }
  }
  return { baseToken: config.FEISHU_QUOTE_BASE_TOKEN, tableId }
}

export function buildFeishuSyncTypeFields(definition: FeishuSyncTypeDefinition, sourceTableUrl: string | null) {
  return {
    同步类型ID: definition.id,
    事件名称: definition.eventName,
    来源数据表名称: definition.sourceTableName,
    来源数据表链接: sourceTableUrl ?? '',
    同步表名称: definition.localTableName,
  }
}

export function buildFeishuSyncRecordFields(row: {
  id: string
  sync_type_id: string
  event_name: string
  source_table_name: string
  source_table_url: string | null
  source_record_id: string | null
  local_table_name: string
  status: string
  started_at: Date | string
  completed_at: Date | string | null
  last_error: string | null
}) {
  const fields: Record<string, unknown> = {
    请求ID: row.id,
    同步类型ID: row.sync_type_id,
    事件名称: row.event_name,
    来源数据表名称: row.source_table_name,
    来源数据表链接: row.source_table_url ?? '',
    来源记录ID: row.source_record_id ?? '',
    同步表名称: row.local_table_name,
    同步状态: feishuSyncStatusLabel(row.status),
    同步开始时间: new Date(row.started_at).getTime(),
  }
  if (row.completed_at) fields.同步完成时间 = new Date(row.completed_at).getTime()
  if (row.last_error) fields.错误信息 = row.last_error.slice(0, MAX_SYNC_ERROR_LENGTH)
  return fields
}

export async function localInboundRecordExists(client: Queryable, jobType: string, tableId: string, recordId: string) {
  if (jobType === 'feishu.role.sync') return false
  if (jobType === 'feishu.new_quote.sync') {
    const result = queryRows(await client.query(
      `SELECT 1 FROM production_quotes WHERE source_table_id = $1 AND feishu_record_id = $2 AND deleted_at IS NULL LIMIT 1`,
      [tableId, recordId],
    ))
    return result.rowCount > 0
  }
  if (jobType === 'feishu.pre_recognition.sync') {
    const result = queryRows(await client.query(
      `SELECT 1 FROM quote_pre_recognition_jobs WHERE feishu_record_id = $1 LIMIT 1`,
      [recordId],
    ))
    return result.rowCount > 0
  }
  if (jobType === 'feishu.reference.sync') {
    const result = queryRows(await client.query(
      `SELECT 1
       FROM reference_records r
       JOIN feishu_tables t ON t.table_name = r.category AND t.table_id = $1
       WHERE r.feishu_record_id = $2 AND r.deleted_at IS NULL
       LIMIT 1`,
      [tableId, recordId],
    ))
    return result.rowCount > 0
  }
  const result = queryRows(await client.query(
    `SELECT 1 FROM quotes WHERE feishu_record_id = $1 AND deleted_at IS NULL
     UNION ALL
     SELECT 1 FROM feishu_record_links WHERE table_id = $2 AND record_id = $1
     LIMIT 1`,
    [recordId, tableId],
  ))
  return result.rowCount > 0
}

export async function resolveFeishuSyncAction(
  client: Queryable,
  input: { jobType: string; action: FeishuEventAction; eventType: string; tableId: string; recordId: string },
): Promise<FeishuEventAction> {
  if (input.action === 'added' || input.action === 'deleted') return input.action
  if (input.eventType.includes('bitable_record_created')) return 'added'
  if (input.jobType === 'feishu.role.sync') return 'changed'
  return await localInboundRecordExists(client, input.jobType, input.tableId, input.recordId) ? 'changed' : 'added'
}

async function referenceSourceTableName(client: Queryable, tableId: string) {
  const result = queryRows<{ table_name?: unknown }>(await client.query(
    `SELECT table_name FROM feishu_tables WHERE table_id = $1 LIMIT 1`,
    [tableId],
  ))
  const name = result.rows[0]?.table_name
  return typeof name === 'string' && name.trim() ? name.trim() : null
}

export async function insertFeishuSyncRecord(
  client: Queryable,
  config: AppConfig,
  input: {
    jobType: string
    action: FeishuEventAction
    eventId: string
    tableId: string
    recordId: string
  },
) {
  const definition = resolveFeishuSyncType(input.jobType, input.action)
  if (!definition) return null
  const source = sourceTableForJob(input.jobType, config, input.tableId)
  const sourceTableName = input.jobType === 'feishu.reference.sync'
    ? (await referenceSourceTableName(client, input.tableId)) ?? definition.sourceTableName
    : definition.sourceTableName
  const result = queryRows<{ id?: unknown }>(await client.query(
    `INSERT INTO feishu_sync_records (
       sync_type_id, event_name, source_table_name, source_table_url, source_record_id,
       local_table_name, status, event_id, table_id, record_id, job_type
     ) VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7, $8, $9, $10)
     ON CONFLICT (event_id, table_id, record_id) DO NOTHING
     RETURNING id`,
    [
      definition.id,
      definition.eventName,
      sourceTableName,
      feishuBitableTableUrl(source.baseToken, source.tableId),
      input.recordId,
      definition.localTableName,
      input.eventId,
      input.tableId,
      input.recordId,
      input.jobType,
    ],
  ))
  const id = result.rows[0]?.id
  return typeof id === 'string' ? id : null
}

function errorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : 'job_failed'
  return message.slice(0, 2_000)
}

export async function finalizeFeishuSyncRecord(
  db: Queryable,
  input: {
    eventId: string
    tableId?: string
    recordId: string
    status: Exclude<FeishuSyncStatus, 'pending'>
    error?: unknown
  },
) {
  const completed = input.status === 'succeeded' || input.status === 'failed'
  const result = queryRows<{ id?: unknown }>(await db.query(
    `UPDATE feishu_sync_records
     SET status = $4,
         completed_at = CASE WHEN $5 THEN now() ELSE completed_at END,
         last_error = CASE WHEN $4 = 'succeeded' THEN NULL ELSE COALESCE($6, last_error) END
     WHERE event_id = $1 AND record_id = $2 AND ($3::text IS NULL OR table_id = $3)
     RETURNING id`,
    [input.eventId, input.recordId, input.tableId ?? null, input.status, completed, input.status === 'failed' || input.status === 'retrying' ? errorMessage(input.error) : null],
  ))
  const id = result.rows[0]?.id
  return typeof id === 'string' ? id : null
}

export async function finalizeInboundJobSyncRecord(
  db: Queryable,
  job: { job_type: string; payload: unknown },
  status: Exclude<FeishuSyncStatus, 'pending'>,
  error?: unknown,
) {
  if (!INBOUND_SYNC_JOB_TYPES.has(job.job_type)) return null
  const payload = job.payload && typeof job.payload === 'object' && !Array.isArray(job.payload)
    ? job.payload as Record<string, unknown>
    : {}
  const eventId = typeof payload.eventId === 'string' ? payload.eventId : ''
  const recordId = typeof payload.recordId === 'string' ? payload.recordId : ''
  const tableId = typeof payload.tableId === 'string' ? payload.tableId : undefined
  if (!eventId || !recordId) return null
  return finalizeFeishuSyncRecord(db, { eventId, tableId, recordId, status, error })
}

async function syncBase(config: AppConfig) {
  const baseToken = config.FEISHU_QUOTE_BASE_TOKEN
  if (!baseToken) throw new Error('feishu_sync_record_base_not_configured')
  return {
    baseToken,
    typeTableId: config.FEISHU_SYNC_TYPE_TABLE_ID ?? DEFAULT_FEISHU_SYNC_TYPE_TABLE_ID,
    recordTableId: config.FEISHU_SYNC_RECORD_TABLE_ID ?? DEFAULT_FEISHU_SYNC_RECORD_TABLE_ID,
  }
}

export async function ensureFeishuSyncType(config: AppConfig, definition: FeishuSyncTypeDefinition) {
  const { baseToken, typeTableId } = await syncBase(config)
  const source = sourceTableForJob(definition.jobType, config, '')
  const fields = buildFeishuSyncTypeFields(
    definition,
    feishuBitableTableUrl(source.baseToken, source.tableId || null),
  )
  const existing = await findBitableRecordByField(config, baseToken, typeTableId, '同步类型ID', definition.id)
  if (existing?.record_id) {
    await updateBitableRecord(config, baseToken, typeTableId, existing.record_id, fields)
    return existing.record_id
  }
  return (await createBitableRecord(config, baseToken, typeTableId, fields)).record_id
}

export async function syncFeishuSyncTypesToFeishu(config: AppConfig) {
  for (const definition of FEISHU_SYNC_TYPE_DEFINITIONS) {
    await ensureFeishuSyncType(config, definition)
  }
}

type SyncRecordRow = {
  id: string
  sync_type_id: string
  event_name: string
  source_table_name: string
  source_table_url: string | null
  source_record_id: string | null
  local_table_name: string
  status: string
  started_at: Date | string
  completed_at: Date | string | null
  last_error: string | null
  feishu_record_id: string | null
}

export async function projectFeishuSyncRecord(pool: Pick<Pool, 'query'>, config: AppConfig, syncRecordId: string) {
  const { baseToken, recordTableId } = await syncBase(config)
  const result = await pool.query<SyncRecordRow>(
    `SELECT id, sync_type_id, event_name, source_table_name, source_table_url, source_record_id,
            local_table_name, status, started_at, completed_at, last_error, feishu_record_id
     FROM feishu_sync_records WHERE id = $1`,
    [syncRecordId],
  )
  const row = result.rows[0]
  if (!row) throw new Error('sync_record_not_found')
  const definition = FEISHU_SYNC_TYPE_DEFINITIONS.find((item) => item.id === row.sync_type_id)
  if (definition) await ensureFeishuSyncType(config, definition)
  const fields = buildFeishuSyncRecordFields(row)
  const existingId = row.feishu_record_id
    || (await findBitableRecordByField(config, baseToken, recordTableId, '请求ID', row.id))?.record_id
    || null
  const projected = existingId
    ? (await updateBitableRecord(config, baseToken, recordTableId, existingId, fields)).record_id
    : (await createBitableRecord(config, baseToken, recordTableId, fields)).record_id
  if (projected && projected !== row.feishu_record_id) {
    await pool.query(`UPDATE feishu_sync_records SET feishu_record_id = $2 WHERE id = $1`, [row.id, projected])
  }
  return projected
}
