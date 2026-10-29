import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canReadPrivateCommentsAcrossScope,
  commentBroadcasts,
  commentTypeChangeError,
  isPrivateCommentVisible,
  isQuoterMarkedCommentType,
  loadActiveQuoterUnionIds,
  parseCommentType,
  parseRequiredCommentType,
  privateCommentVisibleSql,
  updateOwnedCommentType,
} from './comment-privacy.js'

test('accepts ordinary, quoter-note, supplier-note and private comment types', () => {
  assert.equal(parseCommentType(undefined), 'general')
  assert.equal(parseCommentType(''), 'general')
  assert.equal(parseCommentType('quoter_note'), 'quoter_note')
  assert.equal(parseCommentType('supplier_note'), 'supplier_note')
  assert.equal(parseCommentType('private'), 'private')
  assert.equal(parseCommentType('unknown'), null)
  assert.equal(parseRequiredCommentType(undefined), null)
  assert.equal(parseRequiredCommentType('private'), 'private')
  assert.equal(isQuoterMarkedCommentType('quoter_note'), true)
  assert.equal(isQuoterMarkedCommentType('supplier_note'), true)
  assert.equal(isQuoterMarkedCommentType('private'), false)
})

test('private comments stay off the broadcast path', () => {
  assert.equal(commentBroadcasts('general'), true)
  assert.equal(commentBroadcasts('quoter_note'), true)
  assert.equal(commentBroadcasts('supplier_note'), true)
  assert.equal(commentBroadcasts('private'), false)
})

test('private comments are visible only to the author or an actual super admin', () => {
  assert.equal(isPrivateCommentVisible('general', 'on-a', 'on-b', false), true)
  assert.equal(isPrivateCommentVisible('private', 'on-a', 'on-a', false), true)
  assert.equal(isPrivateCommentVisible('private', 'on-a', 'on-b', false), false)
  assert.equal(isPrivateCommentVisible('private', 'on-a', 'on-b', true), true)
  assert.equal(isPrivateCommentVisible('private', 'on-a', null, false), false)
  assert.equal(isPrivateCommentVisible('private', 'on-a', 'on-b', false, { sourceKey: 'legacy_quote_details' }), true)
})

test('cross-scope private comment visibility comes from the active workspace policy', async () => {
  const queries: Array<{ sql: string; values?: unknown[] }> = []
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      queries.push({ sql, values })
      return { rows: values?.[0] === 'admin-id' && values?.[2] === 'comment.private.read' ? [{ code: 'super_admin' }] : [] }
    },
  } as never

  assert.equal(await canReadPrivateCommentsAcrossScope(pool, { userId: 'admin-id' }, 'quotation'), true)
  assert.equal(await canReadPrivateCommentsAcrossScope(pool, { userId: 'admin-without-policy' }, 'quotation'), false)
  assert.equal(await canReadPrivateCommentsAcrossScope(pool, { userId: 'admin-id', actingAsRole: 'sales' }, 'quotation'), false)
  assert.equal(queries.length, 3)
  assert.match(queries[0]!.sql, /permission_policies/)
  assert.match(queries[0]!.sql, /p\.is_published = true/)
  assert.match(queries[0]!.sql, /deny\.effect = 'deny'/)
})

test('bosses can see quoter private comments but not other private comments', () => {
  const quoterExtras = { viewerIsBoss: true, quoterUnionIds: ['on-quoter'], assignedQuoterUnionId: 'on-assigned' }
  assert.equal(isPrivateCommentVisible('private', 'on-quoter', 'on-boss', false, quoterExtras), true)
  assert.equal(isPrivateCommentVisible('private', 'on-assigned', 'on-boss', false, quoterExtras), true)
  assert.equal(isPrivateCommentVisible('private', 'on-other', 'on-boss', false, quoterExtras), false)
  assert.equal(isPrivateCommentVisible('private', 'on-quoter', 'on-reader', false, { viewerIsBoss: false, quoterUnionIds: ['on-quoter'] }), false)
  assert.equal(isPrivateCommentVisible('private', 'on-quoter', 'on-boss', false, { viewerIsBoss: true }), false)
})

