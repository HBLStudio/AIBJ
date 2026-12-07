import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildProductionCloseRequestCard,
  buildProductionCloseResultCard,
  isProductionCloseCardAction,
  parseProductionCloseCardAction,
} from './production-close-card.js'

const orderId = '11111111-1111-4111-8111-111111111111'
const notificationId = '22222222-2222-4222-8222-222222222222'

test('close request card carries approve and reject callbacks with the reason form', () => {
  const card = buildProductionCloseRequestCard({
    notificationId,
    orderId,
    recordId: 'SC202612070001',
    body: '黄彬琳已为生产单提交结单申请。\n下一步：请核对生产单及关联工费、合同，选择通过或拒绝。',
    createdAt: '2026-12-07T06:03:21.975Z',
    requesterName: '黄彬琳',
    fields: [{ label: '业务 SKU', value: '111' }],
    actionUrl: 'https://example.test/production-orders/11111111-1111-4111-8111-111111111111',
  })
  const serialized = JSON.stringify(card)
  assert.match(serialized, /通过结单/)
  assert.match(serialized, /拒绝结单/)
  assert.match(serialized, /"name":"reason"/)
  assert.match(serialized, /"kind":"production_close_review"/)
  assert.match(serialized, /SC202612070001/)
  assert.match(serialized, /黄彬琳/)
  assert.match(serialized, /"max_length":1000/)
})

test('result card removes the review buttons and shows the decision', () => {
  const approved = buildProductionCloseResultCard({
    decision: 'approve',
    recordId: 'SC202612070001',
    sku: '111',
    requesterName: '黄彬琳',
    reviewerName: '曾小芳',
    reviewedAt: '2026-12-07T06:10:00.000Z',
    reason: '资料已核对',
  })
  const rejected = buildProductionCloseResultCard({
    decision: 'reject',
    recordId: 'SC202612070001',
    requesterName: '黄彬琳',
    reviewerName: '曾小芳',
    reviewedAt: '2026-12-07T06:10:00.000Z',
    reason: '尾数未完成',
  })
  assert.match(JSON.stringify(approved), /生产单已结单/)
  assert.match(JSON.stringify(rejected), /结单申请已拒绝/)
  for (const card of [approved, rejected]) {
    const serialized = JSON.stringify(card)
    assert.doesNotMatch(serialized, /通过结单|拒绝结单|production_close_review/)
  }
})

test('parses the card callback and the form reason', () => {
  const body = {
    header: { event_id: 'evt-close-1', event_type: 'card.action.trigger' },
    event: {
      operator: { union_id: 'on_closer' },
      action: {
        value: { kind: 'production_close_review', decision: 'reject', orderId, notificationId },
        form_value: { reason: '尾数未完成' },
      },
    },
  }
  assert.equal(isProductionCloseCardAction(body), true)
  assert.deepEqual(parseProductionCloseCardAction(body), {
    eventId: 'evt-close-1',
    operatorUnionId: 'on_closer',
    orderId,
    notificationId,
    decision: 'reject',
    reason: '尾数未完成',
  })
  const approveBody = {
    header: { event_id: 'evt-close-2', event_type: 'card.action.trigger' },
    event: {
      operator: { union_id: 'on_closer' },
      action: { value: JSON.stringify({ kind: 'production_close_review', decision: 'approve', orderId, notificationId }) },
    },
  }
  assert.equal(parseProductionCloseCardAction(approveBody)?.decision, 'approve')
  assert.equal(parseProductionCloseCardAction({ header: { event_type: 'card.action.trigger' }, event: { operator: { union_id: 'on_closer' }, action: { value: { kind: 'something_else' } } } }), null)
})
