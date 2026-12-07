import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { enqueueJob } from './job-enqueue.js'
import {
  REQUESTABLE_ROLES,
  buildAccessRequestResultCard,
  cardActionResponse,
  parseCardActionTrigger,
  requestableRole,
  requestableRoleName,
} from './access-request-card.js'
import {
  applicantHasWebWorkspace,
  isUniqueViolation,
  loadAccessRequest,
  loadContacts,
  loadLatestAccessRequest,
  loadReviewer,
  operatorMayReview,
  type AccessRequestRow,
} from './access-request-store.js'

const createBodySchema = z.object({
  roleCode: z.enum(['sales', 'quoter', 'boss', 'purchaser', 'order_follower']),
})

function publicRequest(row: AccessRequestRow) {
  return {
    id: row.id,
    roleCode: row.role_code,
    roleName: requestableRoleName(row.role_code) ?? row.role_name,
    status: row.status,
    grantStatus: row.grant_status,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at,
  }
}

function resultCard(row: AccessRequestRow, decision: 'approved' | 'rejected') {
  return buildAccessRequestResultCard({
    requestId: row.id,
    applicantName: row.applicant_name,
    roleName: requestableRoleName(row.role_code) ?? row.role_name,
    createdAt: row.created_at,
    decision,
    reviewerName: row.reviewer_name,
  })
}

export async function applyAccessRequestDecision(
  pool: Pool,
  input: {
    requestId: string
    decision: 'approve' | 'reject'
    operatorUnionId: string
    operatorName: string
  },
): Promise<AccessRequestRow | null> {
  const nextStatus = input.decision === 'approve' ? 'approved' : 'rejected'
  const client = await pool.connect()
  let discard = false
  const onError = () => { discard = true }
  client.on?.('error', onError)
  try {
    await client.query('BEGIN')
    const result = await client.query<AccessRequestRow>(
      `UPDATE access_requests
          SET status = $2,
              reviewer_union_id = $3,
              reviewer_name = $4,
              reviewed_at = clock_timestamp(),
              grant_status = CASE WHEN $2 = 'approved' THEN 'pending' ELSE grant_status END
        WHERE id = $1 AND status = 'pending'
        RETURNING id, applicant_union_id, applicant_name, role_code, role_name, status,
                  reviewer_union_id, reviewer_name, reviewed_at, grant_status, feishu_message_id, created_at, updated_at`,
      [input.requestId, nextStatus, input.operatorUnionId, input.operatorName],
    )
    const updated = result.rows[0] ?? null
    if (!updated) {
      await client.query('ROLLBACK').catch(() => { discard = true })
      return null
    }
    const jobType = input.decision === 'approve' ? 'feishu.access_request.grant' : 'feishu.access_request.notify_decision'
    await enqueueJob(client, jobType, { requestId: updated.id }, { idempotencyKey: `${jobType}:${updated.id}` })
    await client.query('COMMIT')
    return updated
  } catch (error) {
    await client.query('ROLLBACK').catch(() => { discard = true })
    throw error
  } finally {
    client.removeListener?.('error', onError)
    client.release(discard)
  }
}

