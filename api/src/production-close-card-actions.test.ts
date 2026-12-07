import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { handleProductionCloseCardAction } from './production-close-card-actions.js'

const orderId = '11111111-1111-4111-8111-111111111111'
const notificationId = '22222222-2222-4222-8222-222222222222'
const config = loadConfig({ NODE_ENV: 'test' })

function body(decision: 'approve' | 'reject', reason = '') {
  return {
    header: { event_id: 'evt-close', event_type: 'card.action.trigger' },
    event: {
      operator: { union_id: 'on_closer' },
      action: {
        value: { kind: 'production_close_review', decision, orderId, notificationId },
        ...(reason ? { form_value: { reason } } : {}),
      },
    },
  }
}

function order(overrides: Record<string, unknown> = {}) {
  return {
    id: orderId,
    business_id: 'SC202612070001',
    sku: '111',
    workflow_status: '待确认供应商',
    close_status: '待审核',
    close_requested_by_union_id: 'on_follower',
    close_request_note: '客户取消剩余数量',
    close_review_note: null,
    close_reviewed_by_union_id: null,
    close_reviewed_at: null,
    requester_name: '黄彬琳',
    reviewer_name: null,
    ...overrides,
  }
}

test('close card action rejects users without the production closer role', async () => {
  const pool = { query: async () => ({ rows: [] }) } as unknown as Pool
  const response = await handleProductionCloseCardAction(pool, config, body('approve'))
  assert.equal((response as { toast: { type: string } }).toast.type, 'error')
  assert.match((response as { toast: { content: string } }).toast.content, /生产结单审核人/)
})

test('close card action binds the notification to the current reviewer', async () => {
  const pool = { query: async (sql: string) => {
    if (sql.includes("r.code = 'production_closer'")) return { rows: [{ id: 'user-closer', name: '曾小芳' }] }
    if (sql.includes('FROM notifications')) return { rows: [] }
    return { rows: [] }
  } } as unknown as Pool
  const response = await handleProductionCloseCardAction(pool, config, body('approve'))
  assert.equal((response as { toast: { type: string } }).toast.type, 'error')
  assert.match((response as { toast: { content: string } }).toast.content, /不匹配/)
})

test('close card action requires a reason before rejecting', async () => {
  let applyReads = 0
  const pool = { query: async (sql: string) => {
    if (sql.includes("r.code = 'production_closer'")) return { rows: [{ id: 'user-closer', name: '曾小芳' }] }
    if (sql.includes('FROM notifications')) return { rows: [{ id: notificationId }] }
    if (sql.includes('FROM production_orders')) return { rows: [order()] }
    applyReads += 1
    return { rows: [] }
  } } as unknown as Pool
  const response = await handleProductionCloseCardAction(pool, config, body('reject'))
  assert.equal((response as { toast: { type: string } }).toast.type, 'error')
  assert.match((response as { toast: { content: string } }).toast.content, /拒绝结单时请先填写审核意见/)
  assert.equal(applyReads, 0)
})

test('close card action replaces a stale card without changing the order', async () => {
  const pool = { query: async (sql: string) => {
    if (sql.includes("r.code = 'production_closer'")) return { rows: [{ id: 'user-closer', name: '曾小芳' }] }
    if (sql.includes('FROM notifications')) return { rows: [{ id: notificationId }] }
    if (sql.includes('FROM production_orders')) return { rows: [order({ close_status: '已通过', workflow_status: '已结单' })] }
    return { rows: [] }
  } } as unknown as Pool
  const response = await handleProductionCloseCardAction(pool, config, body('approve')) as {
    toast: { type: string }
    card?: { data: Record<string, unknown> }
  }
  assert.equal(response.toast.type, 'info')
  assert.match(JSON.stringify(response.card), /结单申请已处理/)
  assert.doesNotMatch(JSON.stringify(response.card), /通过结单|拒绝结单/)
})
