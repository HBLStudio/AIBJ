import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { publicRecordLabel } from '../../shared/job-labels.js'
import {
  APPROVAL_TYPE_LABELS,
  OPERATIONS_LOG_CATEGORIES,
  QUOTE_STATUS_LABELS,
  SYNC_STATUS_LABELS,
  isOperationsLogCategory,
  operationsLogCategoryName,
  operationsLogTypeLabel,
  operationsLogTypes,
  type OperationsLogCategory,
} from '../../shared/operations-log-labels.js'
import { escapeLike, parseLimit, parsePage, requireSuperAdmin, sendAdminAccessError } from './admin-access.js'
import { archiveTestRecordSql, notificationTestRecordSql, unscopedNotificationAlertSql } from './test-record-bypass-sql.js'
import { testRecordListSql } from './test-record-scope.js'
import { operationsSyncRecordVisibleSql } from './test-record-operations-log-sql.js'

type LogItemRow = {
  id: string
  type: string
  title: string | null
  detail: string | null
  actor_name: string | null
  record_id: string | null
  entity_kind: string | null
  status: string | null
  created_at: Date
  total: string
}

function recordHref(kind: string | null, recordId: string | null) {
  const id = publicRecordLabel(recordId)
  if (!id) return null
  if (kind === 'labor') return `/labor-fee/${encodeURIComponent(id)}`
  if (kind === 'contract') return `/supplier-contracts/${encodeURIComponent(id)}`
  if (kind === 'quote') return `/quotes/${encodeURIComponent(id)}`
  return null
}

function publicLogItem(category: OperationsLogCategory, row: LogItemRow) {
  const recordId = publicRecordLabel(row.record_id)
  return {
    id: row.id,
    category,
    categoryLabel: operationsLogCategoryName(category),
    type: row.type,
    typeLabel: operationsLogTypeLabel(category, row.type),
    title: row.title?.trim() || operationsLogTypeLabel(category, row.type),
    detail: row.detail?.trim() || null,
    actorName: row.actor_name?.trim() || null,
    recordId,
    href: recordHref(row.entity_kind, recordId),
    status: row.status,
    statusLabel: row.status ? (QUOTE_STATUS_LABELS[row.status] ?? SYNC_STATUS_LABELS[row.status] ?? row.status) : null,
    createdAt: row.created_at,
  }
}

async function queryLogPage(
  pool: Pool,
  sql: string,
  values: unknown[],
  pageSize: number,
  requestedPage: number,
) {
  const counted = await pool.query<LogItemRow>(sql, values)
  const total = Number(counted.rows[0]?.total ?? 0)
  const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize) || 1))
  const offset = (page - 1) * pageSize
  const paged = counted.rows.length <= pageSize && page === 1
    ? counted
    : await pool.query<LogItemRow>(`${sql} OFFSET $${values.length + 1}`, [...values, offset])
  return { total, page, pageSize, rows: paged.rows }
}

function likeParam(query: string) {
  return query ? `%${escapeLike(query)}%` : null
}

export async function registerAdminLogsRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Querystring: { category?: string; type?: string; q?: string; page?: string; limit?: string } }>('/api/admin/logs', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200) return sendAdminAccessError(request, reply, access.status)
    const categoryRaw = String(request.query.category ?? 'notification').trim()
    if (!isOperationsLogCategory(categoryRaw)) return reply.code(400).send({ error: 'log_category_invalid' })
    const category = categoryRaw
    const type = String(request.query.type ?? '').trim() || null
    const query = String(request.query.q ?? '').trim()
    const like = likeParam(query)
    const pageSize = parseLimit(request.query.limit, 50)
    const requestedPage = parsePage(request.query.page)
    try {
      const result = await loadLogs(pool!, category, type, like, pageSize, requestedPage)
      return {
        category,
        categories: OPERATIONS_LOG_CATEGORIES,
        types: operationsLogTypes(category),
        total: result.total,
        page: result.page,
        pageSize: result.pageSize,
        items: result.rows.map((row) => publicLogItem(category, row)),
      }
    } catch (error) {
      request.log.error({ err: error, category }, 'Admin log query failed')
      return reply.code(500).send({ error: 'admin_logs_unavailable', requestId: request.id })
    }
  })
}

