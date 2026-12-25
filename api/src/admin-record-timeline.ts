import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { jobTypeLabel } from '../../shared/job-labels.js'
import {
  APPROVAL_TYPE_LABELS,
  COMMENT_TYPE_LABELS,
  JOB_STATUS_LABELS,
  NOTIFICATION_TYPE_LABELS,
  SYNC_STATUS_LABELS,
  SYNC_TYPE_LABELS,
  TIMELINE_KIND_LABELS,
} from '../../shared/operations-log-labels.js'
import { requireSuperAdmin, sendAdminAccessError } from './admin-access.js'
import {
  isAdminRecordKind,
  publicAdminRecord,
  resolveAdminRecord,
  type AdminRecordKind,
} from './admin-lookup.js'
import { operationLabel, operationStatusLabel } from './quote-operation-records.js'
import { canViewTestRecords } from './test-record-scope.js'
import { archiveTestRecordSql, unscopedNotificationAlertSql } from './test-record-bypass-sql.js'
import { adminJobRecordMatchSql, adminJobVisibleSql } from './test-record-admin-job-sql.js'
import { operationsSyncRecordMatchSql, operationsSyncRecordVisibleSql } from './test-record-operations-log-sql.js'

const TIMELINE_LIMIT = 200
const JOB_LIMIT = 50

const PRODUCTION_ACTION_LABELS: Record<string, string> = {
  'production_order.create': '创建生产单',
  'production_order.manual_create': '新建生产单',
  'production_order.assign': '指派跟单员',
  'production_order.update': '修改生产资料',
  'production_order.submit_cad': '提交CAD图',
  'production_order.confirm_cad': '确认CAD图',
  'production_order.confirm_supplier': '确认供应商',
  'production_order.submit_mold_photos': '提交模具影像',
  'production_order.confirm_mold_photos': '确认模具影像',
  'production_order.submit_sample_photos': '提交样品图',
  'production_order.confirm_sample': '业务确认样品',
  'production_order.confirm_remake': '确认重做',
  'production_order.confirm_remake:恢复返工': '恢复返工',
  'production_order.confirm_shipment': '确认发货',
  'production_order.confirm_return': '确认退货',
  'production_order.request_void': '发起作废',
  'production_order.void': '发起作废',
  'production_order.confirm_void': '确认作废',
  'production_order.request_pause': '发起暂停生产',
  'production_order.confirm_pause': '确认暂停生产',
  'production_order.request_resume': '发起启用生产',
  'production_order.confirm_resume': '确认启用生产',
  'production_order.withdraw_submission': '撤回提交',
}

type TimelineKind = keyof typeof TIMELINE_KIND_LABELS

type TimelineRow = {
  id: string
  kind: TimelineKind
  type: string
  title: string | null
  detail: string | null
  actor_name: string | null
  status: string | null
  created_at: Date
  download_id: string | null
}

