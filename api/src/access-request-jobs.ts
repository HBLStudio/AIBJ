import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { buildAccessRequestCard } from './access-request-card.js'
import { grantRequestedRole, loadAccessRequest, loadReviewer } from './access-request-store.js'
import { sendInteractiveMessage, sendTextMessage } from './feishu-notifications.js'

function requiredRequestId(payload: Record<string, unknown>) {
  const value = payload.requestId
  if (typeof value !== 'string' || !value.trim()) throw new Error('access_request_id_missing')
  return value
}

function contactHint() {
  return '如需开通，请在飞书联系黄彬琳或王沈翔。'
}

export async function sendAccessRequestReviewCard(pool: Pool, config: AppConfig, requestId: string) {
  const request = await loadAccessRequest(pool, requestId)
  if (!request) throw new Error('access_request_not_found')
  if (request.status !== 'pending') return
  const reviewer = await loadReviewer(pool)
  if (!reviewer) throw new Error('access_request_reviewer_missing')
  const messageId = await sendInteractiveMessage(
    config,
    reviewer.unionId,
    buildAccessRequestCard({
      requestId: request.id,
      applicantName: request.applicant_name,
      roleName: request.role_name,
      createdAt: request.created_at,
    }),
    `aibj-ar-r-${request.id}`,
  )
  await pool.query(
    `UPDATE access_requests SET feishu_message_id = $2 WHERE id = $1 AND feishu_message_id IS NULL`,
    [request.id, messageId],
  )
}

export async function grantAccessRequestAndNotify(pool: Pool, config: AppConfig, requestId: string) {
  const request = await loadAccessRequest(pool, requestId)
  if (!request) throw new Error('access_request_not_found')
  if (request.status !== 'approved') return
  const legacyReader = request.role_code === 'labor_fee_reader' || request.role_code === 'production_reader'
  if (request.grant_status !== 'succeeded' || legacyReader) {
    try {
      if (!await grantRequestedRole(pool, request)) return
      await pool.query(
        `UPDATE access_requests SET grant_status = 'succeeded' WHERE id = $1`,
        [request.id],
      )
    } catch (error) {
      await pool.query(
        `UPDATE access_requests SET grant_status = 'failed' WHERE id = $1 AND grant_status IS DISTINCT FROM 'succeeded'`,
        [request.id],
      )
      throw error
    }
  }
  await sendTextMessage(
    config,
    request.applicant_union_id,
    `你申请的尚达 PCM「${request.role_name}」权限已开通，请刷新网页后进入工作台。`,
    `aibj-ar-d-${request.id}`,
  )
}

export async function notifyAccessRequestDecision(pool: Pool, config: AppConfig, requestId: string) {
  const request = await loadAccessRequest(pool, requestId)
  if (!request) throw new Error('access_request_not_found')
  if (request.status !== 'rejected') return
  await sendTextMessage(
    config,
    request.applicant_union_id,
    `你申请的尚达 PCM「${request.role_name}」权限未通过。${contactHint()}`,
    `aibj-ar-d-${request.id}`,
  )
}

export async function handleAccessRequestJob(
  pool: Pool,
  config: AppConfig,
  jobType: string,
  payload: Record<string, unknown>,
) {
  const requestId = requiredRequestId(payload)
  if (jobType === 'feishu.access_request.review_card') {
    await sendAccessRequestReviewCard(pool, config, requestId)
    return
  }
  if (jobType === 'feishu.access_request.grant') {
    await grantAccessRequestAndNotify(pool, config, requestId)
    return
  }
  if (jobType === 'feishu.access_request.notify_decision') {
    await notifyAccessRequestDecision(pool, config, requestId)
    return
  }
  throw new Error(`No handler registered for job type: ${jobType}`)
}
