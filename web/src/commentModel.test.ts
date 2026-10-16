import assert from 'node:assert/strict'
import test from 'node:test'
import { canMutateCommentContent, canPrivatizeComment, commentCardClassName, type QuoteComment } from './commentModel'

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

test('only the author can edit or withdraw ordinary comments', () => {
  assert.equal(canMutateCommentContent(base, 'on-me', true), true)
  assert.equal(canMutateCommentContent(base, 'on-other', true), false)
  assert.equal(canMutateCommentContent({ ...base, approvalAction: 'return' }, 'on-me', true), false)
  assert.equal(canMutateCommentContent({ ...base, commentType: 'business_note' }, 'on-me', true), false)
  assert.equal(canMutateCommentContent({ ...base, sourceKey: 'legacy_quote_details' }, 'on-me', true), false)
  assert.equal(canMutateCommentContent({ ...base, source: 'quote' }, 'on-me', true), true)
  assert.equal(canMutateCommentContent(base, 'on-me', false), false)
})

test('privatize stays available for own non-synced comments', () => {
  assert.equal(canPrivatizeComment(base, 'on-me', true), true)
  assert.equal(canPrivatizeComment({ ...base, commentType: 'private' }, 'on-me', true), false)
  assert.equal(canPrivatizeComment({ ...base, source: 'quote' }, 'on-me', true), true)
  assert.equal(canPrivatizeComment({ ...base, source: 'quote', commentType: 'business_note' }, 'on-me', true), false)
})

test('comment cards use withdrawn and edited borders', () => {
  assert.match(commentCardClassName({ ...base, withdrawnAt: '2026-09-17T02:00:00.000Z' }), /#f0c5bb/)
  assert.match(commentCardClassName({ ...base, editedAt: '2026-09-17T02:00:00.000Z' }), /#ead9a0/)
  assert.match(commentCardClassName(base), /#e5ebec/)
  assert.match(commentCardClassName({ ...base, withdrawnAt: '2026-09-17T02:00:00.000Z', editedAt: '2026-09-17T01:00:00.000Z' }), /#f0c5bb/)
})
