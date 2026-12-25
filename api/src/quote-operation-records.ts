import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { LEGACY_QUOTE_IMPORT_ACTION } from '../../shared/legacy-quote.js'
import { getSessionUser } from './feishu-auth.js'
import { getQuoteScope, quoteBelongsToScope } from './quote-access.js'
import { getQuoteByIdOrFeishu } from './quote-store.js'

type OperationRow = {
  id: string
  kind: 'create' | 'approval' | 'save' | 'maintenance'
  action: string
  actor_name: string | null
  actor_union_id: string | null
  before_value: Record<string, unknown> | null
  after_value: Record<string, unknown> | null
  created_at: Date
  total_count?: number | string
}

export const OPERATION_RECORD_PAGE_SIZE = 20
const MAX_OPERATION_RECORD_PAGE_SIZE = 50

export function parseOperationRecordView(value?: string) {
  return value === 'summary' ? 'summary' : 'page'
}

export function parseOperationRecordPagination(pageValue?: string, pageSizeValue?: string) {
  const page = parseBoundedPositiveInt(pageValue, 1, 10000)
  const pageSize = parseBoundedPositiveInt(pageSizeValue, OPERATION_RECORD_PAGE_SIZE, MAX_OPERATION_RECORD_PAGE_SIZE)
  return { page, pageSize, offset: (page - 1) * pageSize }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function parseOperationRecordCursor(afterCreatedAt?: string, afterId?: string) {
  if (!afterCreatedAt && !afterId) return null
  if (!afterCreatedAt || !afterId) return null
  const parsed = Date.parse(afterCreatedAt)
  if (!Number.isFinite(parsed) || !UUID_RE.test(afterId)) return null
  return { afterCreatedAt: new Date(parsed).toISOString(), afterId }
}

export function sliceOperationRecordPage<T extends { id: string; created_at: Date | string }>(
  rows: T[],
  pageSize: number,
  summary: boolean,
) {
  if (summary) return { rows, nextCursor: null as { afterCreatedAt: string; afterId: string } | null }
  const hasMore = rows.length > pageSize
  const pageRows = hasMore ? rows.slice(0, pageSize) : rows
  const last = pageRows[pageRows.length - 1]
  return {
    rows: pageRows,
    nextCursor: hasMore && last
      ? { afterCreatedAt: new Date(last.created_at).toISOString(), afterId: last.id }
      : null,
  }
}

function parseBoundedPositiveInt(value: string | undefined, fallback: number, maximum: number) {
  if (!value) return fallback
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(parsed, maximum) : fallback
}

export const QUOTE_OPERATION_AUDIT_ACTIONS = [
  'quote.create',
  LEGACY_QUOTE_IMPORT_ACTION,
  'quote.submit_review',
  'quote.urgent',
  'quote.approve',
  'quote.return',
  'quote.transfer',
  'quote.silver_price.backfill',
] as const

const CREATE_OPERATION_ACTIONS = new Set([
  'quote.create',
  'quote.create.save',
  'quote.copy',
  'quote.copy.save',
  LEGACY_QUOTE_IMPORT_ACTION,
  'labor.create',
  'labor.design_dev_order.create',
  'production_order.create',
  'production_order.manual_create',
  'production_order.create_manual',
  'supplier_contract.create',
])

const PRODUCTION_SAVE_ACTIONS = new Set([
  'quote.product.update',
  'quote.product.save',
  'quote.detail.save',
  'quote.images.update',
  'quote.images.save',
  'quote.pricing.save',
  'quote.sync.apply',
  'labor.fields.batch_save',
  'labor.fields.save',
  'labor.detail.save',
  'labor.related_quote.link',
  'labor.increase_labor',
  'labor.local_entry.delete',
  'production_order.fields.save',
  'production_order.save_assignment_draft',
  'production_order.save_handler',
  'production_order.save_supplier_draft',
  'contract.fields.save',
  'contract.export',
  'contract.export.save',
  'supplier_contract.update',
  'quote.export',
  'labor.reader_export',
])

const MAINTENANCE_ACTIONS = new Set([
  'ops.production_workspace.clear',
  'local_labor.merge',
  'quote.salesperson.reassign',
  'quote.scope.correct',
  'quote.assignment_scope.correct',
  'quote.detail.auto_repair',
  'quote.detail.reference.restore',
  'quote.silver_price.backfill',
  'quote.status.sync',
  'quote.sync.repair_create_enqueue',
  'labor.requirements.restore',
  'labor.legacy_product_backfill',
  'labor.legacy_final_price.restore',
  'contract.legacy_approval_repair',
  'contract.legacy_backfill',
  'production_order.assignment_time_backfill',
  'production_order.restore_automatic_reminder',
  'ops.record.test_scope',
  'ops.contract.clear_unassigned',
])

const actionLabels: Record<string, string> = {
  'quote.submit_review': '提交报价审核',
  'quote.urgent': '报价加急',
  'quote.approve': '报价审核通过',
  'quote.return': '报价退回业务',
  'quote.transfer': '报价转交报价员',
  'quote.salesperson.reassign': '转交报价业务员',
  'quote.scope.correct': '更正报价范围',
  'quote.assignment_scope.correct': '转交业务员并更正报价范围',
  'quote.create': '创建报价',
  'quote.create.save': '创建报价',
  [LEGACY_QUOTE_IMPORT_ACTION]: '历史记录导入',
  'quote.copy': '复制报价',
  'quote.copy.save': '复制报价',
  'quote.description.save': '保存产品描述',
  'quote.product.save': '保存产品信息',
  'quote.images.update': '更新产品图片',
  'quote.images.save': '保存产品图片',
  'quote.pricing.save': '保存报价计价信息',
  'quote.detail.save': '保存报价明细',
  'quote.silver_price.backfill': '更正历史报价银价',
  'quote.product.update': '更新报价产品资料',
  'quote.detail.auto_repair': '自动修复报价明细',
  'quote.detail.reference.restore': '恢复报价明细参考关联',
  'quote.status.sync': '同步报价状态',
  'quote.sync.repair_create_enqueue': '修复报价同步任务',
  'quote.sync.apply': '同步报价',
  'quote.cost.reconcile': '按明细重算采购成本',
  'quote.submit_review.save': '提交报价审核并留档',
  'quote.approve.save': '报价审核通过并留档',
  'quote.return.save': '报价退回业务并留档',
  'quote.transfer.save': '报价转交报价员并留档',
  'quote.export': '导出报价',
  'labor.create': '创建工费确认记录',
  'labor.fields.save': '保存工费审核记录',
  'labor.fields.batch_save': '批量保存工费审核记录',
  'labor.detail.save': '保存工费明细',
  'labor.submit_review': '提交工费审核',
  'labor.urgent': '工费加急',
  'labor.withdraw_review': '撤回工费审核',
  'labor.withdraw_approval': '撤回工费审核通过',
  'labor.approve': '工费审核通过',
  'labor.return': '工费退回报价',
  'labor.return_to_follower': '工费退回跟单',
  'labor.update_labor': '更新工费',
  'labor.increase_labor': '涨价工费',
  'labor.local_entry.delete': '删除设计开发工费单',
  'labor.design_dev_order.create': '创建设计开发工费单',
  'labor.related_quote.link': '关联报价',
  'labor.requirements.restore': '恢复生产要求',
  'labor.legacy_product_backfill': '补齐历史工费产品资料',
  'labor.legacy_final_price.restore': '修正旧确认工费最终价格',
  'local_labor.merge': '合并本地工费链',
  'labor.history_repair.update_labor': '修正工费历史状态',
  'production_quote.history_repair.update_labor': '修正报价历史状态',
  'supplier_contract.history_repair.update_labor': '修正合同历史状态',
  'contract.history_repair.update_labor': '修正合同历史状态',
  'production_order.history_repair.update_labor': '修正生产流程历史状态',
  'labor.submit_review.save': '提交工费审核并留档',
  'labor.withdraw_review.save': '撤回工费审核并留档',
  'labor.withdraw_approval.save': '撤回工费审核通过并留档',
  'labor.approve.save': '工费审核通过并留档',
  'labor.return.save': '工费退回报价并留档',
  'labor.return_to_follower.save': '工费退回跟单并留档',
  'labor.update_labor.save': '更新工费并留档',
  'labor.reader_export': '导出工费审核记录',
  'production_order.create': '创建生产单',
  'production_order.manual_create': '创建生产单',
  'production_order.create_manual': '创建生产单',
  'production_order.assignment_time_backfill': '补录业务指派跟单时间',
  'production_order.confirm_order': '业务指派跟单',
  'production_order.submit_cad': '跟单提交CAD图',
  'production_order.confirm_cad': '业务确认CAD图',
  'production_order.confirm_supplier': '跟单确认供应商',
  'production_order.fields.save': '保存生产资料',
  'production_order.save_assignment_draft': '保存业务资料',
  'production_order.save_handler': '修改跟单员',
  'production_order.save_supplier_draft': '保存供应商资料',
  'production_order.confirm_mold': '业务确认版种影像',
  'production_order.submit_mold_photos': '提交版种影像',
  'production_order.submit_sample_photos': '跟单提交样品/大货影像',
  'production_order.confirm_sample': '业务确认样品/大货',
  'production_order.confirm_remake': '跟单确认是否重做',
  'production_order.confirm_remake:恢复返工': '恢复返工',
  'production_order.void': '申请作废',
  'production_order.confirm_void': '确认作废',
  'production_order.resubmit': '作废单再次提交',
  'production_order.mark_shipped': '确认发货',
  'production_order.withdraw_submission': '撤回提交',
  'production_order.return_to_step': '退回前置节点',
  'production_order.restore_automatic_reminder': '恢复生产单自动提醒',
  'supplier_contract.create': '创建供应商合同',
  'supplier_contract.update': '更新供应商合同',
  'contract.fields.save': '保存供应商合同资料',
  'contract.legacy_approval_repair': '补建历史供应商合同',
  'contract.legacy_backfill': '补建历史供应商合同',
  'contract.export': '导出供应商合同',
  'contract.export.save': '导出供应商合同并留档',
  'contract.return_modification': '合同退回修改',
  'contract.update_labor': '发起更新工费',
  'ops.production_workspace.clear': '清理生产工作台',
  'ops.record.test_scope': '标记测试记录范围',
  'ops.contract.clear_unassigned': '清理未分配采购员合同',
}

export const WORKFLOW_SAVE_ACTIONS = ['quote.submit_review.save', 'quote.approve.save', 'quote.return.save', 'quote.transfer.save'] as const
export const LABOR_WORKFLOW_SAVE_ACTIONS = [
  'labor.submit_review.save',
  'labor.withdraw_review.save',
  'labor.withdraw_approval.save',
  'labor.approve.save',
  'labor.return.save',
  'labor.return_to_follower.save',
  'labor.update_labor.save',
] as const
export const MERGED_SAVE_ACTIONS = [...WORKFLOW_SAVE_ACTIONS, 'quote.create.save', ...LABOR_WORKFLOW_SAVE_ACTIONS, 'labor.fields.save', 'contract.export.save'] as const

export function isWorkflowSaveAction(action: string) {
  return (WORKFLOW_SAVE_ACTIONS as readonly string[]).includes(action)
}

export function isMergedSaveAction(action: string) {
  return (MERGED_SAVE_ACTIONS as readonly string[]).includes(action)
}

const statusLabels: Record<string, string> = {
  business_confirmation: '报价待业务确认',
  quote_review: '报价审核',
  approved: '报价审核通过',
  returned: '报价退回业务',
  '业务确认': '业务确认',
  '报价审核': '报价审核',
  '审核通过': '审核通过',
  '退回业务': '退回业务',
  报价处理: '报价处理',
  老板审核: '老板审核',
  退回报价: '退回报价',
  退回跟单: '退回跟单',
}

function text(value: unknown) {
  return typeof value === 'string' ? value : null
}

export function operationStatusLabel(value: unknown) {
  const raw = text(value)
  return raw ? statusLabels[raw] ?? raw : null
}

export function operationLabel(action: string) {
  const label = actionLabels[action]
  if (!label) throw new Error(`操作记录未登记业务动作：${action}`)
  return label
}

export function operationKind(action: string): OperationRow['kind'] {
  if (!actionLabels[action]) throw new Error(`操作记录未登记业务动作：${action}`)
  if (MAINTENANCE_ACTIONS.has(action) || action.includes('.history_repair.')) return 'maintenance'
  if (CREATE_OPERATION_ACTIONS.has(action)) return 'create'
  if (PRODUCTION_SAVE_ACTIONS.has(action)) return 'save'
  if (action.endsWith('.save')) return 'save'
  return 'approval'
}

export function operationStatusChange(before: unknown, after: unknown) {
  const beforeStatus = operationStatusLabel(before)
  const afterStatus = operationStatusLabel(after)
  if (!beforeStatus || !afterStatus || beforeStatus === afterStatus) return { beforeStatus: null, afterStatus: null }
  return { beforeStatus, afterStatus }
}

function operationReason(action: string, value: unknown) {
  const reason = text(value)
  if (action === 'ops.production_workspace.clear' && reason === 'user_confirmed_workbench_clear') {
    return '历史生产单已从工作台清理，保留审计记录。'
  }
  return reason
}

export function publicOperationRecordId(value: unknown) {
  const raw = text(value)?.trim()
  if (!raw || UUID_RE.test(raw)) return null
  return raw
}

export function operationSourceQuoteId(afterValue: Record<string, unknown> | null | undefined) {
  const raw = text(afterValue?.sourceQuoteId)?.trim()
  return raw && UUID_RE.test(raw) ? raw : null
}

export function operationSourceRecordId(afterValue: Record<string, unknown> | null | undefined) {
  return publicOperationRecordId(afterValue?.sourceFeishuRecordId)
    ?? publicOperationRecordId(afterValue?.sourceRecordId)
    ?? publicOperationRecordId(afterValue?.sourceQuoteId)
}

export function mapOperationRecord(row: {
  id: string
  kind?: OperationRow['kind']
  action: string
  actor_name: string | null
  actor_union_id: string | null
  before_value: Record<string, unknown> | null
  after_value: Record<string, unknown> | null
  created_at: Date | string
}) {
  const derivedKind = operationKind(row.action)
  const beforeStatus = row.before_value?.status
  const afterStatus = row.after_value?.status
  const issued = row.action === 'contract.export' && afterStatus === '已下发' && (beforeStatus === '未下发' || beforeStatus === '已变更')
  return {
    id: row.id,
    kind: derivedKind === 'maintenance' ? 'maintenance' : row.kind ?? derivedKind,
    action: row.action,
    label: issued ? '下发供应商（导出文件）' : operationLabel(row.action),
    actorName: row.actor_name ?? '系统',
    actorUnionId: row.actor_union_id,
    ...operationStatusChange(beforeStatus, afterStatus),
    reason: operationReason(row.action, row.after_value?.reason),
    sourceRecordId: operationSourceRecordId(row.after_value),
    createdAt: row.created_at,
  }
}

export async function mapOperationRecords(
  pool: Pool,
  rows: Array<Parameters<typeof mapOperationRecord>[0]>,
) {
  const mapped = rows.map(mapOperationRecord)
  const missingIds = [...new Set(rows.flatMap((row, index) => {
    if (mapped[index]?.sourceRecordId) return []
    const quoteId = operationSourceQuoteId(row.after_value)
    return quoteId ? [quoteId] : []
  }))]
  if (!missingIds.length) return mapped
  const result = await pool.query<{ id: string; feishu_record_id: string | null }>(
    'SELECT id::text AS id, feishu_record_id FROM quotes WHERE id = ANY($1::uuid[]) AND feishu_record_id IS NOT NULL',
    [missingIds],
  )
  const byId = new Map(result.rows.map((row) => [row.id, row.feishu_record_id]))
  return mapped.map((record, index) => {
    if (record.sourceRecordId) return record
    const quoteId = operationSourceQuoteId(rows[index]?.after_value)
    const sourceRecordId = quoteId ? byId.get(quoteId) ?? null : null
    return sourceRecordId ? { ...record, sourceRecordId } : record
  })
}

export async function registerQuoteOperationRecordRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Params: { recordId: string }; Querystring: { page?: string; pageSize?: string; view?: string; afterCreatedAt?: string; afterId?: string } }>('/api/quotes/:recordId/operation-records', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const quote = await getQuoteByIdOrFeishu(pool, request.params.recordId)
    if (!quote) return reply.code(404).send({ error: 'quote_not_found' })
    const scope = await getQuoteScope(pool, session)
    if (!await quoteBelongsToScope(pool, scope, quote)) return reply.code(404).send({ error: 'quote_not_found' })
    const pagination = parseOperationRecordPagination(request.query.page, request.query.pageSize)
    const view = parseOperationRecordView(request.query.view)
    const cursor = view === 'summary' ? null : parseOperationRecordCursor(request.query.afterCreatedAt, request.query.afterId)
    const result = await pool.query<OperationRow>(
      `WITH operation_records AS (
         SELECT a.id, CASE WHEN a.action IN ('quote.create', 'quote.legacy_import') THEN 'create'::text ELSE 'approval'::text END AS kind, a.action, u.name AS actor_name, u.feishu_union_id AS actor_union_id,
              a.before_value, a.after_value, a.created_at
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.actor_id
         WHERE a.entity_type = 'quote' AND a.entity_id = $1
           AND a.action = ANY($2::text[])
         UNION ALL
         SELECT s.id, 'save'::text AS kind, s.action, u.name AS actor_name, u.feishu_union_id AS actor_union_id,
              s.before_value, s.after_value, s.created_at
         FROM quote_save_records s
         LEFT JOIN users u ON u.id = s.actor_id
       WHERE s.quote_id = $1
           AND NOT (s.action = ANY($3::text[]))
       ), ranked_records AS (
         SELECT operation_records.*, COUNT(*) OVER()::int AS total_count,
                ROW_NUMBER() OVER (ORDER BY created_at ASC, id ASC) AS ascending_position,
                ROW_NUMBER() OVER (ORDER BY created_at DESC, id DESC) AS descending_position
         FROM operation_records
       )
       SELECT ranked_records.*
       FROM ranked_records
       WHERE ($4::text <> 'summary' OR ascending_position <= 2 OR descending_position <= 2)
         AND ($6::timestamptz IS NULL OR (created_at, id) > ($6::timestamptz, $7::uuid))
       ORDER BY created_at ASC, id ASC
       LIMIT $5`,
      [quote.id, [...QUOTE_OPERATION_AUDIT_ACTIONS], [...MERGED_SAVE_ACTIONS], view, view === 'summary' ? 4 : pagination.pageSize + 1, cursor?.afterCreatedAt ?? null, cursor?.afterId ?? null],
    )
    let total = Number(result.rows[0]?.total_count ?? 0)
    if (result.rows.length === 0) {
      const count = await pool.query<{ total_count: number | string }>(
        `WITH operation_records AS (
           SELECT a.id
           FROM audit_logs a
           WHERE a.entity_type = 'quote' AND a.entity_id = $1
             AND a.action = ANY($2::text[])
           UNION ALL
           SELECT s.id
           FROM quote_save_records s
           WHERE s.quote_id = $1
             AND NOT (s.action = ANY($3::text[]))
         )
         SELECT COUNT(*)::int AS total_count FROM operation_records`,
        [quote.id, [...QUOTE_OPERATION_AUDIT_ACTIONS], [...MERGED_SAVE_ACTIONS]],
      )
      total = Number(count.rows[0]?.total_count ?? 0)
    }
    const page = sliceOperationRecordPage(result.rows, view === 'summary' ? 4 : pagination.pageSize, view === 'summary')
    return {
      records: await mapOperationRecords(pool, page.rows),
      total,
      page: view === 'summary' || !cursor ? 1 : pagination.page,
      pageSize: view === 'summary' ? 4 : pagination.pageSize,
      nextCursor: page.nextCursor,
    }
  })
}
