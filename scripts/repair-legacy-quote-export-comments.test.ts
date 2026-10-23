import assert from 'node:assert/strict'
import test from 'node:test'
import { SOURCE_KEY } from './backfill-legacy-quote-export-comments.js'
import { assertRepairableComment } from './repair-legacy-quote-export-comments.js'

test('repair permits original or corrected content but rejects user edits and permission changes', () => {
  const original = { id: 'comment-id', quoteId: 'quote-id', recordId: 'record-id', authorUnionId: 'on-quoter',
    authorName: '报价员', body: '错误的新系统正文', commentType: 'general' as const, sourceKey: SOURCE_KEY }
  const corrected = { ...original, body: '正确的旧系统正文' }
  const actual = { id: original.id, quote_id: original.quoteId, source_key: SOURCE_KEY,
    author_union_id: original.authorUnionId, author_name: original.authorName,
    body: original.body, comment_type: 'general', approval_action: null, withdrawn_at: null }
  assert.doesNotThrow(() => assertRepairableComment(actual, original, corrected))
  assert.doesNotThrow(() => assertRepairableComment({ ...actual, body: corrected.body }, original, corrected))
  for (const patch of [{ body: '用户手工修改' }, { id: 'other' }, { source_key: 'legacy_quote_details' },
    { comment_type: 'private' }, { author_union_id: 'on-other' }, { withdrawn_at: new Date() }]) {
    assert.throws(() => assertRepairableComment({ ...actual, ...patch }, original, corrected))
  }
})
