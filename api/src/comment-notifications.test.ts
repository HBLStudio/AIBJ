import assert from 'node:assert/strict'
import test from 'node:test'
import {
  commentNotificationBody,
  enqueueCommentFeishuNotifications,
  laborCommentRelatedRecipients,
  quoteCommentRelatedRecipients,
  uniqueUnionIds,
} from './comment-notifications.js'

test('uniqueUnionIds drops blanks, duplicates and the author', () => {
  assert.deepEqual(uniqueUnionIds([' on-a ', '', null, 'on-a', 'on-b'], 'on-a'), ['on-b'])
  assert.deepEqual(uniqueUnionIds([undefined, '  '], 'on-a'), [])
})

test('commentNotificationBody keeps a short preview and still notifies image-only comments', () => {
  assert.equal(commentNotificationBody('业务员', '报价', '  请确认明细  '), '业务员 评论了报价：请确认明细')
  assert.equal(commentNotificationBody('报价员', '工费确认', '   '), '报价员 评论了工费确认')
  assert.equal(commentNotificationBody('业务员', '报价', 'x'.repeat(200)).endsWith('x'.repeat(160)), true)
})

test('quote comments notify the counterpart on the record, not the author', () => {
  assert.deepEqual(quoteCommentRelatedRecipients({
    authorUnionId: 'on-sales', hasSalesRole: true, hasQuoterRole: false,
    salespersonUnionId: 'on-sales', quoterUnionId: 'on-quoter',
  }), ['on-quoter'])
  assert.deepEqual(quoteCommentRelatedRecipients({
    authorUnionId: 'on-quoter', hasSalesRole: false, hasQuoterRole: true,
    salespersonUnionId: 'on-sales', quoterUnionId: 'on-quoter',
  }), ['on-sales'])
  assert.deepEqual(quoteCommentRelatedRecipients({
    authorUnionId: 'on-admin', hasSalesRole: false, hasQuoterRole: false,
    salespersonUnionId: 'on-sales', quoterUnionId: 'on-quoter',
  }), ['on-sales', 'on-quoter'])
  assert.deepEqual(quoteCommentRelatedRecipients({
    authorUnionId: 'on-both', hasSalesRole: true, hasQuoterRole: true,
    salespersonUnionId: 'on-both', quoterUnionId: 'on-both',
  }), [])
  assert.deepEqual(quoteCommentRelatedRecipients({
    authorUnionId: 'on-sales', hasSalesRole: true, hasQuoterRole: false,
    salespersonUnionId: 'on-sales', quoterUnionId: null,
  }), [])
})

test('labor comments notify bosses from the quoter and the assigned quoter from the boss', () => {
  assert.deepEqual(laborCommentRelatedRecipients({
    authorUnionId: 'on-quoter', hasQuoterRole: true, hasBossRole: false,
    assignedQuoterUnionId: 'on-quoter', bossUnionIds: ['on-boss-1', 'on-boss-2', 'on-quoter'],
  }), ['on-boss-1', 'on-boss-2'])
  assert.deepEqual(laborCommentRelatedRecipients({
    authorUnionId: 'on-boss', hasQuoterRole: false, hasBossRole: true,
    assignedQuoterUnionId: 'on-quoter', bossUnionIds: ['on-boss'],
  }), ['on-quoter'])
  assert.deepEqual(laborCommentRelatedRecipients({
    authorUnionId: 'on-admin', hasQuoterRole: false, hasBossRole: false,
    assignedQuoterUnionId: 'on-quoter', bossUnionIds: ['on-boss'],
  }), ['on-quoter', 'on-boss'])
  assert.deepEqual(laborCommentRelatedRecipients({
    authorUnionId: 'on-boss', hasQuoterRole: false, hasBossRole: true,
    assignedQuoterUnionId: null, bossUnionIds: ['on-boss'],
  }), [])
})

test('enqueueCommentFeishuNotifications writes system and Feishu jobs without requiring @', async () => {
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params })
      if (sql.includes('INSERT INTO notifications')) return { rows: [{ id: `n-${String(params?.[0])}` }] }
      if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-1' }] }
      return { rows: [] }
    },
  }
  await enqueueCommentFeishuNotifications(client, {
    kind: 'quote',
    authorUnionId: 'on-sales',
    authorName: '业务员',
    body: '请确认报价明细',
    entityId: 'quote-1',
    actionUrl: 'http://127.0.0.1:5174/quotes/rec-1',
    commentId: 'comment-1',
    recipients: ['on-sales', 'on-quoter', 'on-quoter', ''],
  })
  const notifications = calls.filter((item) => item.sql.includes('INSERT INTO notifications'))
  assert.equal(notifications.length, 1)
  assert.equal(notifications[0]?.params?.[0], 'on-quoter')
  assert.equal(notifications[0]?.params?.[1], 'quote.comment')
  assert.equal(notifications[0]?.params?.[3], '业务员 评论了报价：请确认报价明细')
  assert.equal(notifications[0]?.params?.[7], 'quote.comment:comment-1:on-quoter')
  assert.equal(calls.some((item) => item.sql.includes('INSERT INTO jobs') && item.params?.[1] === 'feishu.notification.quote.comment'), true)
})
