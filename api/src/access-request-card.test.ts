import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildAccessRequestCard,
  buildAccessRequestResultCard,
  cardActionResponse,
  hasWebWorkspaceRole,
  parseCardActionTrigger,
  requestableRole,
} from './access-request-card.js'

test('maps requestable roles and web workspace access', () => {
  assert.equal(requestableRole('sales')?.name, '业务员')
  assert.equal(requestableRole('super_admin'), null)
  assert.equal(requestableRole('order_follower')?.name, '跟单员')
  assert.equal(requestableRole('design_dev'), null)
  assert.equal(hasWebWorkspaceRole(['order_follower']), true)
  assert.equal(hasWebWorkspaceRole(['sales']), true)
  assert.equal(hasWebWorkspaceRole(['labor_fee_reader']), true)
  assert.equal(hasWebWorkspaceRole(['design_dev']), true)
  assert.equal(hasWebWorkspaceRole(['workspace_reader']), true)
  assert.equal(hasWebWorkspaceRole(['workspace_editor']), true)
  assert.equal(requestableRole('labor_fee_reader'), null)
  assert.equal(requestableRole('production_reader'), null)
})

test('builds a card 2.0 review payload with approve and reject callbacks', () => {
  const card = buildAccessRequestCard({
    requestId: '11111111-1111-4111-8111-111111111111',
    applicantName: '测试申请人',
    roleName: '业务员',
    createdAt: '2026-09-11T02:00:00.000Z',
  })
  assert.equal(card.schema, '2.0')
  const body = JSON.stringify(card)
  assert.match(body, /同意开通/)
  assert.match(body, /拒绝/)
  assert.match(body, /11111111-1111-4111-8111-111111111111/)
  assert.match(body, /"action":"approve"/)
  assert.match(body, /"action":"reject"/)
})

test('parses card.action.trigger only when operator union_id is present', () => {
  const parsed = parseCardActionTrigger({
    header: { event_id: 'evt-1', event_type: 'card.action.trigger' },
    event: {
      operator: { union_id: 'on_reviewer' },
      action: { value: { action: 'approve', requestId: 'req-1' } },
    },
  })
  assert.deepEqual(parsed, { eventId: 'evt-1', operatorUnionId: 'on_reviewer', requestId: 'req-1', decision: 'approve' })
  assert.equal(parseCardActionTrigger({
    header: { event_type: 'card.action.trigger' },
    event: { operator: { open_id: 'ou_reviewer' }, action: { value: { action: 'approve', requestId: 'req-1' } } },
  }), null)
  assert.equal(parseCardActionTrigger({
    header: { event_type: 'drive.file.bitable_record_changed_v1' },
    event: { operator: { union_id: 'on_reviewer' }, action: { value: { action: 'approve', requestId: 'req-1' } } },
  }), null)
})

test('parses stringified callback values and reject decisions', () => {
  const parsed = parseCardActionTrigger({
    header: { event_id: 'evt-2', event_type: 'card.action.trigger' },
    event: {
      operator: { union_id: 'on_reviewer' },
      action: { value: JSON.stringify({ action: 'reject', requestId: 'req-2' }) },
    },
  })
  assert.equal(parsed?.decision, 'reject')
  assert.equal(parsed?.requestId, 'req-2')
})

test('card action response includes toast and optional replacement card', () => {
  const card = buildAccessRequestResultCard({
    requestId: 'req-1',
    applicantName: '测试申请人',
    roleName: '业务员',
    createdAt: new Date('2026-09-11T02:00:00.000Z'),
    decision: 'approved',
    reviewerName: '黄彬琳',
  })
  const response = cardActionResponse('success', '已同意，系统正在开通权限。', card)
  assert.equal(response.toast.type, 'success')
  assert.equal(response.card?.type, 'raw')
  const header = (response.card?.data as { header?: { template?: string } } | undefined)?.header
  assert.equal(header?.template, 'green')
})