test('authors can privatize their own comments but not synced notes', () => {
  assert.equal(commentTypeChangeError({
    isAuthor: true, currentType: 'general', nextType: 'private', canMarkQuoterNote: false,
  }), null)
  assert.equal(commentTypeChangeError({
    isAuthor: false, currentType: 'general', nextType: 'private', canMarkQuoterNote: false,
  }), 'comment_update_forbidden')
  assert.equal(commentTypeChangeError({
    isAuthor: true, currentType: 'business_note', nextType: 'private', canMarkQuoterNote: true,
  }), 'comment_type_locked')
  assert.equal(commentTypeChangeError({
    isAuthor: true, currentType: 'general', nextType: 'quoter_note', canMarkQuoterNote: false,
  }), 'quoter_comment_forbidden')
  assert.equal(commentTypeChangeError({
    isAuthor: true, currentType: 'general', nextType: 'supplier_note', canMarkQuoterNote: false,
  }), 'quoter_comment_forbidden')
  assert.equal(commentTypeChangeError({
    isAuthor: true, currentType: 'general', nextType: 'supplier_note', canMarkQuoterNote: true,
  }), null)
  assert.equal(commentTypeChangeError({
    isAuthor: true, currentType: 'private', nextType: 'general', canMarkQuoterNote: false, sourceKey: 'legacy_quote_details',
  }), 'comment_type_locked')
})

test('private visibility SQL keeps the comment on the record and gates by author or super admin', () => {
  assert.equal(
    privateCommentVisibleSql('c', '$2', '$3'),
    "((c.comment_type <> 'private' AND (c.source_key IS NULL OR c.source_key NOT LIKE 'notification:%')) OR (c.source_key LIKE 'notification:%' AND (to_jsonb(c)->>'visible_to_union_id') = $2) OR ((c.source_key IS NULL OR c.source_key NOT LIKE 'notification:%') AND (c.author_union_id = $2 OR $3::boolean OR c.source_key = 'legacy_quote_details')))",
  )
})

test('system notification comments are visible only to their notification recipient', () => {
  assert.equal(isPrivateCommentVisible('private', 'system', 'recipient-1', true, { sourceKey: 'notification:n-1', visibleToUnionId: 'recipient-1' }), true)
  assert.equal(isPrivateCommentVisible('private', 'system', 'other', true, { sourceKey: 'notification:n-1', visibleToUnionId: 'recipient-1' }), false)
})

test('private visibility SQL lets bosses read quoter-authored comments', () => {
  const sql = privateCommentVisibleSql('c', '$3', '$4', { viewerIsBossParam: '$5', assignedQuoterParam: '$6' })
  assert.match(sql, /\$5::boolean/)
  assert.match(sql, /c\.author_union_id = \$6/)
  assert.match(sql, /r\.code IN \('quoter', 'design_dev'\)/)
  assert.match(sql, /u\.feishu_union_id = c\.author_union_id/)
})

test('loadActiveQuoterUnionIds reads union ids with the quoter role', async () => {
  const pool = {
    query: async (sql: string) => {
      assert.match(sql, /r\.code IN \('quoter', 'design_dev'\)/)
      assert.match(sql, /u\.feishu_union_id/)
      return { rows: [{ feishu_union_id: 'on-quoter' }, { feishu_union_id: 'on-other' }] }
    },
  }
  assert.deepEqual(await loadActiveQuoterUnionIds(pool as never), ['on-quoter', 'on-other'])
})

test('updateOwnedCommentType rejects other authors and no-ops when already private', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params })
      if (sql.includes('SELECT author_union_id')) {
        return { rows: [{ author_union_id: 'on-author', comment_type: 'general' }] }
      }
      return { rows: [], rowCount: 1 }
    },
  }
  const forbidden = await updateOwnedCommentType(pool as never, {
    table: 'quote_comments',
    recordColumn: 'quote_id',
    commentId: 'c1',
    recordId: 'q1',
    authorUnionId: 'on-other',
    nextType: 'private',
    canMarkQuoterNote: false,
  })
  assert.equal(forbidden.status, 403)
  assert.equal(forbidden.error, 'comment_update_forbidden')
  assert.equal(queries.some((item) => item.sql.includes('UPDATE')), false)

  const updated = await updateOwnedCommentType(pool as never, {
    table: 'quote_comments',
    recordColumn: 'quote_id',
    commentId: 'c1',
    recordId: 'q1',
    authorUnionId: 'on-author',
    nextType: 'private',
    canMarkQuoterNote: false,
  })
  assert.equal(updated.status, 200)
  assert.equal(queries.some((item) => item.sql.includes('UPDATE quote_comments SET comment_type')), true)
})
