import assert from 'node:assert/strict'
import test from 'node:test'
import {
  commentApprovalLabel,
  commentArchiveRevision,
  commentContentMutationError,
  commentEditFingerprint,
  commentListVisibleSql,
  isWithdrawnCommentVisible,
  parseKeepAttachmentIds,
  updateOwnedCommentContent,
  withdrawOwnedComment,
  withdrawnCommentVisibleSql,
} from './comment-lifecycle.js'

test('approval comments include the workflow node and concrete operation', () => {
  assert.equal(commentApprovalLabel('return', 'production'), '业务确认CAD图 · 退回重画')
  assert.equal(commentApprovalLabel('return_to_step', 'production'), '生产单退回 · 退回前置节点')
  assert.equal(commentApprovalLabel('confirm_cad:重画', 'production'), '业务确认CAD图 · 退回重画')
  assert.equal(commentApprovalLabel('confirm_cad:作废', 'production'), '业务确认CAD图 · 申请作废')
  assert.equal(commentApprovalLabel('void', 'production'), '生产单作废 · 申请作废')
  assert.equal(commentApprovalLabel('void:direct', 'production'), '生产单作废 · 直接作废')
  assert.equal(commentApprovalLabel('confirm_void', 'production'), '跟单确认是否作废 · 确认作废')
  assert.equal(commentApprovalLabel('return', 'labor'), '工费审核 · 退回报价')
})

test('mold approval comments identify confirmation and avoid guessing old submission roles', () => {
  assert.equal(commentApprovalLabel('confirm_mold', 'production'), '业务确认版种影像 · 确认版种')
  // Comments carry no workflow snapshot: the same action was historically submitted by sales.
  assert.equal(commentApprovalLabel('submit_mold_photos', 'production'), '版种影像 · 提交影像')
})

test('withdrawn comments are visible only to the author or an actual super admin', () => {
  assert.equal(isWithdrawnCommentVisible(null, 'on-a', 'on-b', false), true)
  assert.equal(isWithdrawnCommentVisible('2026-09-17T01:00:00.000Z', 'on-a', 'on-a', false), true)
  assert.equal(isWithdrawnCommentVisible('2026-09-17T01:00:00.000Z', 'on-a', 'on-b', false), false)
  assert.equal(isWithdrawnCommentVisible('2026-09-17T01:00:00.000Z', 'on-a', 'on-b', true), true)
  assert.equal(isWithdrawnCommentVisible('2026-09-17T01:00:00.000Z', 'on-a', null, false), false)
})

test('list visibility SQL requires private and withdrawn checks', () => {
  assert.match(withdrawnCommentVisibleSql('c', '$2', '$3'), /c\.withdrawn_at IS NULL/)
  assert.match(commentListVisibleSql('c', '$2', '$3'), /comment_type <> 'private'/)
  assert.match(commentListVisibleSql('c', '$2', '$3'), /source_key = 'legacy_quote_details'/)
  assert.match(commentListVisibleSql('c', '$2', '$3'), /withdrawn_at IS NULL/)
})

test('only authors can change ordinary and copied sync comments', () => {
  assert.equal(commentContentMutationError({ isAuthor: true }), null)
  assert.equal(commentContentMutationError({ isAuthor: false }), 'comment_update_forbidden')
  assert.equal(commentContentMutationError({ isAuthor: true, approvalAction: 'return' }), 'comment_not_editable')
  assert.equal(commentContentMutationError({ isAuthor: true, commentType: 'business_note' }), 'comment_not_editable')
  assert.equal(commentContentMutationError({ isAuthor: true, commentType: 'follower_note' }), 'comment_not_editable')
  assert.equal(commentContentMutationError({ isAuthor: true, commentType: 'quoter_note', sourceKey: 'quote_sync:quote:original' }), null)
  assert.equal(commentContentMutationError({ isAuthor: true, commentType: 'private', sourceKey: 'quote_sync:quote:original' }), null)
  assert.equal(commentContentMutationError({ isAuthor: false, commentType: 'quoter_note', sourceKey: 'quote_sync:quote:original' }), 'comment_update_forbidden')
  assert.equal(commentContentMutationError({ isAuthor: true, commentType: 'general', sourceKey: 'quote_sync:quote:original' }), 'comment_not_editable')
  assert.equal(commentContentMutationError({ isAuthor: true, sourceKey: 'legacy_quote_details' }), 'comment_not_editable')
  assert.equal(commentContentMutationError({ isAuthor: true, sourceKey: 'business_note' }), 'comment_not_editable')
})

test('comment mutation revisions distinguish edits from withdrawals', () => {
  assert.equal(commentArchiveRevision('edit', new Date('2026-09-17T02:00:00.000Z')), 'edit:2026-09-17T02:00:00.000Z')
  assert.notEqual(
    commentArchiveRevision('edit', '2026-09-17T02:00:00.000Z'),
    commentArchiveRevision('withdraw', '2026-09-17T02:00:00.000Z'),
  )
})

