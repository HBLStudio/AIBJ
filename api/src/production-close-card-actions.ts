import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { businessRecordIdSql } from './business-record-ids.js'
import { cardActionResponse } from './access-request-card.js'
import { applyProductionAction } from './production-order-actions.js'
import { productionBusinessSkuSql } from './production-order-list-query.js'
import { notifyProductionCloseAction, productionEntityUrl } from './production-order-notifications.js'
import {
  buildProductionCloseResultCard,
  parseProductionCloseCardAction,
  type ProductionCloseDecision,
} from './production-close-card.js'

type CardLog = { error: (context: unknown, message?: string) => void }

type CloseOrderRow = {
  id: string
  business_id: string | null
  sku: string | null
  workflow_status: string | null
  close_status: string | null
  close_requested_by_union_id: string | null
  close_request_note: string | null
  close_review_note: string | null
  close_reviewed_by_union_id: string | null
  close_reviewed_at: Date | string | null
  requester_name: string | null
  reviewer_name: string | null
}

async function loadCloseOrder(pool: Pick<Pool, 'query'>, orderId: string) {
  const result = await pool.query<CloseOrderRow>(
    `SELECT po.id,
            ${businessRecordIdSql('production', 'po.id')} AS business_id,
            ${productionBusinessSkuSql} AS sku,
            po.workflow_status, po.close_status, po.close_requested_by_union_id,
            po.close_request_note, po.close_review_note,
            po.close_reviewed_by_union_id, po.close_reviewed_at,
            requester.name AS requester_name,
            reviewer.name AS reviewer_name
       FROM production_orders po
       LEFT JOIN quotes q ON q.id = po.quote_id
       LEFT JOIN users requester ON requester.feishu_union_id = po.close_requested_by_union_id
       LEFT JOIN users reviewer ON reviewer.feishu_union_id = po.close_reviewed_by_union_id
      WHERE po.id = $1 AND po.deleted_at IS NULL`,
    [orderId],
  )
  return result.rows[0] ?? null
}

async function loadReviewer(pool: Pick<Pool, 'query'>, unionId: string) {
  const result = await pool.query<{ id: string; name: string }>(
    `SELECT u.id, u.name
       FROM users u
       JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
       JOIN roles r ON r.id = ra.role_id AND r.code = 'production_closer'
      WHERE u.feishu_union_id = $1 AND u.is_active = true
      LIMIT 1`,
    [unionId],
  )
  return result.rows[0] ?? null
}

async function notificationBelongsToOperator(
  pool: Pick<Pool, 'query'>,
  input: { notificationId: string; orderId: string; operatorUnionId: string },
) {
  const result = await pool.query<{ id: string }>(
    `SELECT id FROM notifications
      WHERE id = $1 AND notification_type = 'production.request_close'
        AND recipient_union_id = $2 AND entity_type = 'production_order' AND entity_id = $3
      LIMIT 1`,
    [input.notificationId, input.operatorUnionId, input.orderId],
  )
  return Boolean(result.rows[0])
}

function resultCard(input: {
  decision: ProductionCloseDecision | 'stale'
  order: CloseOrderRow
  config: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'>
  reason?: string | null
  reviewerName?: string | null
}) {
  return buildProductionCloseResultCard({
    decision: input.decision,
    recordId: input.order.business_id || input.order.id,
    sku: input.order.sku,
    requesterName: input.order.requester_name || input.order.close_requested_by_union_id,
    reviewerName: input.reviewerName || input.order.reviewer_name,
    reviewedAt: input.decision === 'stale' ? null : input.order.close_reviewed_at,
    reason: input.reason ?? input.order.close_review_note,
    actionUrl: productionEntityUrl(input.config, input.order.id),
  })
}

export async function handleProductionCloseCardAction(
  pool: Pool,
  config: AppConfig,
  body: unknown,
  log?: CardLog,
) {
  const parsed = parseProductionCloseCardAction(body)
  if (!parsed) return cardActionResponse('error', '无法确认结单审核操作，请使用飞书账号重试。')

  const reviewer = await loadReviewer(pool, parsed.operatorUnionId)
  if (!reviewer) return cardActionResponse('error', '只有有效的生产结单审核人可以处理该申请。')

  if (!(await notificationBelongsToOperator(pool, parsed))) {
    return cardActionResponse('error', '该审核卡片与当前账号或生产单不匹配，请从本人收到的通知处理。')
  }

  const current = await loadCloseOrder(pool, parsed.orderId)
  if (!current) return cardActionResponse('error', '生产单不存在或已被删除。')
  if (current.close_status !== '待审核' || current.workflow_status === '已结单') {
    return cardActionResponse(
      'info',
      '该结单申请已处理或当前状态已变化。',
      resultCard({ decision: 'stale', order: current, config }),
    )
  }

  const reason = parsed.reason.trim()
  if (parsed.decision === 'reject' && !reason) {
    return cardActionResponse('error', '拒绝结单时请先填写审核意见。')
  }

  try {
    await applyProductionAction(
      pool,
      parsed.orderId,
      {
        userId: reviewer.id,
        unionId: parsed.operatorUnionId,
        name: reviewer.name,
        actingAsRole: null,
        grayEnabled: true,
      },
      parsed.decision === 'approve' ? 'approve_close' : 'reject_close',
      { reason: reason || undefined, closeReviewCard: true },
      config.PRODUCTION_WORKSPACE_TEST_ONLY,
      config,
    )
  } catch (error) {
    if (error instanceof Error && error.message === 'production_order_action_forbidden') {
      return cardActionResponse('error', '当前结单申请已无法处理，请刷新生产单核对状态。')
    }
    throw error
  }

  const updated = await loadCloseOrder(pool, parsed.orderId)
  if (!updated) return cardActionResponse('error', '生产单不存在或已被删除。')

  const notificationError = await notifyProductionCloseAction(pool, config, {
    orderId: parsed.orderId,
    action: parsed.decision === 'approve' ? 'approve_close' : 'reject_close',
    actorUnionId: parsed.operatorUnionId,
    actorName: reviewer.name,
    reason: reason || undefined,
  })
  if (notificationError) {
    log?.error(
      { err: notificationError, orderId: parsed.orderId, decision: parsed.decision },
      'Production close result notification could not be queued',
    )
  }

  return cardActionResponse(
    'success',
    parsed.decision === 'approve' ? '已通过结单，生产流程已结束。' : '已拒绝结单申请。',
    resultCard({
      decision: parsed.decision,
      order: updated,
      config,
      reason: reason || updated.close_review_note,
      reviewerName: reviewer.name,
    }),
  )
}
