import assert from 'node:assert/strict'
import test from 'node:test'
import { canMutateCommentContent, canPrivatizeComment, commentApprovalTone, commentCardClassName, type QuoteComment } from './commentModel'

const base: QuoteComment = {
  id: 'c1',
  authorName: '业务员',
  authorUnionId: 'on-me',
  body: 'hello',
  commentType: 'general',
  createdAt: '2026-09-17T01:00:00.000Z',
  attachments: [],
  mentions: [],
}

test('authors can edit or withdraw copied sync notes but not protected comments', () => {
  assert.equal(canMutateCommentContent(base, 'on-me', true), true)
  assert.equal(canMutateCommentContent(base, 'on-other', true), false)
  assert.equal(canMutateCommentContent({ ...base, approvalAction: 'return' }, 'on-me', true), false)
  assert.equal(canMutateCommentContent({ ...base, commentType: 'business_note' }, 'on-me', true), false)
  assert.equal(canMutateCommentContent({ ...base, commentType: 'quoter_note', sourceKey: 'quote_sync:quote:original' }, 'on-me', true), true)
  assert.equal(canMutateCommentContent({ ...base, commentType: 'private', sourceKey: 'quote_sync:quote:original' }, 'on-me', true), true)
  assert.equal(canMutateCommentContent({ ...base, sourceKey: 'quote_sync:quote:original' }, 'on-other', true), false)
  assert.equal(canMutateCommentContent({ ...base, sourceKey: 'quote_sync:quote:original' }, 'on-me', true), false)
  assert.equal(canMutateCommentContent({ ...base, sourceKey: 'legacy_quote_details' }, 'on-me', true), false)
  assert.equal(canMutateCommentContent({ ...base, source: 'quote' }, 'on-me', true), true)
  assert.equal(canMutateCommentContent(base, 'on-me', false), false)
})

test('privatize stays available for own non-synced comments', () => {
  assert.equal(canPrivatizeComment(base, 'on-me', true), true)
  assert.equal(canPrivatizeComment({ ...base, commentType: 'private' }, 'on-me', true), false)
  assert.equal(canPrivatizeComment({ ...base, source: 'quote' }, 'on-me', true), true)
  assert.equal(canPrivatizeComment({ ...base, commentType: 'quoter_note', sourceKey: 'quote_sync:quote:original' }, 'on-me', true), false)
  assert.equal(canPrivatizeComment({ ...base, source: 'quote', commentType: 'business_note' }, 'on-me', true), false)
})

test('comment cards use withdrawn and edited borders', () => {
  assert.match(commentCardClassName({ ...base, withdrawnAt: '2026-09-17T02:00:00.000Z' }), /border-danger-border/)
  assert.match(commentCardClassName({ ...base, editedAt: '2026-09-17T02:00:00.000Z' }), /#ead9a0/)
  assert.match(commentCardClassName(base), /border-border-subtle/)
  assert.match(commentCardClassName({ ...base, withdrawnAt: '2026-09-17T02:00:00.000Z', editedAt: '2026-09-17T01:00:00.000Z' }), /border-danger-border/)
})

test('approval tone follows the semantic outcome', () => {
  assert.equal(commentApprovalTone({ approvalAction: 'confirm_cad:重画', approvalLabel: '业务确认CAD · 退回重画' }), 'warning')
  assert.equal(commentApprovalTone({ approvalAction: 'confirm_cad:作废', approvalLabel: '业务确认CAD · 申请作废' }), 'warning')
  assert.equal(commentApprovalTone({ approvalAction: 'confirm_void', approvalLabel: '跟单确认是否作废 · 确认作废' }), 'danger')
  assert.equal(commentApprovalTone({ approvalAction: 'void:direct', approvalLabel: '生产单作废 · 直接作废' }), 'danger')
  assert.equal(commentApprovalTone({ approvalAction: 'confirm_cad:可生产', approvalLabel: '业务确认CAD · 确认可生产' }), 'success')
})
