import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { feishuCreateMessageBody, feishuTextNotificationUuid } from './feishu-im-message.js'

test('Feishu create-message uuid is a body field within 50 characters', () => {
  const body = feishuCreateMessageBody({
    receiveId: 'oc_a9239afd1d1c7df30522e7a924006f9e',
    msgType: 'interactive',
    content: '{"schema":"2.0"}',
    uuid: 'abc123',
  })
  assert.deepEqual(body, {
    receive_id: 'oc_a9239afd1d1c7df30522e7a924006f9e',
    msg_type: 'interactive',
    content: '{"schema":"2.0"}',
    uuid: 'abc123',
  })
  assert.throws(
    () => feishuCreateMessageBody({ receiveId: 'oc_x', msgType: 'text', content: '{}', uuid: 'x'.repeat(51) }),
    /feishu_message_uuid_invalid/,
  )
  assert.throws(
    () => feishuCreateMessageBody({ receiveId: 'oc_x', msgType: 'text', content: '{}', uuid: '   ' }),
    /feishu_message_uuid_invalid/,
  )
})

test('text notification uuids stay within 50 characters', () => {
  const notificationId = '00000000-0000-4000-8000-000000000000'
  const types = [
    'quote.comment',
    'quote.recognition_success',
    'quote.approve',
    'quote.return',
    'quote.transfer',
    'quote.approved_updated',
    'labor.comment',
    'alert.aggregate.summary',
    'quote.recognition_timeout',
    'quote.pre_recognition',
    'production.confirm_order',
    'production.procurement_ordered',
    'production.comment',
    'supplier.roster.purchaser_departed',
    'supplier.roster.duplicates',
    'contract.return_modification',
    'labor.return_modification',
    'labor.update_labor',
  ]
  assert.equal(feishuTextNotificationUuid('quote.comment', notificationId), `aibj-comment-${notificationId}`)
  for (const type of types) {
    const uuid = feishuTextNotificationUuid(type, notificationId)
    assert.equal(uuid.length <= 50, true, type)
  }
  assert.equal(feishuTextNotificationUuid('alert.aggregate.summary', notificationId).startsWith('aibj-agg-'), true)
  assert.equal(feishuTextNotificationUuid('production.confirm_order', notificationId).startsWith('aibj-po-'), true)
  assert.equal(feishuTextNotificationUuid('contract.return_modification', notificationId).startsWith('aibj-crm-'), true)
  assert.equal(feishuTextNotificationUuid('labor.return_modification', notificationId).startsWith('aibj-lrm-'), true)
  assert.equal(feishuTextNotificationUuid('labor.update_labor', notificationId).startsWith('aibj-lul-'), true)
  assert.throws(() => feishuTextNotificationUuid('quote.unknown', notificationId), /feishu_notification_uuid_prefix_missing/)
  assert.throws(() => feishuTextNotificationUuid('quote.comment', '   '), /feishu_message_uuid_invalid/)
})

test('interactive and text senders pass uuid in the body, not the query', async () => {
  const source = await readFile(new URL('./feishu-notification-delivery.ts', import.meta.url), 'utf8')
  assert.match(source, /feishuCreateMessageBody/)
  assert.doesNotMatch(source, /searchParams\.set\('uuid'/)
})
