import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { getQuoteScope, quoteScopeCondition } from './quote-access.js'
import { personUnionIdSql } from './quote-store-records.js'
import {
  MAX_RECORD_ID_LENGTH,
  applyLaborVisibility,
  getWorkspaceRoles,
  hasLaborWorkspaceAccess,
} from './labor-workspace-access.js'
import { quoteListSortKeySql } from './quote-list-order.js'
import { businessRecordIdSql } from './business-record-ids.js'

export const WORKFLOW_RECORD_TYPES = ['quote', 'laborFee'] as const
export const WORKFLOW_ADVANCE_ACTIONS = ['submit_review', 'approve'] as const

export type WorkflowRecordType = (typeof WORKFLOW_RECORD_TYPES)[number]
export type WorkflowAdvanceAction = (typeof WORKFLOW_ADVANCE_ACTIONS)[number]
export type WorkflowNextQuery = {
  recordType?: string
  currentRecordId?: string
  afterAction?: string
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
) {
  const conditions = ['q.deleted_at IS NULL']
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
  conditions.push(`q.id::text <> ${current}`)
  conditions.push(`COALESCE(q.feishu_record_id, '') <> ${current}`)
  // 列表默认按创建时间降序、同批按确认队列升序；上一条是该顺序里紧挨当前的更靠前待处理。
  conditions.push(`EXISTS (
    SELECT 1
      FROM quotes current_quote
     WHERE current_quote.deleted_at IS NULL
       AND (current_quote.id::text = ${current} OR COALESCE(current_quote.feishu_record_id, '') = ${current}
            OR ${businessRecordIdSql('quotation', 'current_quote.id')} = ${current})
       AND ${quoteListSortKeySql('q')} > ${quoteListSortKeySql('current_quote')}
  )`)
  if (afterAction === 'approve' && !scope.isSuperAdmin) {
    conditions.push(`${personUnionIdSql('报价员')} = ${addValue(scope.unionId)}`)
  }
  const result = await pool.query<{ record_id: string }>(
    `SELECT COALESCE(${businessRecordIdSql('quotation', 'q.id')}, NULLIF(q.feishu_record_id, ''), q.id::text) AS record_id
       FROM quotes q
      WHERE ${conditions.join(' AND ')}
      ORDER BY ${quoteListSortKeySql('q')} ASC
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
) {
  const conditions = ['pq.deleted_at IS NULL', 'l.deleted_at IS NULL']
  const values: Array<string | number | string[]> = []
  applyLaborVisibility(conditions, values, roles, unionId)
  const addValue = (value: string | string[]) => {
    values.push(value)
    return `$${values.length}`
  }
  conditions.push(`pq.labor_status = ANY(${addValue(laborWorkflowNextStatuses(afterAction))})`)
  const current = addValue(currentRecordId)
  conditions.push(`l.id::text <> ${current}`)
  conditions.push(`pq.id::text <> ${current}`)
  conditions.push(`COALESCE(pq.feishu_record_id, '') <> ${current}`)
  conditions.push(`COALESCE(${businessRecordIdSql('labor', 'l.id')}, '') <> ${current}`)
  if (afterAction === 'submit_review' && !roles.has('super_admin')) {
    conditions.push(`pq.effective_quoter_union_id = ${addValue(unionId)}`)
  }
  const result = await pool.query<{ record_id: string }>(
    `SELECT COALESCE(${businessRecordIdSql('labor', 'l.id')}, NULLIF(pq.feishu_record_id, ''), l.id::text) AS record_id
       FROM labor_fee_confirmations l
       JOIN production_quotes pq ON pq.id = l.production_quote_id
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
      if (parsed.recordType === 'quote') {
        const scope = await getQuoteScope(pool, session)
        if (!canQueryQuoteNext(scope, parsed.afterAction)) return reply.code(403).send({ error: 'workflow_next_forbidden' })
        return { recordId: await nextQuoteRecordId(pool, scope, parsed.currentRecordId, parsed.afterAction) }
      }
      const roles = await getWorkspaceRoles(pool, session)
      if (!hasLaborWorkspaceAccess(roles) || !canQueryLaborNext(roles, parsed.afterAction)) {
        return reply.code(403).send({ error: 'workflow_next_forbidden' })
      }
      return { recordId: await nextLaborRecordId(pool, roles, session.unionId, parsed.currentRecordId, parsed.afterAction) }
    } catch (error) {
      request.log.error({ err: error, query: request.query }, 'Workflow next lookup failed')
      return reply.code(503).send({ error: 'workflow_next_unavailable', requestId: request.id })
    }
  })
}
