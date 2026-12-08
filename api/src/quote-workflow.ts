import type { FastifyInstance, FastifyRequest } from 'fastify'
import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { quotePublicRef } from '../../shared/job-labels.js'
import { validateQuoteCastingWeight } from '../../shared/quote-casting-weight.js'
import { getSessionUser } from './feishu-auth.js'
import { enqueueJob } from './job-enqueue.js'
import { hasPolicyAction } from './permission-policies.js'
import { getQuoteScope, quoteBelongsToScope, quoteCanWrite, quoteWorkflowScope } from './quote-access.js'
import { parseQuotePayload } from './quote-payload.js'
import { freezeAutoSilverPriceAtApproval, resolveQuotePricing, snapshotGoldPriceIfNeeded } from './quote-pricing.js'
import { enqueueQuoteStatusUpdate, insertQuoteSaveRecord } from './quote-save-records.js'
import { personUnionId, quoteHasReturnMarker, quoteReturnMarker, quoteStatusLabels } from './quote-store-records.js'
import { getQuoteByIdOrFeishu } from './quote-store.js'
import {
consumeQuoteUrgentQuota,
enqueueQuoteUrgentNotifications,
quoteUrgentMode
} from './quote-urgent.js'
import { registerQuoteWorkflowPreviewRoutes, transitions, WorkflowAction } from './quote-workflow-preview-routes.js'
import { getSalesQuoteUrgentDailyLimit } from './system-settings.js'
import { canAccessTestRecord } from './test-record-scope.js'
type ActionBody = { action?: WorkflowAction; reason?: string; targetUnionId?: string; urgent?: boolean }
const actionBodySchema = z.object({
  action: z.enum(['submit_review', 'approve', 'return', 'transfer', 'urgent']),
  reason: z.string().trim().max(2_000).optional().default(''),
  targetUnionId: z.string().trim().max(200).optional().default(''),
  urgent: z.boolean().optional().default(false),
})

function clean(value: unknown, max = 2000) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

class WorkflowAccessError extends Error {
  constructor(message: string, readonly statusCode: number) { super(message) }
}

async function authorizeLockedWorkflow(
  client: PoolClient, request: FastifyRequest, config: AppConfig,
  previous: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>,
  quote: Parameters<typeof quoteBelongsToScope>[2] | null, action: WorkflowAction, policy: string,
  checkWriteAccess = true,
) {
  const session = await getSessionUser(request, config, client)
  if (!session || session.userId !== previous.userId || session.unionId !== previous.unionId) {
    throw new WorkflowAccessError('unauthenticated', 401)
  }
  if (!await hasPolicyAction(client as unknown as Pool, session, 'quotation', policy)) {
    throw new WorkflowAccessError('quote_action_forbidden', 403)
  }
  const scope = quoteWorkflowScope(await getQuoteScope(client, session))
  if (quote && !await quoteBelongsToScope(client, scope, quote)) throw new WorkflowAccessError('quote_not_found', 404)
  if (checkWriteAccess && quote && action !== 'submit_review' && action !== 'urgent' && !await quoteCanWrite(client, scope, quote)) {
    throw new WorkflowAccessError('quote_action_read_only', 403)
  }
  return session
}

