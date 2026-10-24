import type { Pool } from 'pg'
import { isKnownReferenceTable } from '../../shared/reference-config.js'
import { EXCHANGE_RATE_CATEGORY } from '../../shared/exchange-rate-workspace.js'
import { exchangeRateWorkspaceReader } from './exchange-rate-workspace.js'
import {
  diffReferenceChangeFields,
  isReferenceChangeAction,
  REFERENCE_CHANGE_ACTIONS,
  referenceChangeActionLabel,
  referenceChangeActorNote,
} from '../../shared/reference-change-log.js'
import { parseListTimeCursor, timestamptzCursorSql, withListKeyset, type ListTimeCursor } from './list-keyset.js'
import { ReferenceDataError } from './reference-data-error.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export const REFERENCE_CHANGE_LOG_PAGE_SIZE = 50
export const REFERENCE_CHANGE_LOG_PAGE_SIZE_MAX = 100
const SEARCH_MAX = 80

type Queryable = Pick<Pool, 'query'>

export type ReferenceChangeLogRow = {
  id: string
  action: string
  acting_as_role: string | null
  before_value: unknown
  after_value: unknown
  created_at: Date
  created_at_cursor: string
  actor_name: string | null
  actor_union_id: string | null
  business_id: string | null
  record_id: string
  record_deleted: boolean
}

function fail(code: string, statusCode: number): never {
  throw new ReferenceDataError(code, statusCode)
}

function requireCategory(category: string) {
  if (!isKnownReferenceTable(category)) fail('reference_table_unknown', 404)
  return category
}

export function parseReferenceChangeLogPageSize(value?: string) {
  if (!value) return REFERENCE_CHANGE_LOG_PAGE_SIZE
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < 1) return REFERENCE_CHANGE_LOG_PAGE_SIZE
  return Math.min(parsed, REFERENCE_CHANGE_LOG_PAGE_SIZE_MAX)
}

export function parseReferenceChangeLogCursor(afterCreatedAt?: string, afterId?: string):
  | { cursor: ListTimeCursor | null; error?: undefined }
  | { cursor?: undefined; error: 'invalid_change_log_cursor' } {
  if (!afterCreatedAt && !afterId) return { cursor: null }
  const cursor = parseListTimeCursor(afterCreatedAt, afterId)
  if (!cursor) return { error: 'invalid_change_log_cursor' }
  return { cursor }
}

export function parseReferenceChangeLogRecordId(value?: string) {
  const raw = value?.trim() ?? ''
  if (!raw) return { recordId: null as string | null }
  if (!UUID_RE.test(raw)) return { error: 'reference_record_not_found' as const }
  return { recordId: raw }
}

export function parseReferenceChangeLogSearch(value?: string) {
  const raw = value?.trim() ?? ''
  if (!raw) return ''
  return raw.slice(0, SEARCH_MAX)
}

export function publicReferenceChangeLog(row: ReferenceChangeLogRow) {
  const action = isReferenceChangeAction(row.action) ? row.action : 'reference.update'
  return {
    id: row.id,
    action,
    label: referenceChangeActionLabel(action),
    actorName: row.actor_name?.trim() || '系统',
    actorUnionId: row.actor_union_id,
    actingAsRole: row.acting_as_role,
    actingAsRoleLabel: referenceChangeActorNote(row.acting_as_role),
    businessId: row.business_id?.trim() || '',
    recordId: row.record_id,
    recordDeleted: row.record_deleted,
    changes: diffReferenceChangeFields(action, row.before_value, row.after_value),
    createdAt: row.created_at,
    createdAtCursor: row.created_at_cursor,
  }
}

export async function listReferenceChangeLogs(
  pool: Queryable,
  input: {
    category: string
    recordId?: string | null
    search?: string
    pageSize?: number
    afterCreatedAt?: string
    afterId?: string
  },
) {
  const category = requireCategory(input.category)
  if (category === EXCHANGE_RATE_CATEGORY) pool = exchangeRateWorkspaceReader(pool)
  const pageSize = Math.min(
    REFERENCE_CHANGE_LOG_PAGE_SIZE_MAX,
    Math.max(1, Math.floor(input.pageSize ?? REFERENCE_CHANGE_LOG_PAGE_SIZE) || REFERENCE_CHANGE_LOG_PAGE_SIZE),
  )
  const recordId = input.recordId?.trim() || null
  if (recordId) {
    if (!UUID_RE.test(recordId)) fail('reference_record_not_found', 404)
    const exists = await pool.query(
      `SELECT 1 FROM reference_records WHERE id = $1 AND category = $2`,
      [recordId, category],
    )
    if (!exists.rows.length) fail('reference_record_not_found', 404)
  }
  const search = parseReferenceChangeLogSearch(input.search)
  const parsedCursor = parseReferenceChangeLogCursor(input.afterCreatedAt, input.afterId)
  if (parsedCursor.error) fail(parsedCursor.error, 400)
  const values: unknown[] = [category, REFERENCE_CHANGE_ACTIONS]
  let whereSql = `a.entity_type = 'reference_record'
        AND r.category = $1
        AND a.action = ANY($2::text[])`
  if (recordId) {
    values.push(recordId)
    whereSql += `\n        AND a.entity_id = $${values.length}`
  } else if (search) {
    if (UUID_RE.test(search)) {
      values.push(search)
      whereSql += `\n        AND a.entity_id = $${values.length}`
    } else {
      values.push(`%${search}%`)
      whereSql += `\n        AND COALESCE(r.business_id, '') ILIKE $${values.length}`
    }
  }
  const keyed = withListKeyset({
    whereSql: `\n        AND ${whereSql}`,
    values,
    cursor: parsedCursor.cursor ?? null,
    timeSql: 'a.created_at',
    idSql: 'a.id',
  })
  const result = await pool.query<ReferenceChangeLogRow>(
    `SELECT a.id,
            a.action,
            a.acting_as_role,
            a.before_value,
            a.after_value,
            a.created_at,
            ${timestamptzCursorSql('a.created_at')} AS created_at_cursor,
            u.name AS actor_name,
            u.feishu_union_id AS actor_union_id,
            r.business_id,
            r.id::text AS record_id,
            (r.deleted_at IS NOT NULL) AS record_deleted
       FROM audit_logs a
       JOIN reference_records r ON r.id = a.entity_id
       LEFT JOIN users u ON u.id = a.actor_id
      WHERE TRUE${keyed.listWhere}
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT $${keyed.listValues.length + 1}`,
    [...keyed.listValues, pageSize + 1],
  )
  const hasMore = result.rows.length > pageSize
  const rows = hasMore ? result.rows.slice(0, pageSize) : result.rows
  const last = rows[rows.length - 1]
  return {
    records: rows.map(publicReferenceChangeLog),
    nextCursor: hasMore && last
      ? { afterCreatedAt: last.created_at_cursor, afterId: last.id }
      : null,
  }
}
