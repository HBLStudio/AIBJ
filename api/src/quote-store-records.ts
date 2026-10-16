import type { Pool } from 'pg'
import { DEFAULT_FEISHU_APPROVAL_TABLE_ID, DEFAULT_FEISHU_SAVE_TABLE_ID, type AppConfig } from '../../shared/config.js'
import { createBitableRecord, findBitableRecordByField, updateBitableRecord } from './feishu-base.js'
import { quotePayloadFields } from './quote-payload.js'
import { text } from './quote-store-formatters.js'

export function quoteStatus(fields: Record<string, unknown>) {
  return ({ 业务确认: 'business_confirmation', 报价审核: 'quote_review', 审核通过: 'approved', 退回业务: 'returned' } as Record<string, string>)[text(fields.业务状态)] ?? 'business_confirmation'
}

export const quoteStatusLabels: Record<string, string> = {
  business_confirmation: '业务确认', quote_review: '报价审核', approved: '审核通过', returned: '退回业务',
}

export const quoteReturnMarker = '退回业务'
export const quoteDeleteMarker = '已删除'

export function quoteHasReturnMarker(payload: unknown, status?: string) {
  return status === 'returned' || text(quotePayloadFields(payload).退回标记) === quoteReturnMarker
}

export function quoteStatusSyncFields(quote: {
  status: string
  version: number | string
  payload?: { fields?: Record<string, unknown> } | null
}, quoteId: string) {
  const fields = quotePayloadFields(quote.payload)
  const syncFields: Record<string, unknown> = {
    业务状态: quoteStatusLabels[quote.status],
    报价ID: quoteId,
    本地版本: Number(quote.version),
  }
  if (Array.isArray(fields.报价员) && fields.报价员.length > 0) syncFields.报价员 = fields.报价员
  const returnMarker = text(fields.退回标记) || (quote.status === 'returned' ? quoteReturnMarker : '')
  if (returnMarker) syncFields.退回标记 = returnMarker
  const deleteMarker = text(fields.删除标记)
  if (deleteMarker) syncFields.删除标记 = deleteMarker
  return syncFields
}

const MAX_PERSON_JSON = 20_000

function parsePersonInput(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (trimmed.length >= MAX_PERSON_JSON || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) return value
  try {
    return JSON.parse(trimmed) as unknown
  } catch {
    return value
  }
}

function personRecord(value: unknown): Record<string, unknown> | null {
  const parsed = parsePersonInput(value)
  const item = Array.isArray(parsed) ? parsed[0] : parsed
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null
  const record = item as Record<string, unknown>
  if (record.users !== undefined) {
    const nested = personRecord(record.users)
    if (nested) return nested
  }
  return record
}

export function personUnionId(value: unknown): string | null {
  const record = personRecord(value)
  if (!record) return null
  const idType = record.id_type ?? record.idType
  if (idType !== undefined && idType !== 'union_id') return null
  const id = record.union_id ?? record.id
  if (typeof id !== 'string') return null
  const trimmed = id.trim()
  if (!trimmed || trimmed.startsWith('ou_')) return null
  return trimmed
}

export function preferPersonWithUnionId(incoming: unknown, previous: unknown) {
  if (personUnionId(incoming)) return incoming
  if (personUnionId(previous)) return previous
  return incoming ?? previous
}

export function personName(value: unknown): string | null {
  const record = personRecord(value)
  if (!record) return null
  const name = record.name
  return typeof name === 'string' && name.trim() ? name.trim() : null
}

export function hasQuoteQuoter(value: unknown) {
  if (Array.isArray(value) && value.length === 0) return false
  return Boolean(personUnionId(value) || personName(value))
}

export function quoteQuoterField(unionId: string, name: string) {
  return [{ id: unionId, name, id_type: 'union_id' }]
}

export function personAvatarUrl(value: unknown): string | null {
  const record = personRecord(value)
  if (!record) return null
  const url = record.avatar_url ?? record.avatarUrl
  return typeof url === 'string' && url.trim() ? url.trim() : null
}

export function personUnionIdSql(field: '业务员' | '报价员', quoteAlias = 'q') {
  const type = `COALESCE(${quoteAlias}.payload #>> '{fields,${field},0,id_type}', ${quoteAlias}.payload #>> '{fields,${field},0,idType}')`
  const raw = `COALESCE(${quoteAlias}.payload #>> '{fields,${field},0,union_id}', CASE WHEN ${type} IS NULL OR ${type} = 'union_id' THEN ${quoteAlias}.payload #>> '{fields,${field},0,id}' END)`
  return `CASE WHEN ${raw} LIKE 'ou_%' THEN NULL ELSE NULLIF(BTRIM(${raw}), '') END`
}

type ApprovalAudit = {
  action: string
  entity_id: string
  before_value: Record<string, unknown> | null
  after_value: Record<string, unknown> | null
  actor_union_id: string | null
  owner_union_id: string | null
  owner_default_quoter_union_id: string | null
  quote_payload: { fields?: Record<string, unknown> } | null
}

export function quoteApprovalSyncFields(audit: Pick<ApprovalAudit, 'action' | 'after_value' | 'actor_union_id' | 'owner_union_id' | 'owner_default_quoter_union_id' | 'quote_payload'>) {
  const action = audit.action.replace(/^quote\./, '')
  const fields = quotePayloadFields(audit.quote_payload)
  const target = typeof audit.after_value?.targetUnionId === 'string' ? audit.after_value.targetUnionId.trim() : ''
  const recipient = action === 'submit_review' || action === 'transfer'
    ? (target || personUnionId(fields.报价员) || audit.owner_default_quoter_union_id || audit.owner_union_id || personUnionId(fields.业务员))
    : (audit.owner_union_id || personUnionId(fields.业务员))
  return {
    ...(audit.actor_union_id ? { 审批发起人: [{ id: audit.actor_union_id }] } : {}),
    ...(recipient ? { 审批接收人: [{ id: recipient }] } : {}),
  }
}