export async function registerQuoteWorkflowRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  await registerQuoteWorkflowPreviewRoutes(app, config, pool)


  app.post<{ Params: { recordId: string }; Body: ActionBody }>('/api/quotes/:recordId/actions', async (request, reply) => {
    let session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const parsedBody = actionBodySchema.safeParse(request.body ?? {})
    if (!parsedBody.success) return reply.code(400).send({ error: 'invalid_quote_action' })
    const { action, reason: rawReason, targetUnionId: rawTargetUnionId, urgent: rawUrgent } = parsedBody.data
    const transition = transitions[action]
    const reason = clean(rawReason)
    const urgent = action === 'submit_review' && rawUrgent === true
    if ((action === 'return' || action === 'transfer') && !reason) return reply.code(400).send({ error: 'reason_required' })
    if ((action === 'submit_review' || action === 'transfer') && !clean(rawTargetUnionId, 200)) return reply.code(400).send({ error: 'target_quoter_required' })
    if (!await hasPolicyAction(pool, session, 'quotation', transition.policy)) return reply.code(403).send({ error: 'quote_action_forbidden' })
    const quote = await getQuoteByIdOrFeishu(pool, request.params.recordId)
    if (!quote) return reply.code(404).send({ error: 'quote_not_found' })
    const scope = quoteWorkflowScope(await getQuoteScope(pool, session))
    if (!await quoteBelongsToScope(pool, scope, quote)) return reply.code(404).send({ error: 'quote_not_found' })
    if (action !== 'submit_review' && action !== 'urgent' && !await quoteCanWrite(pool, scope, quote)) return reply.code(403).send({ error: 'quote_action_read_only' })
    if (!transition.from.includes(quote.status)) return reply.code(409).send({ error: 'quote_status_transition_invalid' })

    const client = await pool.connect()
    const auditId = randomUUID()
    const saveRecordId = randomUUID()
    const commentId = reason ? randomUUID() : null
    try {
      await client.query('BEGIN')
      const locked = await client.query<{ status: string; payload: Record<string, unknown>; version: number; urgent_at: Date | string | null; owner_id: string | null }>(
        'SELECT status, payload, version, urgent_at, owner_id FROM quotes WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [quote.id],
      )
      const current = locked.rows[0]
      if (current && action !== 'submit_review' && action !== 'urgent') {
        await client.query('SELECT quoter_union_id FROM quote_quoter_access WHERE quote_id = $1 FOR UPDATE', [quote.id])
      }
      const currentQuote = current ? { ...quote, ...current } : null
      session = await authorizeLockedWorkflow(client, request, config, session, currentQuote, action, transition.policy)
      if (current && !canAccessTestRecord(current, session.unionId)) {
        await client.query('ROLLBACK')
        return reply.code(404).send({ error: 'quote_not_found' })
      }
      if (!current || !transition.from.includes(current.status)) {
        await client.query('ROLLBACK')
        return reply.code(409).send({ error: 'quote_status_transition_invalid' })
      }
      if (action === 'urgent' && current.urgent_at) {
        await client.query('COMMIT')
        return { ok: true, action, status: current.status, alreadyUrgent: true, commentId: null, auditId: null, saveRecordId: null }
      }
      if (action === 'submit_review' && parseQuotePayload(current.payload).fields.识别状态 === '识别中') {
        await client.query('ROLLBACK')
        return reply.code(409).send({ error: 'quote_recognition_in_progress' })
      }
      if (action === 'approve') {
        const fields = parseQuotePayload(current.payload).fields
        const weightError = validateQuoteCastingWeight(String(fields.材质 ?? ''), fields)
        if (weightError) {
          await client.query('ROLLBACK')
          return reply.code(400).send({ error: weightError })
        }
      }
      const urgentMode = quoteUrgentMode(action, urgent)
      if (urgentMode === 'set') {
        const limit = await getSalesQuoteUrgentDailyLimit(client)
        const consumed = await consumeQuoteUrgentQuota(client, session.unionId, limit)
        if (!consumed) {
          await client.query('ROLLBACK')
          return reply.code(409).send({ error: 'quote_urgent_daily_limit' })
        }
      }
      if (action === 'urgent') {
        session = await authorizeLockedWorkflow(client, request, config, session, currentQuote, action, transition.policy)
        await client.query('UPDATE quotes SET urgent_at = now(), updated_at = now() WHERE id = $1', [quote.id])
        await client.query(
          `INSERT INTO audit_logs (id, actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
           VALUES ($1, $2, $3, 'quote.urgent', 'quote', $4, $5, $6, 'web')`,
          [
            auditId,
            session.userId,
            session.actingAsRole ?? null,
            quote.id,
            { status: current.status, urgentAt: current.urgent_at ?? null },
            { status: current.status, urgentAt: 'set' },
          ],
        )
        await client.query('SELECT pg_notify($1, $2)', ['aibj_quote_updated', JSON.stringify({
          recordId: quote.feishu_record_id ?? quote.id,
          localId: quote.id,
          tableId: config.FEISHU_QUOTE_TABLE_ID ?? '',
          action: 'updated',
        })])
        session = await authorizeLockedWorkflow(client, request, config, session, currentQuote, action, transition.policy)
        await client.query('COMMIT')
        const recipientUnionId = quote.quoter_union_id || personUnionId(parseQuotePayload(current.payload).fields.报价员)
        await enqueueQuoteUrgentNotifications(pool, {
          operatorUnionId: session.unionId,
          operatorName: session.name,
          quoteId: quote.id,
          recipientUnionId,
          actionUrl: `${config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL}/quotes/${encodeURIComponent(quote.feishu_record_id ?? quote.id)}`,
        })
        return { ok: true, action, status: current.status, commentId: null, auditId, saveRecordId: null }
      }
      const nextVersion = Number(current.version) + 1
      const before = { status: current.status, version: current.version, urgentAt: current.urgent_at ?? null }
      const detail = await client.query<{ rows: unknown; version: number }>(
        'SELECT rows, version FROM quote_detail_sets WHERE quote_id = $1',
        [quote.id],
      )
      const beforeSnapshot = { status: current.status, version: current.version, detailRows: detail.rows[0]?.rows ?? [] }
      const payload = parseQuotePayload(current.payload)
      payload.fields = { ...payload.fields }
      if (action === 'submit_review' || action === 'transfer') {
        const target = await client.query<{ feishu_union_id: string; name: string }>(
          `SELECT u.feishu_union_id, u.name
           FROM users u JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
           JOIN roles r ON r.id = ra.role_id AND r.code IN ('quoter', 'super_admin')
           WHERE u.feishu_union_id = $1 AND u.is_active = true LIMIT 1`,
          [clean(rawTargetUnionId, 200)],
        )
        if (!target.rows[0]) {
          await client.query('ROLLBACK')
          return reply.code(400).send({ error: 'target_quoter_invalid' })
        }
        if (action === 'transfer' && target.rows[0].feishu_union_id === session.unionId) {
          await client.query('ROLLBACK')
          return reply.code(400).send({ error: 'target_quoter_must_differ' })
        }
        payload.fields = { ...payload.fields, 报价员: [{ id: target.rows[0].feishu_union_id, name: target.rows[0].name, id_type: 'union_id' }] }
        if (action === 'submit_review' && quoteHasReturnMarker(current.payload, current.status)) {
          payload.fields = { ...payload.fields, 退回标记: quoteReturnMarker }
        }
        if (action === 'submit_review') {
          await client.query('UPDATE quote_quoter_access SET can_write = false, updated_at = now() WHERE quote_id = $1', [quote.id])
          await client.query(
            `INSERT INTO quote_quoter_access (quote_id, quoter_union_id, is_original, can_write)
             VALUES ($1, $2, NOT EXISTS (SELECT 1 FROM quote_quoter_access WHERE quote_id = $1 AND is_original = true), true)
             ON CONFLICT (quote_id, quoter_union_id) DO UPDATE SET can_write = true, updated_at = now()`,
            [quote.id, target.rows[0].feishu_union_id],
          )
        }
        if (action === 'transfer') {
          await client.query('UPDATE quote_quoter_access SET can_write = false, updated_at = now() WHERE quote_id = $1', [quote.id])
          await client.query(
            `INSERT INTO quote_quoter_access (quote_id, quoter_union_id, can_write)
             VALUES ($1, $2, true)
             ON CONFLICT (quote_id, quoter_union_id) DO UPDATE SET can_write = true, updated_at = now()`,
            [quote.id, target.rows[0].feishu_union_id],
          )
        }
      }
      if (action === 'return') {
        payload.fields = { ...payload.fields, 退回标记: '退回业务' }
        await client.query('UPDATE quote_quoter_access SET can_write = false, updated_at = now() WHERE quote_id = $1', [quote.id])
      }
      let approvedPricing: Awaited<ReturnType<typeof resolveQuotePricing>> | null = null
      if (action === 'approve') {
        const frozenSilver = await freezeAutoSilverPriceAtApproval(client, quote.id, payload.fields)
        if (frozenSilver?.amountChanged) {
          approvedPricing = await resolveQuotePricing(client, { ...currentQuote, payload, version: nextVersion })
        }
        await snapshotGoldPriceIfNeeded(client, quote.id, payload.fields)
      }
      // Return/transfer deliberately revoke the actor's old write grant. Its row
      // was locked and validated before those changes; keep checking live
      // identity/action/scope without rejecting that action's own grant update.
      session = await authorizeLockedWorkflow(client, request, config, session, currentQuote, action, transition.policy, false)
      payload.fields = { ...payload.fields, 业务状态: quoteStatusLabels[transition.to] ?? '业务确认' }
      const reviewSubmittedSql = action === 'submit_review' ? ', review_submitted_at = now()' : ''
      if (approvedPricing) {
        await client.query(
          `UPDATE quotes SET status = $2, payload = $3, version = version + 1, updated_at = now(), sync_status = 'pending', final_amount = $5, urgent_at = CASE WHEN $4::text = 'set' THEN now() WHEN $4::text = 'clear' THEN NULL ELSE urgent_at END WHERE id = $1`,
          [quote.id, transition.to, payload, urgentMode, approvedPricing.calculation.result.toFixed(2)],
        )
        await client.query(
          `INSERT INTO quote_calculations (quote_id, version, result_amount, inputs, rule_version)
           VALUES ($1, $2, $3, $4, $5)`,
          [quote.id, nextVersion, approvedPricing.calculation.result.toFixed(2), approvedPricing.calculation, approvedPricing.calculation.ruleVersion],
        )
      } else {
        await client.query(
          `UPDATE quotes SET status = $2, payload = $3, version = version + 1, updated_at = now(), sync_status = 'pending'${reviewSubmittedSql}, urgent_at = CASE WHEN $4::text = 'set' THEN now() WHEN $4::text = 'clear' THEN NULL ELSE urgent_at END WHERE id = $1`,
          [quote.id, transition.to, payload, urgentMode],
        )
      }
      if (commentId) await client.query(
        `INSERT INTO quote_comments (id, quote_id, author_union_id, author_name, body, approval_action) VALUES ($1, $2, $3, $4, $5, $6)`,
        [commentId, quote.id, session.unionId, session.name, reason, action],
      )
      await client.query(
        `INSERT INTO audit_logs (id, actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
         VALUES ($1, $2, $3, $4, 'quote', $5, $6, $7, 'web')`,
         [auditId, session.userId, session.actingAsRole ?? null, `quote.${action}`, quote.id, before, { status: transition.to, reason: reason || null, targetUnionId: action === 'submit_review' || action === 'transfer' ? clean(rawTargetUnionId, 200) : null }],
      )
      await insertQuoteSaveRecord(client, {
        quoteId: quote.id,
        actorId: session.userId,
        action: `quote.${action}.save`,
        version: nextVersion,
        beforeValue: beforeSnapshot,
        afterValue: { status: transition.to, version: nextVersion, reason: reason || null, targetUnionId: action === 'submit_review' || action === 'transfer' ? clean(rawTargetUnionId, 200) : null, detailRows: detail.rows[0]?.rows ?? [] },
        saveRecordId,
      })
      const outbox = await client.query<{ id: string }>(
        `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key) VALUES ($1, 'quote', $2, $3, $4) RETURNING id`,
        ['quote.status.changed', quote.id, { action, status: transition.to, reason, commentId, auditId }, `quote.status.changed:${quote.id}:${nextVersion}`],
      )
      await enqueueQuoteStatusUpdate(client, { quoteId: quote.id, outboxId: outbox.rows[0]?.id ?? '', auditId })
      if (action === 'submit_review') {
        const reviewTitle = urgent ? '报价待审核（加急）' : '报价待审核'
        const reviewBody = urgent
          ? `${session.name} 已加急提交一条报价，请尽快审核。`
          : `${session.name} 已提交一条报价，请及时审核。`
        const notification = await client.query<{ id: string }>(
          `INSERT INTO notifications
             (recipient_union_id, notification_type, title, body, entity_type, entity_id, action_url, source, delivery_channel, feishu_status, dedupe_key)
           VALUES ($1, 'quote.submit_review', $2, $3, 'quote', $4, $5, 'workflow', 'feishu', 'pending', $6)
           ON CONFLICT (recipient_union_id, dedupe_key) WHERE (dedupe_key IS NOT NULL) DO UPDATE
             SET title = EXCLUDED.title, body = EXCLUDED.body, entity_id = EXCLUDED.entity_id,
                 action_url = EXCLUDED.action_url, read_at = NULL, feishu_status = 'pending'
           RETURNING id`,
          [
            clean(rawTargetUnionId, 200),
            reviewTitle,
            reviewBody,
            quote.id,
            `${config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL}/quotes/${encodeURIComponent(quote.feishu_record_id ?? quote.id)}`,
            `quote.submit_review:${quote.id}:${nextVersion}`,
          ],
        )
        const notificationId = notification.rows[0]?.id
        if (!notificationId) throw new Error('quote_notification_create_failed')
        const notificationOutbox = await client.query<{ id: string }>(
          `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
           VALUES ('feishu.notification.quote.submit_review', 'quote', $1, $2, $3)
           ON CONFLICT (idempotency_key) WHERE (idempotency_key IS NOT NULL) DO UPDATE SET payload = EXCLUDED.payload
           RETURNING id`,
          [quote.id, { quoteId: quote.id, notificationId, urgent }, `feishu.notification.quote.submit_review:${notificationId}`],
        )
        await enqueueJob(client, 'feishu.notification.quote.submit_review', { quoteId: quote.id, notificationId, outboxId: notificationOutbox.rows[0]?.id, urgent })
      } else {
        const recipientUnionId = action === 'transfer' ? clean(rawTargetUnionId, 200) : quote.salesperson_union_id
        if (recipientUnionId) {
          const label = action === 'approve' ? '报价审核通过' : action === 'return' ? '报价退回业务' : '报价转交报价员'
          const detail = action === 'transfer'
            ? `${session.name} 已将报价转交给你，请及时处理。`
            : `${session.name} 已${action === 'approve' ? '审核通过' : '退回'}${quotePublicRef(quote.feishu_record_id)}。${reason ? `\n原因：${reason}` : ''}`
          const notification = await client.query<{ id: string }>(
            `INSERT INTO notifications
               (recipient_union_id, notification_type, title, body, entity_type, entity_id, action_url, source, delivery_channel, feishu_status, dedupe_key)
             VALUES ($1, $2, $3, $4, 'quote', $5, $6, 'workflow', 'feishu', 'pending', $7)
             ON CONFLICT (recipient_union_id, dedupe_key) WHERE (dedupe_key IS NOT NULL) DO UPDATE
               SET title = EXCLUDED.title, body = EXCLUDED.body, entity_id = EXCLUDED.entity_id,
                   action_url = EXCLUDED.action_url, read_at = NULL, feishu_status = 'pending', feishu_message_id = NULL
             RETURNING id`,
            [
              recipientUnionId,
              `quote.${action}`,
              label,
              detail,
              quote.id,
              `${config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL}/quotes/${encodeURIComponent(quote.feishu_record_id ?? quote.id)}`,
              `quote.${action}:${quote.id}:${nextVersion}`,
            ],
          )
          const notificationId = notification.rows[0]?.id
          if (!notificationId) throw new Error('quote_notification_create_failed')
          const notificationOutbox = await client.query<{ id: string }>(
            `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
             VALUES ('feishu.notification.quote.status', 'quote', $1, $2, $3)
             ON CONFLICT (idempotency_key) WHERE (idempotency_key IS NOT NULL) DO UPDATE SET payload = EXCLUDED.payload
             RETURNING id`,
            [quote.id, { quoteId: quote.id, notificationId }, `feishu.notification.quote.status:${notificationId}`],
          )
          await enqueueJob(client, 'feishu.notification.quote.status', { quoteId: quote.id, notificationId, outboxId: notificationOutbox.rows[0]?.id })
        }
      }
      await client.query('SELECT pg_notify($1, $2)', ['aibj_quote_updated', JSON.stringify({
        recordId: quote.feishu_record_id ?? quote.id,
        localId: quote.id,
        tableId: config.FEISHU_QUOTE_TABLE_ID ?? '',
        action: 'updated',
      })])
      session = await authorizeLockedWorkflow(client, request, config, session, currentQuote, action, transition.policy, false)
      await client.query('COMMIT')
      return { ok: true, action, status: transition.to, commentId, auditId, saveRecordId }
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError) => request.log.error({ err: rollbackError, quoteId: quote.id, action }, 'Quote workflow rollback failed'))
      if (error instanceof WorkflowAccessError) return reply.code(error.statusCode).send({ error: error.message })
      request.log.error({ err: error, quoteId: quote.id, action }, 'Quote workflow action failed')
      return reply.code(500).send({ error: 'quote_action_failed' })
    } finally {
      client.release()
    }
  })
}
