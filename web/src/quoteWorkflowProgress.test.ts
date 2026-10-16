import assert from 'node:assert/strict'
import test from 'node:test'
import { quoteWorkflowProgress, quoteWorkflowStepDetails } from './quoteWorkflowProgress'

test('maps quote statuses onto create-submit-approve or create-submit-return', () => {
  const confirmation = quoteWorkflowProgress('业务确认')
  assert.deepEqual(confirmation.steps.map((step) => step.label), ['创建', '提交', '通过'])
  assert.equal(confirmation.label, '业务确认')
  assert.equal(confirmation.returned, false)
  assert.deepEqual(confirmation.states, ['complete', 'current', 'pending'])

  const review = quoteWorkflowProgress('报价审核')
  assert.equal(review.label, '报价审核')
  assert.deepEqual(review.steps.map((step) => step.id), ['created', 'submitted', 'approved'])
  assert.deepEqual(review.states, ['complete', 'complete', 'current'])

  const approved = quoteWorkflowProgress('审核通过')
  assert.equal(approved.label, '审核通过')
  assert.deepEqual(approved.states, ['complete', 'complete', 'complete'])

  const returned = quoteWorkflowProgress('退回业务')
  assert.equal(returned.label, '退回业务')
  assert.equal(returned.returned, true)
  assert.deepEqual(returned.steps.map((step) => step.label), ['创建', '提交', '退回'])
  assert.deepEqual(returned.states, ['complete', 'complete', 'current'])
})

test('treats unknown or english status codes as the matching workflow step', () => {
  assert.deepEqual(quoteWorkflowProgress('quote_review').states, ['complete', 'complete', 'current'])
  assert.deepEqual(quoteWorkflowProgress('approved').states, ['complete', 'complete', 'complete'])
  assert.equal(quoteWorkflowProgress('returned').label, '退回业务')
  assert.deepEqual(quoteWorkflowProgress('').states, ['complete', 'current', 'pending'])
  assert.equal(quoteWorkflowProgress('草稿').label, '业务确认')
})

test('binds create/submit/approve/return times and actors onto each node', () => {
  const approved = quoteWorkflowStepDetails({
    status: '审核通过',
    createdAt: '2026-09-01T09:00:00.000Z',
    submittedAt: '2026-09-02T04:00:00.000Z',
    approvedAt: '2026-09-03T02:20:22.000Z',
    createdBy: { name: '业务员甲', unionId: 'on_sales', avatarUrl: '/sales.png' },
    submittedBy: { name: '业务员甲', unionId: 'on_sales', avatarUrl: '/sales.png' },
    approvedBy: { name: '报价员乙', unionId: 'on_quoter', avatarUrl: '/quoter.png' },
  })
  assert.deepEqual(approved.items.map((item) => ({ id: item.id, actor: item.actor, unionId: item.person?.unionId, at: item.at })), [
    { id: 'created', actor: '业务员甲', unionId: 'on_sales', at: '2026-09-01T09:00:00.000Z' },
    { id: 'submitted', actor: '业务员甲', unionId: 'on_sales', at: '2026-09-02T04:00:00.000Z' },
    { id: 'approved', actor: '报价员乙', unionId: 'on_quoter', at: '2026-09-03T02:20:22.000Z' },
  ])

  const returned = quoteWorkflowStepDetails({
    status: '退回业务',
    createdAt: '2026-09-01T09:00:00.000Z',
    submittedAt: '2026-09-02T04:00:00.000Z',
    returnedAt: '2026-09-04T03:00:00.000Z',
    createdBy: { name: '业务员甲', unionId: 'on_sales' },
    returnedBy: { name: '报价员乙', unionId: 'on_quoter' },
  })
  assert.equal(returned.items[2]?.id, 'returned')
  assert.equal(returned.items[2]?.actor, '报价员乙')
  assert.equal(returned.items[2]?.person?.unionId, 'on_quoter')
  assert.equal(returned.items[2]?.at, '2026-09-04T03:00:00.000Z')
  assert.equal(returned.items[1]?.actor, '业务员甲')
  assert.equal(returned.items[1]?.person?.unionId, 'on_sales')
})

test('falls back submit actor to creator once the quote has left 业务确认', () => {
  const review = quoteWorkflowStepDetails({
    status: '报价审核',
    createdAt: '2026-09-01T09:00:00.000Z',
    createdBy: { name: '业务员甲', unionId: 'on_sales', avatarUrl: '/sales.png' },
  })
  assert.equal(review.items[1]?.id, 'submitted')
  assert.equal(review.items[1]?.actor, '业务员甲')
  assert.equal(review.items[1]?.person?.unionId, 'on_sales')
  assert.equal(review.items[1]?.person?.avatarUrl, '/sales.png')

  const confirmation = quoteWorkflowStepDetails({
    status: '业务确认',
    createdAt: '2026-09-01T09:00:00.000Z',
    createdBy: { name: '业务员甲', unionId: 'on_sales' },
  })
  assert.equal(confirmation.items[1]?.actor, '')
  assert.equal(confirmation.items[1]?.person, null)
})

test('falls back approve actor to quoter once the quote is 审核通过', () => {
  const approved = quoteWorkflowStepDetails({
    status: '审核通过',
    createdAt: '2026-09-01T09:00:00.000Z',
    createdBy: { name: '业务员甲', unionId: 'on_sales' },
    quoter: { name: '报价员乙', unionId: 'on_quoter', avatarUrl: '/quoter.png' },
  })
  assert.equal(approved.items[2]?.id, 'approved')
  assert.equal(approved.items[2]?.actor, '报价员乙')
  assert.equal(approved.items[2]?.person?.unionId, 'on_quoter')
  assert.equal(approved.items[2]?.person?.avatarUrl, '/quoter.png')

  const review = quoteWorkflowStepDetails({
    status: '报价审核',
    createdBy: { name: '业务员甲', unionId: 'on_sales' },
    quoter: { name: '报价员乙', unionId: 'on_quoter' },
  })
  assert.equal(review.items[2]?.actor, '')
  assert.equal(review.items[2]?.person, null)
})