export async function handleAccessRequestCardAction(pool: Pool, body: unknown) {
  const parsed = parseCardActionTrigger(body)
  if (!parsed) return cardActionResponse('error', '无法确认操作人身份。请使用飞书账号重试。')

  const current = await loadAccessRequest(pool, parsed.requestId)
  if (!current) return cardActionResponse('error', '申请不存在或已失效。')
  if (current.status !== 'pending') {
    const decision = current.status === 'approved' ? 'approved' : 'rejected'
    return cardActionResponse('info', current.status === 'approved' ? '该申请已经同意。' : '该申请已经拒绝。', resultCard(current, decision))
  }

  const permission = await operatorMayReview(pool, parsed.operatorUnionId)
  if (!permission.allowed) return cardActionResponse('error', '只有指定审批人可以处理该申请。')

  const updated = await applyAccessRequestDecision(pool, {
    requestId: parsed.requestId,
    decision: parsed.decision,
    operatorUnionId: parsed.operatorUnionId,
    operatorName: permission.operatorName ?? '管理员',
  })

  if (!updated) {
    const latest = await loadAccessRequest(pool, parsed.requestId)
    if (!latest || latest.status === 'pending') return cardActionResponse('error', '处理失败，请稍后重试。')
    const decision = latest.status === 'approved' ? 'approved' : 'rejected'
    return cardActionResponse('info', latest.status === 'approved' ? '该申请已经同意。' : '该申请已经拒绝。', resultCard(latest, decision))
  }

  const decision = updated.status === 'approved' ? 'approved' : 'rejected'
  return cardActionResponse(
    'success',
    decision === 'approved' ? '已同意，系统正在开通权限。' : '已拒绝该申请。',
    resultCard(updated, decision),
  )
}

export async function registerAccessRequestRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get('/api/access-requests/meta', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    try {
      const [contacts, hasWorkspace, latest] = await Promise.all([
        loadContacts(pool),
        applicantHasWebWorkspace(pool, session.unionId),
        loadLatestAccessRequest(pool, session.unionId),
      ])
      const pending = latest?.status === 'pending'
      return {
        contacts: contacts.map((item) => ({ name: item.name })),
        roles: REQUESTABLE_ROLES,
        canApply: !hasWorkspace && !pending,
        latest: latest ? publicRequest(latest) : null,
      }
    } catch (error) {
      request.log.error({ err: error }, 'Failed to load access request meta')
      return reply.code(503).send({ error: 'access_request_meta_unavailable', requestId: request.id })
    }
  })

  app.post('/api/access-requests', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const parsed = createBodySchema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'access_request_role_invalid', requestId: request.id })
    const role = requestableRole(parsed.data.roleCode)
    if (!role) return reply.code(400).send({ error: 'access_request_role_invalid', requestId: request.id })

    try {
      if (await applicantHasWebWorkspace(pool, session.unionId)) {
        return reply.code(409).send({ error: 'access_request_already_has_role', requestId: request.id })
      }
      const latest = await loadLatestAccessRequest(pool, session.unionId)
      if (latest?.status === 'pending') {
        return reply.code(409).send({ error: 'access_request_pending', requestId: request.id, request: publicRequest(latest) })
      }
      const reviewer = await loadReviewer(pool)
      if (!reviewer) return reply.code(503).send({ error: 'access_request_reviewer_unavailable', requestId: request.id })

      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const inserted = await client.query<AccessRequestRow>(
          `INSERT INTO access_requests (applicant_union_id, applicant_name, role_code, role_name)
           VALUES ($1, $2, $3, $4)
           RETURNING id, applicant_union_id, applicant_name, role_code, role_name, status,
                     reviewer_union_id, reviewer_name, reviewed_at, grant_status, feishu_message_id, created_at, updated_at`,
          [session.unionId, session.name, role.code, role.name],
        )
        const created = inserted.rows[0]
        if (!created) throw new Error('access_request_create_failed')
        await enqueueJob(client, 'feishu.access_request.review_card', { requestId: created.id }, {
          idempotencyKey: `feishu.access_request.review_card:${created.id}`,
        })
        await client.query('COMMIT')
        return reply.code(201).send({ request: publicRequest(created) })
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined)
        if (isUniqueViolation(error)) {
          const pending = await loadLatestAccessRequest(pool, session.unionId)
          return reply.code(409).send({
            error: 'access_request_pending',
            requestId: request.id,
            ...(pending ? { request: publicRequest(pending) } : {}),
          })
        }
        throw error
      } finally {
        client.release()
      }
    } catch (error) {
      request.log.error({ err: error }, 'Failed to create access request')
      return reply.code(503).send({ error: 'access_request_create_failed', requestId: request.id })
    }
  })
}
