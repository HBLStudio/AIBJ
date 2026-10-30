import assert from 'node:assert/strict'
import test from 'node:test'
import { isSystemNotification, type QuoteComment } from './commentModel'

const comment: QuoteComment = {
  id: 'comment-1', authorName: '测试用户', authorUnionId: 'test-union',
  body: '评论内容', createdAt: '2026-10-30T09:00:00.000Z', attachments: [], mentions: [],
}

test('notification source keys select the system notification tab regardless of comment type or linked source', () => {
  assert.equal(isSystemNotification({ ...comment, sourceKey: 'notification:n-1', commentType: 'private' }), true)
  assert.equal(isSystemNotification({ ...comment, sourceKey: 'notification:n-2', source: 'quote' }), true)
  assert.equal(isSystemNotification({ ...comment, sourceKey: 'notification:n-3', commentType: 'general' }), true)
})

test('human comments, synced notes, and approval reasons stay in the comment tab', () => {
  for (const sourceKey of [undefined, null, '', 'quote_sync:quote:original', 'legacy_quote_details', 'business_note', 'follower_note', 'notification-other']) {
    assert.equal(isSystemNotification({ ...comment, sourceKey }), false)
  }
  assert.equal(isSystemNotification({ ...comment, commentType: 'private' }), false)
  assert.equal(isSystemNotification({ ...comment, authorName: '系统' }), false)
  assert.equal(isSystemNotification({ ...comment, approvalAction: 'return', approvalLabel: '退回' }), false)
})