test('parses keepAttachmentIds and fingerprints comment edits', () => {
  assert.equal(parseKeepAttachmentIds(undefined), undefined)
  assert.deepEqual(parseKeepAttachmentIds('["11111111-1111-4111-8111-111111111111"]'), ['11111111-1111-4111-8111-111111111111'])
  assert.equal(parseKeepAttachmentIds('["bad"]'), null)
  const files = [{ filename: 'a.png', mimetype: 'image/png', buffer: Buffer.from('a') }]
  const first = commentEditFingerprint('c1', 'hello', [], ['11111111-1111-4111-8111-111111111111'], files)
  assert.equal(first, commentEditFingerprint('c1', 'hello', [], ['11111111-1111-4111-8111-111111111111'], files))
  assert.notEqual(first, commentEditFingerprint('c2', 'hello', [], ['11111111-1111-4111-8111-111111111111'], files))
})

test('withdrawOwnedComment rejects other authors and is idempotent', async () => {
  const queries: string[] = []
  const pool = {
    query: async (sql: string) => {
      queries.push(sql)
      if (sql.includes('SELECT author_union_id')) {
        return { rows: [{ author_union_id: 'on-author', approval_action: null, comment_type: 'general', withdrawn_at: null }] }
      }
      return { rows: [{ withdrawn_at: new Date('2026-09-17T03:00:00.000Z'), comment_type: 'general' }] }
    },
  }
  const forbidden = await withdrawOwnedComment(pool as never, {
    table: 'quote_comments',
    recordColumn: 'quote_id',
    commentId: 'c1',
    recordId: 'q1',
    authorUnionId: 'on-other',
  })
  assert.equal(forbidden.status, 403)
  assert.equal(forbidden.error, 'comment_update_forbidden')
  assert.equal(queries.some((sql) => sql.includes('UPDATE')), false)

  const withdrawn = await withdrawOwnedComment(pool as never, {
    table: 'quote_comments',
    recordColumn: 'quote_id',
    commentId: 'c1',
    recordId: 'q1',
    authorUnionId: 'on-author',
  })
  assert.equal(withdrawn.status, 200)
  assert.equal(queries.some((sql) => sql.includes('SET withdrawn_at = now()')), true)
})

test('author can withdraw a copied sync note', async () => {
  const queries: string[] = []
  const pool = {
    query: async (sql: string) => {
      queries.push(sql)
      if (sql.includes('SELECT author_union_id')) return { rows: [{ author_union_id: 'on-author', approval_action: null, comment_type: 'quoter_note', source_key: 'quote_sync:quote:original', withdrawn_at: null }] }
      return { rows: [{ withdrawn_at: new Date('2026-09-17T03:00:00.000Z'), comment_type: 'quoter_note' }] }
    },
  }
  const result = await withdrawOwnedComment(pool as never, {
    table: 'quote_comments', recordColumn: 'quote_id', commentId: 'copy', recordId: 'target', authorUnionId: 'on-author',
  })
  assert.equal(result.status, 200)
  assert.equal(queries.some((sql) => sql.includes('SET withdrawn_at = now()')), true)
})

test('updateOwnedCommentContent restores withdrawn comments and rejects approval records', async () => {
  const queries: string[] = []
  const client = {
    query: async (sql: string) => {
      queries.push(sql)
      if (sql.includes('SELECT author_union_id')) {
        return { rows: [{ author_union_id: 'on-author', approval_action: 'approve', comment_type: 'general' }] }
      }
      return { rows: [] }
    },
  }
  const locked = await updateOwnedCommentContent(client, {
    table: 'quote_comments',
    recordColumn: 'quote_id',
    attachmentTable: 'quote_comment_attachments',
    mentionTable: 'quote_comment_mentions',
    commentId: 'c1',
    recordId: 'q1',
    authorUnionId: 'on-author',
    body: '改',
    mentions: [],
    keepAttachmentIds: [],
    files: [],
    storageDirId: 'q1',
    businessDataDir: '.',
    writtenPaths: [],
  })
  assert.equal(locked.status, 400)
  assert.equal(locked.error, 'comment_not_editable')

  const writable = {
    query: async (sql: string) => {
      if (sql.includes('SELECT author_union_id')) {
        return { rows: [{ author_union_id: 'on-author', approval_action: null, comment_type: 'quoter_note', source_key: 'quote_sync:quote:original' }] }
      }
      if (sql.includes('SELECT asset_id')) return { rows: [] }
      if (sql.includes('UPDATE')) return { rows: [{ edited_at: new Date('2026-09-17T04:00:00.000Z'), comment_type: 'quoter_note' }] }
      return { rows: [] }
    },
  }
  const updated = await updateOwnedCommentContent(writable, {
    table: 'quote_comments',
    recordColumn: 'quote_id',
    attachmentTable: 'quote_comment_attachments',
    mentionTable: 'quote_comment_mentions',
    commentId: 'c1',
    recordId: 'q1',
    authorUnionId: 'on-author',
    body: '改过',
    mentions: [],
    keepAttachmentIds: [],
    files: [],
    storageDirId: 'q1',
    businessDataDir: '.',
    writtenPaths: [],
  })
  assert.equal(updated.status, 200)
  assert.equal(updated.commentType, 'quoter_note')
})