function clip(value: string | null | undefined, max = 240) {
  const text = value?.trim() || ''
  if (!text) return null
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function publicTimelineEvent(row: TimelineRow) {
  const kindLabel = TIMELINE_KIND_LABELS[row.kind] ?? row.kind
  const typeLabel = row.kind === 'save' ? (PRODUCTION_ACTION_LABELS[row.type] ?? operationLabel(row.type))
    : row.kind === 'comment' ? (COMMENT_TYPE_LABELS[row.type] ?? row.type)
      : row.kind === 'approval' ? (APPROVAL_TYPE_LABELS[row.type] ?? PRODUCTION_ACTION_LABELS[row.type] ?? operationLabel(row.type))
        : row.kind === 'notification' ? (NOTIFICATION_TYPE_LABELS[row.type] ?? row.type)
          : row.kind === 'job' ? jobTypeLabel(row.type)
            : row.kind === 'sync' ? (SYNC_TYPE_LABELS[row.type] ?? row.type)
              : '合同导出'
  return {
    id: row.id,
    kind: row.kind,
    kindLabel,
    type: row.type,
    typeLabel,
    title: row.title?.trim() || typeLabel,
    detail: clip(row.detail),
    actorName: row.actor_name?.trim() || null,
    status: row.status,
    statusLabel: row.status
      ? (operationStatusLabel(row.status) ?? JOB_STATUS_LABELS[row.status] ?? SYNC_STATUS_LABELS[row.status] ?? row.status)
      : null,
    createdAt: row.created_at,
    downloadHref: row.download_id ? `/api/admin/exports/${encodeURIComponent(row.download_id)}/file` : null,
  }
}

function entityTypeFor(kind: AdminRecordKind) {
  if (kind === 'quote') return 'quote'
  if (kind === 'production') return 'production_order'
  if (kind === 'labor') return 'labor_fee_confirmation'
  return 'supplier_contract'
}

function syncTableFor(kind: AdminRecordKind) {
  if (kind === 'quote') return 'quotes'
  if (kind === 'production') return 'production_orders'
  if (kind === 'labor') return 'labor_fee_confirmations'
  return 'supplier_contracts'
}

async function loadTimeline(pool: Pool, kind: AdminRecordKind, record: { id: string; feishu_record_id: string | null }, unionId: string) {
  const localId = record.id
  const approvalActions = Object.keys(APPROVAL_TYPE_LABELS)
  const entityType = entityTypeFor(kind)
  const [saves, comments, approvals, notifications, jobs, syncs, exports] = await Promise.all([
    kind === 'quote'
      ? pool.query<TimelineRow>(
        `SELECT s.id, 'save'::text AS kind, s.action AS type, NULL::text AS title,
                ('第 ' || s.version::text || ' 版') AS detail, u.name AS actor_name,
                COALESCE(s.after_value->>'status', '') AS status, s.created_at, NULL::text AS download_id
         FROM quote_save_records s
         LEFT JOIN users u ON u.id = s.actor_id
         WHERE s.quote_id = $1
         ORDER BY s.created_at DESC, s.id DESC
         LIMIT $2`,
        [localId, TIMELINE_LIMIT],
      )
      : kind === 'production'
        ? pool.query<TimelineRow>(
          `SELECT a.id, 'save'::text AS kind, a.action AS type, NULL::text AS title,
                  left(COALESCE(NULLIF(a.after_value->>'reason', ''), NULLIF(a.after_value->>'workflowStatus', ''), NULLIF(a.after_value->>'workflow_status', '')), 240) AS detail,
                  COALESCE(u.name, a.acting_as_role) AS actor_name,
                  COALESCE(NULLIF(a.after_value->>'workflowStatus', ''), NULLIF(a.after_value->>'workflow_status', ''), NULLIF(a.after_value->>'status', ''), '') AS status,
                  a.created_at, NULL::text AS download_id
           FROM audit_logs a
           LEFT JOIN users u ON u.id = a.actor_id
           WHERE a.entity_id = $1
             AND a.entity_type = 'production_order'
           ORDER BY a.created_at DESC, a.id DESC
           LIMIT $2`,
          [localId, TIMELINE_LIMIT],
        )
        : kind === 'labor'
          ? pool.query<TimelineRow>(
            `SELECT s.id, 'save'::text AS kind, s.action AS type, NULL::text AS title,
                    ('第 ' || s.version::text || ' 版') AS detail, u.name AS actor_name,
                    COALESCE(s.after_value->>'status', '') AS status, s.created_at, NULL::text AS download_id
             FROM labor_save_records s
             LEFT JOIN users u ON u.id = s.actor_id
             WHERE s.labor_fee_confirmation_id = $1
             ORDER BY s.created_at DESC, s.id DESC
             LIMIT $2`,
            [localId, TIMELINE_LIMIT],
          )
          : pool.query<TimelineRow>(
            `SELECT s.id, 'save'::text AS kind, s.action AS type, NULL::text AS title,
                    ('第 ' || s.version::text || ' 版') AS detail, u.name AS actor_name,
                    COALESCE(s.after_value->>'status', '') AS status, s.created_at, NULL::text AS download_id
             FROM contract_save_records s
             LEFT JOIN users u ON u.id = s.actor_id
             WHERE s.supplier_contract_id = $1
             ORDER BY s.created_at DESC, s.id DESC
             LIMIT $2`,
            [localId, TIMELINE_LIMIT],
          ),
    kind === 'contract'
      ? Promise.resolve({ rows: [] as TimelineRow[] })
      : kind === 'production'
        ? pool.query<TimelineRow>(
          `SELECT c.id, 'comment'::text AS kind, COALESCE(c.comment_type, 'general') AS type,
                  left(c.body, 240) AS title,
                  CASE WHEN c.withdrawn_at IS NOT NULL THEN '已撤回' WHEN c.edited_at IS NOT NULL THEN '已修改' ELSE NULL END AS detail,
                  c.author_name AS actor_name, NULL::text AS status, c.created_at, NULL::text AS download_id
           FROM production_order_comments c
           WHERE c.production_order_id = $1
           ORDER BY c.created_at DESC, c.id DESC
           LIMIT $2`,
          [localId, TIMELINE_LIMIT],
        )
        : kind === 'quote'
          ? pool.query<TimelineRow>(
            `SELECT c.id, 'comment'::text AS kind, COALESCE(c.comment_type, 'general') AS type,
                    left(c.body, 240) AS title,
                    CASE WHEN c.withdrawn_at IS NOT NULL THEN '已撤回' WHEN c.edited_at IS NOT NULL THEN '已修改' ELSE NULL END AS detail,
                    c.author_name AS actor_name, NULL::text AS status, c.created_at, NULL::text AS download_id
             FROM quote_comments c
             WHERE c.quote_id = $1
             ORDER BY c.created_at DESC, c.id DESC
             LIMIT $2`,
            [localId, TIMELINE_LIMIT],
          )
          : pool.query<TimelineRow>(
            `SELECT c.id, 'comment'::text AS kind, COALESCE(c.comment_type, 'general') AS type,
                    left(c.body, 240) AS title,
                    CASE WHEN c.withdrawn_at IS NOT NULL THEN '已撤回' WHEN c.edited_at IS NOT NULL THEN '已修改' ELSE NULL END AS detail,
                    c.author_name AS actor_name, NULL::text AS status, c.created_at, NULL::text AS download_id
             FROM labor_comments c
             WHERE c.labor_fee_confirmation_id = $1
             ORDER BY c.created_at DESC, c.id DESC
             LIMIT $2`,
            [localId, TIMELINE_LIMIT],
          ),
    kind === 'production'
      ? Promise.resolve({ rows: [] as TimelineRow[] })
      : pool.query<TimelineRow>(
        `SELECT a.id, 'approval'::text AS kind, a.action AS type, NULL::text AS title,
                left(COALESCE(a.after_value->>'reason', ''), 240) AS detail,
                COALESCE(u.name, a.acting_as_role) AS actor_name,
                COALESCE(a.after_value->>'status', '') AS status, a.created_at, NULL::text AS download_id
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.actor_id
         WHERE a.entity_id = $1
           AND a.entity_type = $2
           AND a.action = ANY($3::text[])
         ORDER BY a.created_at DESC, a.id DESC
         LIMIT $4`,
        [localId, entityType, approvalActions, TIMELINE_LIMIT],
      ),
    pool.query<TimelineRow>(
      `SELECT n.id, 'notification'::text AS kind, n.notification_type AS type, n.title,
              left(n.body, 240) AS detail, u.name AS actor_name, NULL::text AS status,
              n.created_at, NULL::text AS download_id
       FROM notifications n
       LEFT JOIN users u ON u.feishu_union_id = n.recipient_union_id
       WHERE n.entity_id = $1 AND n.entity_type = $2
         AND NOT (${unscopedNotificationAlertSql('n')})
       ORDER BY n.created_at DESC, n.id DESC
       LIMIT $3`,
      [localId, entityType, TIMELINE_LIMIT],
    ),
    pool.query<TimelineRow>(
      `SELECT j.id, 'job'::text AS kind, j.job_type AS type, NULL::text AS title,
              left(COALESCE(j.last_error, ''), 240) AS detail, NULL::text AS actor_name,
              j.status, j.created_at, NULL::text AS download_id
       FROM jobs j
       WHERE ${adminJobRecordMatchSql('j', kind, '$1')}
         AND ${adminJobVisibleSql('j')}
       ORDER BY j.created_at DESC, j.id DESC
       LIMIT $2`,
      [localId, JOB_LIMIT],
    ),
    pool.query<TimelineRow>(
      `SELECT s.id, 'sync'::text AS kind, s.sync_type_id AS type, s.event_name AS title,
              left(COALESCE(s.last_error, ''), 240) AS detail, NULL::text AS actor_name,
              s.status, s.started_at AS created_at, NULL::text AS download_id
       FROM feishu_sync_records s
       WHERE s.local_table_name = $3
         AND ${operationsSyncRecordVisibleSql('s')}
         AND ${operationsSyncRecordMatchSql('s', kind, '$1')}
       ORDER BY s.started_at DESC, s.id DESC
       LIMIT $2`,
      [localId, TIMELINE_LIMIT, syncTableFor(kind)],
    ),
    kind === 'contract'
      ? pool.query<TimelineRow>(
        `SELECT e.id, 'export'::text AS kind, 'contract'::text AS type, e.file_name AS title,
                ('导出 ' || e.record_count::text || ' 条合同') AS detail, u.name AS actor_name,
                CASE WHEN e.file_asset_id IS NULL THEN 'missing' ELSE 'local' END AS status,
                e.exported_at AS created_at,
                CASE WHEN e.file_asset_id IS NULL THEN NULL ELSE e.id::text END AS download_id
         FROM contract_export_records e
         JOIN contract_export_items i ON i.export_id = e.id
         LEFT JOIN users u ON u.id = e.actor_id
         WHERE i.contract_id = $1
           AND ${canViewTestRecords(unionId) ? 'TRUE' : `NOT (${archiveTestRecordSql('e.id')})`}
         GROUP BY e.id, e.file_name, e.record_count, u.name, e.file_asset_id, e.exported_at
         ORDER BY e.exported_at DESC, e.id DESC
         LIMIT $2`,
        [localId, TIMELINE_LIMIT],
      )
      : Promise.resolve({ rows: [] as TimelineRow[] }),
  ])
  return [...saves.rows, ...comments.rows, ...approvals.rows, ...notifications.rows, ...jobs.rows, ...syncs.rows, ...exports.rows]
    .sort((left, right) => right.created_at.getTime() - left.created_at.getTime() || right.id.localeCompare(left.id))
    .slice(0, TIMELINE_LIMIT)
    .map(publicTimelineEvent)
}

export async function registerAdminRecordTimelineRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Params: { kind: string; id: string } }>('/api/admin/records/:kind/:id/timeline', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200) return sendAdminAccessError(request, reply, access.status)
    const kindRaw = String(request.params.kind ?? '').trim()
    if (!isAdminRecordKind(kindRaw)) return reply.code(400).send({ error: 'record_kind_invalid' })
    const id = String(request.params.id ?? '').trim()
    if (!id) return reply.code(400).send({ error: 'record_not_found' })
    try {
      const record = await resolveAdminRecord(pool!, kindRaw, id, access.session.unionId)
      if (!record) return reply.code(404).send({ error: 'record_not_found' })
      const events = await loadTimeline(pool!, kindRaw, record, access.session.unionId)
      if (!canViewTestRecords(access.session.unionId)
        && !await resolveAdminRecord(pool!, kindRaw, id, access.session.unionId)) {
        return reply.code(404).send({ error: 'record_not_found' })
      }
      return {
        record: publicAdminRecord(kindRaw, record),
        events,
      }
    } catch (error) {
      request.log.error({ err: error, kind: kindRaw, id }, 'Admin record timeline failed')
      return reply.code(500).send({ error: 'admin_timeline_unavailable', requestId: request.id })
    }
  })
}
