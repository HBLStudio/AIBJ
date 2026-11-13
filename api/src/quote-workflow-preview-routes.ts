import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { hasPolicyAction } from './permission-policies.js'
import { listAssignableDefaultQuoters } from './personnel-role.js'
import { getQuoteScope, quoteBelongsToScope, quoteCanWrite, quoteWorkflowScope } from './quote-access.js'
import { personUnionIdSql } from './quote-store-records.js'
import { parseQuotePayload } from './quote-payload.js'
import { getQuoteByIdOrFeishu, quoteRowFromDb } from './quote-store.js'
import { testRecordListSql } from './test-record-scope.js'
import {
readQuoteUrgentQuota
} from './quote-urgent.js'


export type WorkflowAction = 'submit_review' | 'approve' | 'return' | 'transfer' | 'urgent'

export const batchSubmitReviewPreviewSchema = z.object({
  recordIds: z.array(z.string().trim().min(1).max(200)).min(1).max(100),
})

export const batchQuoteReviewPreviewSchema = batchSubmitReviewPreviewSchema


export const transitions: Record<WorkflowAction, { from: string[]; to: string; policy: string }> = {
  submit_review: { from: ['business_confirmation', 'returned'], to: 'quote_review', policy: 'quote.submit_review' },
  approve: { from: ['quote_review'], to: 'approved', policy: 'quote.approve' },
  return: { from: ['quote_review'], to: 'returned', policy: 'quote.return' },
  transfer: { from: ['quote_review'], to: 'quote_review', policy: 'quote.transfer' },
  urgent: { from: ['quote_review'], to: 'quote_review', policy: 'quote.urgent' },
}

function quotePayloadRecognitionInProgress(payload: unknown) {
  return parseQuotePayload(payload).fields.识别状态 === '识别中'
}


export async function listQuoteAssignees(pool: Pool) {
  const users = await listAssignableDefaultQuoters(pool)
  const counts = await pool.query<{ union_id: string; review_count: string }>(
    `SELECT ${personUnionIdSql('报价员')} AS union_id, count(*)::text AS review_count
       FROM quotes q
      WHERE q.deleted_at IS NULL AND q.status = 'quote_review'
        AND ${testRecordListSql('q')}
        AND ${personUnionIdSql('报价员')} IS NOT NULL
      GROUP BY 1`,
  )
  const byUnionId = new Map(counts.rows.map((row) => [row.union_id, Number.parseInt(row.review_count, 10) || 0]))
  return users.map((user) => ({ ...user, quoteReviewCount: byUnionId.get(user.unionId) ?? 0 }))
}
export async function registerQuoteWorkflowPreviewRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {

  app.get<{ Querystring: { recordId?: string } }>('/api/quote-assignees', async (request, reply) => {
    if (!await getSessionUser(request, config, pool)) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const users = await listQuoteAssignees(pool)
    let defaultUnionId: string | null = null
    if (request.query.recordId) {
      const quote = await getQuoteByIdOrFeishu(pool, request.query.recordId)
      if (quote?.salesperson_union_id) {
        const salesperson = await pool.query<{ default_quoter_union_id: string | null }>(
          'SELECT default_quoter_union_id FROM users WHERE feishu_union_id = $1 LIMIT 1',
          [quote.salesperson_union_id],
        )
        defaultUnionId = salesperson.rows[0]?.default_quoter_union_id ?? null
      }
    }
    return { users, defaultUnionId }
  })


  app.get('/api/quote-urgent-quota', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    try {
      return await readQuoteUrgentQuota(pool, session.unionId)
    } catch (error) {
      request.log.error({ err: error }, 'Quote urgent quota read failed')
      return reply.code(503).send({ error: 'quote_urgent_quota_unavailable' })
    }
  })


  app.post<{ Body: { recordIds?: string[] } }>('/api/quotes/batch-submit-review/preview', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const parsedBody = batchSubmitReviewPreviewSchema.safeParse(request.body ?? {})
    if (!parsedBody.success) return reply.code(400).send({ error: 'invalid_batch_quote_selection' })

    const transition = transitions.submit_review
    if (!await hasPolicyAction(pool, session, 'quotation', transition.policy)) return reply.code(403).send({ error: 'quote_action_forbidden' })

    const quoteScope = quoteWorkflowScope(await getQuoteScope(pool, session))
    const assignableQuoters = await listAssignableDefaultQuoters(pool)
    const quotersByUnionId = new Map(assignableQuoters.map((user) => [user.unionId, user]))
    const defaultTargets = new Map<string, string | null>()
    const recordIds = [...new Set(parsedBody.data.recordIds)]
    const eligible: Array<{ recordId: string; item: string; customer: string; style: string; material: string; status: string; targetUnionId: string; targetName: string }> = []

    for (const recordId of recordIds) {
      const quote = await getQuoteByIdOrFeishu(pool, recordId)
      if (!quote || !await quoteBelongsToScope(pool, quoteScope, quote) || !transition.from.includes(quote.status)) continue
      if (quotePayloadRecognitionInProgress(quote.payload)) continue
      if (!await quoteCanWrite(pool, quoteScope, quote)) continue

      let targetUnionId: string | null = null
      if (quote.salesperson_union_id) {
        if (!defaultTargets.has(quote.salesperson_union_id)) {
          const salesperson = await pool.query<{ default_quoter_union_id: string | null }>(
            'SELECT default_quoter_union_id FROM users WHERE feishu_union_id = $1 LIMIT 1',
            [quote.salesperson_union_id],
          )
          defaultTargets.set(quote.salesperson_union_id, salesperson.rows[0]?.default_quoter_union_id ?? null)
        }
        targetUnionId = defaultTargets.get(quote.salesperson_union_id) ?? null
      }
      const target = targetUnionId ? quotersByUnionId.get(targetUnionId) : assignableQuoters[0]
      if (!target) continue

      const mapped = quoteRowFromDb(quote)
      eligible.push({
        recordId,
        item: mapped.item,
        customer: mapped.customer,
        style: mapped.style,
        material: mapped.material,
        status: mapped.status,
        targetUnionId: target.unionId,
        targetName: target.name,
      })
    }

    return { eligible, excludedCount: recordIds.length - eligible.length }
  })


  app.post<{ Body: { recordIds?: string[] } }>('/api/quotes/batch-review/preview', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const parsedBody = batchQuoteReviewPreviewSchema.safeParse(request.body ?? {})
    if (!parsedBody.success) return reply.code(400).send({ error: 'invalid_batch_quote_selection' })

    const canApprove = await hasPolicyAction(pool, session, 'quotation', 'quote.approve')
    const canReturn = await hasPolicyAction(pool, session, 'quotation', 'quote.return')
    if (!canApprove && !canReturn) return reply.code(403).send({ error: 'quote_action_forbidden' })
    const scope = quoteWorkflowScope(await getQuoteScope(pool, session))
    const recordIds = [...new Set(parsedBody.data.recordIds)]
    const eligible: Array<{ recordId: string; item: string; customer: string; style: string; material: string; status: string }> = []
    for (const recordId of recordIds) {
      const quote = await getQuoteByIdOrFeishu(pool, recordId)
      if (!quote || quote.status !== 'quote_review' || !await quoteBelongsToScope(pool, scope, quote) || !await quoteCanWrite(pool, scope, quote)) continue
      const mapped = quoteRowFromDb(quote)
      eligible.push({ recordId, item: mapped.item, customer: mapped.customer, style: mapped.style, material: mapped.material, status: mapped.status })
    }
    return { eligible, excludedCount: recordIds.length - eligible.length }
  })
}
