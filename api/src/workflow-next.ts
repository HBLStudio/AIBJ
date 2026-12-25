import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { getQuoteScope, quoteScopeCondition } from './quote-access.js'
import { personUnionIdSql } from './quote-store-records.js'
import { laborListStatusSql } from './contract-void-status.js'
import {
  MAX_RECORD_ID_LENGTH,
  applyLaborVisibility,
  contractProductionOrderJoin,
  getWorkspaceRoles,
  hasLaborWorkspaceAccess,
} from './labor-workspace-access.js'
import { quoteListOrdinaryGroupSql, quoteReviewSubmittedAtSql } from './quote-list-order.js'
import { businessRecordIdSql } from './business-record-ids.js'
import { testRecordListSql, testRecordScopeError } from './test-record-scope.js'

export const WORKFLOW_RECORD_TYPES = ['quote', 'laborFee'] as const
export const WORKFLOW_ADVANCE_ACTIONS = ['submit_review', 'approve'] as const

export type WorkflowRecordType = (typeof WORKFLOW_RECORD_TYPES)[number]
export type WorkflowAdvanceAction = (typeof WORKFLOW_ADVANCE_ACTIONS)[number]
export type WorkflowNextQuery = {
  recordType?: string
  currentRecordId?: string
  afterAction?: string
  scope?: string
}

export function parseWorkflowNextQuery(query: WorkflowNextQuery) {
  const recordType = query.recordType?.trim() ?? ''
  const afterAction = query.afterAction?.trim() ?? ''
  const currentRecordId = query.currentRecordId?.trim() ?? ''
  if (!WORKFLOW_RECORD_TYPES.includes(recordType as WorkflowRecordType)) return { error: 'invalid_workflow_record_type' as const }
  if (!WORKFLOW_ADVANCE_ACTIONS.includes(afterAction as WorkflowAdvanceAction)) return { error: 'invalid_workflow_action' as const }
  if (!currentRecordId || currentRecordId.length > MAX_RECORD_ID_LENGTH) return { error: 'invalid_workflow_current_record' as const }
  return { recordType: recordType as WorkflowRecordType, afterAction: afterAction as WorkflowAdvanceAction, currentRecordId }
}

export function quoteWorkflowNextStatuses(afterAction: WorkflowAdvanceAction) {
  return afterAction === 'submit_review' ? ['business_confirmation', 'returned'] : ['quote_review']
}

export function laborWorkflowNextStatuses(afterAction: WorkflowAdvanceAction) {
  return afterAction === 'submit_review' ? ['报价处理', '退回报价'] : ['老板审核']
}

function canQueryQuoteNext(scope: Awaited<ReturnType<typeof getQuoteScope>>, afterAction: WorkflowAdvanceAction) {
  if (scope.isSuperAdmin) return true
  return afterAction === 'submit_review' ? scope.hasSalesRole : scope.hasQuoterRole
}

function canQueryLaborNext(roles: Set<string>, afterAction: WorkflowAdvanceAction) {
  if (roles.has('super_admin')) return true
  return afterAction === 'submit_review' ? (roles.has('quoter') || roles.has('design_dev')) : roles.has('boss')
}

async function nextQuoteRecordId(
  pool: Pool,
  scope: Awaited<ReturnType<typeof getQuoteScope>>,
  currentRecordId: string,
  afterAction: WorkflowAdvanceAction,
  recordScope?: string,
) {
  const recordRange = testRecordListSql('q', recordScope, scope.unionId)
  const conditions = ['q.deleted_at IS NULL', recordRange]
  const values: Array<string | string[]> = []
  const addValue = (value: string | string[]) => {
    values.push(value)
    return `$${values.length}`
  }
  const scopeCondition = quoteScopeCondition(scope, (value) => addValue(value))
  if (scopeCondition) conditions.push(scopeCondition)
  conditions.push(`q.status = ANY(${addValue(quoteWorkflowNextStatuses(afterAction))})`)
  conditions.push(`COALESCE(q.payload #>> '{fields,识别状态}', '') <> '识别中'`)
  const current = addValue(currentRecordId)
  const localIdCondition = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(currentRecordId)
    ? `q.id = ${current}::text::uuid OR `
    : ''
  const pinUrgent = afterAction === 'approve'
  const ordinaryGroup = quoteListOrdinaryGroupSql()
  // 审核通过会清除加急，使用最后一次审核记录还原动作前分组。旧记录没有快照时使用当前分组。
  const approvalAnchorGroup = `CASE WHEN q.status = 'approved' THEN COALESCE((
    SELECT CASE WHEN a.before_value ? 'urgentAt' THEN (a.before_value ->> 'urgentAt') IS NULL END
      FROM audit_logs a
     WHERE a.entity_type = 'quote' AND a.entity_id = q.id AND a.action = 'quote.approve'
     ORDER BY a.created_at DESC, a.id DESC LIMIT 1
  ), ${ordinaryGroup}) ELSE ${ordinaryGroup} END AS ordinary_group`
  // 提交前的待处理单都属于普通组，即使本次提交设置了加急也只按共用位置定位。
  conditions.push('q.id <> current_quote.id')
  const submittedAt = quoteReviewSubmittedAtSql()
  const previousInReview = `(${submittedAt} > current_quote.submitted_at
    OR (${submittedAt} IS NOT NULL AND current_quote.submitted_at IS NULL)
    OR (${submittedAt} IS NOT DISTINCT FROM current_quote.submitted_at AND quote_position.position > current_quote.position))`
  conditions.push(pinUrgent
    ? `(${ordinaryGroup} < current_quote.ordinary_group OR (${ordinaryGroup} = current_quote.ordinary_group AND ${previousInReview}))`
    : 'quote_position.position > current_quote.position')
  if (afterAction === 'approve' && !scope.isSuperAdmin) {
    conditions.push(`${personUnionIdSql('报价员')} = ${addValue(scope.unionId)}`)
  }
  const result = await pool.query<{ record_id: string }>(
    `WITH current_quote AS MATERIALIZED (
       SELECT q.id, current_position.position${pinUrgent ? `, ${approvalAnchorGroup}, ${submittedAt} AS submitted_at` : ''}
         FROM quotes q
         JOIN quote_list_positions current_position ON current_position.quote_id = q.id
        WHERE q.deleted_at IS NULL AND (${scopeCondition ?? 'true'}) AND ${recordRange}
          AND (${localIdCondition}q.feishu_record_id = ${current}
            OR q.id = (SELECT bri.record_id FROM business_record_ids bri
                       WHERE bri.module = 'quotation' AND bri.business_id = ${current}))
        ORDER BY q.id
        LIMIT 1
     )
     SELECT COALESCE(${businessRecordIdSql('quotation', 'q.id')}, NULLIF(q.feishu_record_id, ''), q.id::text) AS record_id
       FROM quotes q
       JOIN quote_list_positions quote_position ON quote_position.quote_id = q.id
       CROSS JOIN current_quote
      WHERE ${conditions.join(' AND ')}
      ORDER BY ${pinUrgent ? `${ordinaryGroup} DESC, ${submittedAt} ASC NULLS FIRST, ` : ''}quote_position.position ASC
      LIMIT 1`,
    values,
  )
  return result.rows[0]?.record_id ?? null
}