export async function writeQuoteApprovalRecord(pool: Pick<Pool, 'query'>, config: AppConfig, auditId: string) {
  const baseToken = config.FEISHU_ROLE_BASE_TOKEN
  if (!baseToken) throw new Error('feishu_role_base_not_configured')
  const result = await pool.query<ApprovalAudit>(
    `SELECT a.action, a.entity_id, a.before_value, a.after_value,
            actor.feishu_union_id AS actor_union_id,
            owner.feishu_union_id AS owner_union_id,
            owner.default_quoter_union_id AS owner_default_quoter_union_id,
            q.payload AS quote_payload
     FROM audit_logs a
     LEFT JOIN users actor ON actor.id = a.actor_id
     LEFT JOIN quotes q ON q.id = a.entity_id
     LEFT JOIN users owner ON owner.id = q.owner_id
     WHERE a.id = $1 AND a.entity_type = 'quote'`, [auditId],
  )
  const audit = result.rows[0]
  if (!audit) throw new Error('quote_audit_not_found')
  const action = audit.action.replace(/^quote\./, '')
  const quote = await pool.query<{ feishu_record_id: string | null }>('SELECT feishu_record_id FROM quotes WHERE id = $1', [audit.entity_id])
  const recordId = quote.rows[0]?.feishu_record_id
  if (!recordId) throw new Error('quote_feishu_record_missing')
  const labels: Record<string, [string, string, string, string]> = {
    submit_review: ['报价提交审核', '业务员', '报价员', 'quote.submit_review'],
    approve: ['报价审核通过', '报价员', '业务员', 'quote.approve'],
    return: ['报价退回业务', '报价员', '业务员', 'quote.return'],
    transfer: ['报价转交报价员', '报价员', '报价员', 'quote.transfer'],
  }
  const [name, startRole, receiveRole, typeId] = labels[action] ?? [action, '超级管理员', '报价员', action]
  const tableId = config.FEISHU_APPROVAL_TABLE_ID ?? DEFAULT_FEISHU_APPROVAL_TABLE_ID
  const existing = await findBitableRecordByField(config, baseToken, tableId, '审批记录ID', auditId)
  const statusLabel = (value: string) => quoteStatusLabels[value] ?? value
  const fields = {
    审批记录ID: auditId, 关联记录ID: recordId, 关联记录类型: '珠宝报价记录', 关联审批类型ID: typeId, 关联审批类型名称: name,
    审批发起角色: startRole, 审批接收角色: receiveRole, 审批前状态: statusLabel(String(audit.before_value?.status ?? '')),
    审批后状态: statusLabel(String(audit.after_value?.status ?? '')), 审批时间: Date.now(),
    ...quoteApprovalSyncFields(audit),
  }
  if (existing?.record_id) {
    await updateBitableRecord(config, baseToken, tableId, existing.record_id, fields)
    return existing.record_id
  }
  const created = await createBitableRecord(config, baseToken, tableId, fields)
  return created.record_id
}

export async function writeQuoteSaveRecord(pool: Pool, config: AppConfig, saveRecordId: string) {
  const baseToken = config.FEISHU_ROLE_BASE_TOKEN
  const tableId = config.FEISHU_SAVE_TABLE_ID ?? DEFAULT_FEISHU_SAVE_TABLE_ID
  if (!baseToken) throw new Error('feishu_role_base_not_configured')
  const result = await pool.query<{
    quote_id: string; actor_id: string | null; action: string; before_value: unknown; after_value: unknown;
    feishu_record_id: string | null;
  }>(
    'SELECT quote_id, actor_id, action, before_value, after_value, feishu_record_id FROM quote_save_records WHERE id = $1',
    [saveRecordId],
  )
  const save = result.rows[0]
  if (!save) throw new Error('quote_save_record_not_found')
  if (save.feishu_record_id) return save.feishu_record_id
  const quote = await pool.query<{ feishu_record_id: string | null }>('SELECT feishu_record_id FROM quotes WHERE id = $1', [save.quote_id])
  const recordId = quote.rows[0]?.feishu_record_id
  if (!recordId) throw new Error('quote_feishu_record_missing')
  const existing = await findBitableRecordByField(config, baseToken, tableId, '保存记录ID', saveRecordId)
  if (existing?.record_id) {
    await pool.query("UPDATE quote_save_records SET feishu_record_id = $2, sync_status = 'synced' WHERE id = $1", [saveRecordId, existing.record_id])
    return existing.record_id
  }
  const actor = save.actor_id
    ? await pool.query<{ feishu_union_id: string }>('SELECT feishu_union_id FROM users WHERE id = $1', [save.actor_id])
    : { rows: [] as Array<{ feishu_union_id: string }> }
  const created = await createBitableRecord(config, baseToken, tableId, {
    保存时间: Date.now(),
    保存前数据: JSON.stringify({ action: save.action, data: save.before_value }),
    保存后数据: JSON.stringify({ action: save.action, data: save.after_value }),
    ...(actor.rows[0]?.feishu_union_id ? { 保存人: [{ id: actor.rows[0].feishu_union_id }] } : {}),
    保存记录ID: saveRecordId,
    关联记录类型: '珠宝报价记录',
    关联记录ID: recordId,
  })
  await pool.query("UPDATE quote_save_records SET feishu_record_id = $2, sync_status = 'synced' WHERE id = $1", [saveRecordId, created.record_id])
  return created.record_id
}