async function loadLogs(
  pool: Pool,
  category: OperationsLogCategory,
  type: string | null,
  like: string | null,
  pageSize: number,
  requestedPage: number,
) {
  if (category === 'notification') {
    return queryLogPage(pool, `
      SELECT n.id, n.notification_type AS type, n.title,
             left(n.body, 240) AS detail, u.name AS actor_name,
             COALESCE(q.feishu_record_id, l.feishu_record_id) AS record_id,
             CASE WHEN q.id IS NOT NULL THEN 'quote' WHEN l.id IS NOT NULL THEN 'labor' ELSE n.entity_type END AS entity_kind,
             NULL::text AS status, n.created_at, count(*) OVER()::text AS total
      FROM notifications n
      LEFT JOIN users u ON u.feishu_union_id = n.recipient_union_id
      LEFT JOIN quotes q ON n.entity_type = 'quote' AND q.id = n.entity_id
      LEFT JOIN labor_fee_confirmations l ON n.entity_type = 'labor_fee_confirmation' AND l.id = n.entity_id
      WHERE NOT (${notificationTestRecordSql('n.entity_type', 'n.entity_id')})
        AND NOT (${unscopedNotificationAlertSql('n')})
        AND ($1::text IS NULL OR n.notification_type = $1)
        AND ($2::text IS NULL OR n.title ILIKE $2 ESCAPE '\\' OR n.body ILIKE $2 ESCAPE '\\'
             OR u.name ILIKE $2 ESCAPE '\\' OR q.feishu_record_id ILIKE $2 ESCAPE '\\' OR l.feishu_record_id ILIKE $2 ESCAPE '\\')
      ORDER BY n.created_at DESC, n.id DESC
      LIMIT $3`, [type, like, pageSize], pageSize, requestedPage)
  }
  if (category === 'comment') {
    return queryLogPage(pool, `
      SELECT items.id, items.type, items.title, items.detail, items.actor_name, items.record_id, items.entity_kind,
             NULL::text AS status, items.created_at, count(*) OVER()::text AS total
      FROM (
        SELECT c.id, COALESCE(c.comment_type, 'general') AS type, left(c.body, 200) AS title,
               NULL::text AS detail, c.author_name AS actor_name, q.feishu_record_id AS record_id,
               'quote'::text AS entity_kind, c.created_at
        FROM quote_comments c
        JOIN quotes q ON q.id = c.quote_id
        WHERE ${testRecordListSql('q')}
          AND ($1::text IS NULL OR COALESCE(c.comment_type, 'general') = $1)
          AND ($2::text IS NULL OR c.body ILIKE $2 ESCAPE '\\' OR c.author_name ILIKE $2 ESCAPE '\\' OR q.feishu_record_id ILIKE $2 ESCAPE '\\')
        UNION ALL
        SELECT c.id, c.comment_type AS type, left(c.body, 200) AS title,
               NULL::text AS detail, c.author_name AS actor_name, l.feishu_record_id AS record_id,
               'labor'::text AS entity_kind, c.created_at
        FROM labor_comments c
        JOIN labor_fee_confirmations l ON l.id = c.labor_fee_confirmation_id
        JOIN production_quotes pq ON pq.id = l.production_quote_id
        WHERE ${testRecordListSql('pq')}
          AND ($1::text IS NULL OR c.comment_type = $1)
          AND ($2::text IS NULL OR c.body ILIKE $2 ESCAPE '\\' OR c.author_name ILIKE $2 ESCAPE '\\' OR l.feishu_record_id ILIKE $2 ESCAPE '\\')
      ) items
      ORDER BY items.created_at DESC, items.id DESC
      LIMIT $3`, [type, like, pageSize], pageSize, requestedPage)
  }
  if (category === 'approval') {
    const actions = type ? [type] : Object.keys(APPROVAL_TYPE_LABELS)
    return queryLogPage(pool, `
      SELECT a.id, a.action AS type,
             COALESCE(q.feishu_record_id, l.feishu_record_id, a.entity_id::text) AS title,
             left(COALESCE(a.after_value->>'reason', ''), 240) AS detail,
             COALESCE(u.name, a.acting_as_role) AS actor_name,
             COALESCE(q.feishu_record_id, l.feishu_record_id) AS record_id,
             CASE WHEN q.id IS NOT NULL THEN 'quote' WHEN l.id IS NOT NULL THEN 'labor' ELSE a.entity_type END AS entity_kind,
             COALESCE(a.after_value->>'status', '') AS status, a.created_at, count(*) OVER()::text AS total
      FROM audit_logs a
      LEFT JOIN users u ON u.id = a.actor_id
      LEFT JOIN quotes q ON a.entity_type = 'quote' AND q.id = a.entity_id
      LEFT JOIN labor_fee_confirmations l ON a.entity_type = 'labor_fee_confirmation' AND l.id = a.entity_id
      LEFT JOIN production_quotes pq ON pq.id = l.production_quote_id
      WHERE a.action = ANY($1::text[])
        AND ((q.id IS NOT NULL AND ${testRecordListSql('q')})
          OR (pq.id IS NOT NULL AND ${testRecordListSql('pq')}))
        AND ($2::text IS NULL OR u.name ILIKE $2 ESCAPE '\\' OR q.feishu_record_id ILIKE $2 ESCAPE '\\'
             OR l.feishu_record_id ILIKE $2 ESCAPE '\\' OR a.after_value->>'reason' ILIKE $2 ESCAPE '\\')
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT $3`, [actions, like, pageSize], pageSize, requestedPage)
  }
  if (category === 'export') {
    return queryLogPage(pool, `
      SELECT e.id, 'contract'::text AS type, e.file_name AS title,
             ('导出 ' || e.record_count::text || ' 条合同') AS detail,
             u.name AS actor_name, NULL::text AS record_id, 'contract'::text AS entity_kind,
             NULL::text AS status, e.exported_at AS created_at, count(*) OVER()::text AS total
      FROM contract_export_records e
      LEFT JOIN users u ON u.id = e.actor_id
      WHERE NOT (${archiveTestRecordSql('e.id')})
        AND ($1::text IS NULL OR $1 = 'contract')
        AND ($2::text IS NULL OR e.file_name ILIKE $2 ESCAPE '\\' OR u.name ILIKE $2 ESCAPE '\\')
      ORDER BY e.exported_at DESC, e.id DESC
      LIMIT $3`, [type, like, pageSize], pageSize, requestedPage)
  }
  return queryLogPage(pool, `
    SELECT s.id, s.sync_type_id AS type, s.event_name AS title,
           left(COALESCE(s.last_error, ''), 240) AS detail, NULL::text AS actor_name,
           COALESCE(s.feishu_record_id, s.record_id) AS record_id,
           CASE WHEN s.local_table_name = 'labor_fee_confirmations' THEN 'labor'
                WHEN s.local_table_name = 'quotes' THEN 'quote'
                ELSE s.local_table_name END AS entity_kind,
           s.status, s.started_at AS created_at, count(*) OVER()::text AS total
    FROM feishu_sync_records s
    WHERE (${operationsSyncRecordVisibleSql('s')})
      AND ($1::text IS NULL OR s.sync_type_id = $1)
      AND ($2::text IS NULL OR s.event_name ILIKE $2 ESCAPE '\\' OR s.feishu_record_id ILIKE $2 ESCAPE '\\'
           OR s.record_id ILIKE $2 ESCAPE '\\' OR s.last_error ILIKE $2 ESCAPE '\\')
    ORDER BY s.started_at DESC, s.id DESC
    LIMIT $3`, [type, like, pageSize], pageSize, requestedPage)
}
