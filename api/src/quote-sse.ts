import type { Pool } from 'pg'
import { quoteCanCopy, quoteCanDelete, quoteCanEditForListReview, quoteBelongsToScope, type QuoteScope } from './quote-access.js'
import { getQuoteByIdOrFeishu, quoteRowFromDb } from './quote-store.js'
import type { QuoteEvent } from './quote-events.js'
import { quoteHasProductionOrderSql, quoteOrderStatusSql } from './related-order-status.js'
import { isTestRecord } from '../../shared/test-records.js'
import { testRecordScopeError } from './test-record-scope.js'

type QuoteSseDbRow = {
  id: string
  owner_id?: string | null
  feishu_record_id: string | null
  status: string
  payload: unknown
  updated_at: Date
  created_at?: Date
  final_amount?: string | number | null
  deleted_at?: Date | string | null
  salesperson_union_id?: string | null
  salesperson_user_name?: string | null
  salesperson_avatar_url?: string | null
  quoter_union_id?: string | null
  quoter_user_name?: string | null
  quoter_avatar_url?: string | null
}

type QuoteSseExtras = {
  calculation_inputs?: unknown
  calculation_result?: string | number | null
  approved_at?: Date | string | number | null
  approved_by_name?: string | null
  approved_by_union_id?: string | null
  approved_by_avatar_url?: string | null
  submit_review_at?: Date | string | number | null
  submitted_by_name?: string | null
  submitted_by_union_id?: string | null
  submitted_by_avatar_url?: string | null
  returned_at?: Date | string | number | null
  returned_by_name?: string | null
  returned_by_union_id?: string | null
  returned_by_avatar_url?: string | null
  recognition_viewed_at?: Date | string | number | null
  order_status?: string | null
  has_production_order?: boolean
  can_edit_for_workflow?: boolean
}

export type QuoteSsePayload = {
  recordId: string
  localId: string
  tableId: string
  action: string
  quote?: ReturnType<typeof quoteRowFromDb> & { canCopy: boolean; canDelete: boolean; canEditForWorkflow: boolean }
}

export function quoteScopeChanged(previous: QuoteScope, current: QuoteScope) {
  return previous.userId !== current.userId
    || previous.unionId !== current.unionId
    || previous.actingAsRole !== current.actingAsRole
    || previous.isSuperAdmin !== current.isSuperAdmin
    || previous.hasSalesRole !== current.hasSalesRole
    || previous.hasQuoterRole !== current.hasQuoterRole
    || Boolean(previous.hasWorkspaceReader) !== Boolean(current.hasWorkspaceReader)
    || Boolean(previous.hasWorkspaceEditor) !== Boolean(current.hasWorkspaceEditor)
}

export function toQuoteSsePayload(event: QuoteEvent, quote: QuoteSseDbRow, extras: QuoteSseExtras, scope: QuoteScope): QuoteSsePayload {
  const recordId = event.recordId || quote.feishu_record_id || quote.id
  const localId = event.localId || quote.id
  const tableId = event.tableId || ''
  if (quote.deleted_at) {
    return { recordId, localId, tableId, action: 'deleted' }
  }
  const mapped = quoteRowFromDb({ ...quote, ...extras }, true)
  return {
    recordId,
    localId,
    tableId,
    action: event.action || 'updated',
    quote: {
      ...mapped,
      canCopy: quoteCanCopy(scope, quote),
      canDelete: quoteCanDelete(scope, quote),
      canEditForWorkflow: extras.can_edit_for_workflow === true,
    },
  }
}

async function loadQuoteSseExtras(pool: Pool, quoteId: string, viewerUnionId: string, feishuRecordId: string | null): Promise<QuoteSseExtras> {
  const result = await pool.query<QuoteSseExtras>(
    `SELECT
       calculation.inputs AS calculation_inputs,
       calculation.result_amount AS calculation_result,
       approved.approved_at,
       approved.approved_by_name,
       approved.approved_by_union_id,
       approved.approved_by_avatar_url,
       submitted.submitted_at AS submit_review_at,
       submitted.submitted_by_name,
       submitted.submitted_by_union_id,
       submitted.submitted_by_avatar_url,
       returned.returned_at,
       returned.returned_by_name,
       returned.returned_by_union_id,
       returned.returned_by_avatar_url,
       recognition_view.viewed_at AS recognition_viewed_at,
       ${quoteOrderStatusSql('source')} AS order_status,
       ${quoteHasProductionOrderSql('source')} AS has_production_order
     FROM (SELECT $1::uuid AS id, $3::text AS feishu_record_id) AS source
     LEFT JOIN LATERAL (
       SELECT c.inputs, c.result_amount
       FROM quote_calculations c
       WHERE c.quote_id = source.id
       ORDER BY c.version DESC, c.created_at DESC, c.id DESC
       LIMIT 1
     ) calculation ON true
     LEFT JOIN LATERAL (
       SELECT a.created_at AS approved_at, actor.name AS approved_by_name, actor.feishu_union_id AS approved_by_union_id, actor.avatar_url AS approved_by_avatar_url
       FROM audit_logs a
       LEFT JOIN users actor ON actor.id = a.actor_id
       WHERE a.entity_type = 'quote' AND a.entity_id = source.id AND a.action = 'quote.approve'
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT 1
     ) approved ON true
     LEFT JOIN LATERAL (
       SELECT a.created_at AS submitted_at, actor.name AS submitted_by_name, actor.feishu_union_id AS submitted_by_union_id, actor.avatar_url AS submitted_by_avatar_url
       FROM audit_logs a
       LEFT JOIN users actor ON actor.id = a.actor_id
       WHERE a.entity_type = 'quote' AND a.entity_id = source.id AND a.action = 'quote.submit_review'
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT 1
     ) submitted ON true
     LEFT JOIN LATERAL (
       SELECT a.created_at AS returned_at, actor.name AS returned_by_name, actor.feishu_union_id AS returned_by_union_id, actor.avatar_url AS returned_by_avatar_url
       FROM audit_logs a
       LEFT JOIN users actor ON actor.id = a.actor_id
       WHERE a.entity_type = 'quote' AND a.entity_id = source.id AND a.action = 'quote.return'
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT 1
     ) returned ON true
     LEFT JOIN quote_recognition_views recognition_view
       ON recognition_view.quote_id = source.id
      AND recognition_view.viewer_union_id = $2`,
    [quoteId, viewerUnionId, feishuRecordId],
  )
  return result.rows[0] ?? {}
}

export async function loadQuoteSsePayload(pool: Pool, scope: QuoteScope, event: QuoteEvent, recordScope: unknown = ''): Promise<QuoteSsePayload | null> {
  if (testRecordScopeError(recordScope, scope.unionId)) return null
  const id = event.localId || event.recordId
  if (!id) return null
  const quote = await getQuoteByIdOrFeishu(pool, id, { includeDeleted: true }) as QuoteSseDbRow | null
  if (!quote || !await quoteBelongsToScope(pool, scope, quote)) return null
  if (isTestRecord(quote) !== (recordScope === 'test')) return null
  let extras: QuoteSseExtras = {}
  if (!quote.deleted_at) {
    try {
      extras = await loadQuoteSseExtras(pool, quote.id, scope.unionId, quote.feishu_record_id)
    } catch {
      extras = {}
    }
    extras.can_edit_for_workflow = await quoteCanEditForListReview(pool, scope, quote)
  }
  return toQuoteSsePayload(event, quote, extras, scope)
}