async function nextLaborRecordId(
  pool: Pool,
  roles: Awaited<ReturnType<typeof getWorkspaceRoles>>,
  unionId: string,
  currentRecordId: string,
  afterAction: WorkflowAdvanceAction,
  recordScope?: string,
) {
  const conditions = ['pq.deleted_at IS NULL', 'l.deleted_at IS NULL', testRecordListSql('pq', recordScope, unionId)]
  const values: Array<string | number | string[]> = []
  applyLaborVisibility(conditions, values, roles, unionId)
  const currentConditions = [...conditions]
  const addValue = (value: string | string[]) => {
    values.push(value)
    return `$${values.length}`
  }
  conditions.push(`(${laborListStatusSql}) = ANY(${addValue(laborWorkflowNextStatuses(afterAction))})`)
  const current = addValue(currentRecordId)
  conditions.push('l.id <> current_labor.id')
  if (afterAction === 'submit_review' && !roles.has('super_admin')) {
    conditions.push(`pq.effective_quoter_union_id = ${addValue(unionId)}`)
  }
  const result = await pool.query<{ record_id: string }>(
    `WITH current_labor AS MATERIALIZED (
       SELECT l.id
         FROM labor_fee_confirmations l
         JOIN production_quotes pq ON pq.id = l.production_quote_id
        WHERE ${currentConditions.join(' AND ')}
          AND (l.id::text = ${current} OR pq.id::text = ${current}
            OR pq.feishu_record_id = ${current}
            OR ${businessRecordIdSql('labor', 'l.id')} = ${current})
        ORDER BY l.id
        LIMIT 1
     )
     SELECT COALESCE(${businessRecordIdSql('labor', 'l.id')}, NULLIF(pq.feishu_record_id, ''), l.id::text) AS record_id
       FROM labor_fee_confirmations l
       JOIN production_quotes pq ON pq.id = l.production_quote_id
       ${contractProductionOrderJoin}
       CROSS JOIN current_labor
      WHERE ${conditions.join(' AND ')}
      ORDER BY l.updated_at DESC NULLS LAST, l.id DESC
      LIMIT 1`,
    values,
  )
  return result.rows[0]?.record_id ?? null
}

export async function registerWorkflowNextRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Querystring: WorkflowNextQuery }>('/api/workflow/next', async (request, reply) => {
    try {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const parsed = parseWorkflowNextQuery(request.query)
      if ('error' in parsed) return reply.code(400).send({ error: parsed.error })
      const scopeError = testRecordScopeError(request.query.scope, session.unionId)
      if (scopeError) return reply.code(scopeError.statusCode).send({ error: scopeError.error })
      if (parsed.recordType === 'quote') {
        const scope = await getQuoteScope(pool, session)
        if (!canQueryQuoteNext(scope, parsed.afterAction)) return reply.code(403).send({ error: 'workflow_next_forbidden' })
        return { recordId: await nextQuoteRecordId(pool, scope, parsed.currentRecordId, parsed.afterAction, request.query.scope) }
      }
      const roles = await getWorkspaceRoles(pool, session)
      if (!hasLaborWorkspaceAccess(roles) || !canQueryLaborNext(roles, parsed.afterAction)) {
        return reply.code(403).send({ error: 'workflow_next_forbidden' })
      }
      return { recordId: await nextLaborRecordId(pool, roles, session.unionId, parsed.currentRecordId, parsed.afterAction, request.query.scope) }
    } catch (error) {
      request.log.error({ err: error, query: request.query }, 'Workflow next lookup failed')
      return reply.code(503).send({ error: 'workflow_next_unavailable', requestId: request.id })
    }
  })
}
