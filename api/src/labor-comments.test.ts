import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import type { Pool } from 'pg'
import { findLaborCommentMutationTarget, listLaborWorkspaceComments, loadMappedLaborWorkspaceComment } from './labor-comment-list.js'

test('new-quote supplier notes remain visible through the local labor link before external synchronization', async () => {
  const pool = { query: async (sql: string) => {
    if (sql.includes('FROM labor_fee_confirmations')) return { rows: [{ id: 'local-quote', payload: { fields: {} } }] }
    if (sql.includes('FROM quote_comments')) return { rows: [{
      id: 'new-quote-note', authorUnionId: 'sales', authorName: '业务员',
      body: '新建报价填写\n保留银胚', commentType: 'supplier_note', source: 'quote',
      createdAt: '2026-11-09T10:00:00Z', withdrawnAt: null, attachments: [], mentions: [],
    }] }
    return { rows: [] }
  } } as unknown as Pool
  const comments = await listLaborWorkspaceComments(pool, 'local-labor', { fields: {} }, 'local-labor')
  assert.equal(comments[0]?.body, '新建报价填写\n保留银胚')
  assert.equal(comments[0]?.source, 'quote')
})

test('an explicit related quote never falls back to another local source', async () => {
  const pool = { query: async (sql: string) => {
    assert.equal(sql.includes('FROM labor_fee_confirmations'), false)
    return { rows: [] }
  } } as unknown as Pool
  assert.deepEqual(await listLaborWorkspaceComments(pool, 'local-labor', { fields: { 关联报价ID: 'explicit-missing' } }, 'local-labor'), [])
})

test('labor comment routes require multipart, idempotency and archive jobs', () => {
  const source = fs.readFileSync(new URL('./labor-comments.ts', import.meta.url), 'utf8')
  assert.match(source, /request\.isMultipart\(\)/)
  assert.match(source, /readIdempotencyKey/)
  assert.match(source, /labor_comment_requests/)
  assert.match(source, /enqueueLaborCommentArchive/)
  assert.match(source, /registerLaborCommentMutateRoutes/)
  const archive = fs.readFileSync(new URL('./labor-comment-archive.ts', import.meta.url), 'utf8')
  assert.match(archive, /feishu\.labor\.comment\.archive/)
  const mutate = fs.readFileSync(new URL('./labor-comment-mutate.ts', import.meta.url), 'utf8')
  assert.match(mutate, /updateOwnedCommentContent/)
  assert.match(mutate, /withdrawCommentAndNotify\(pool, \{\s*kind: target\.source/)
  assert.match(mutate, /findLaborCommentMutationTarget/)
  assert.match(mutate, /INSERT INTO quote_comment_requests/)
  assert.match(mutate, /INSERT INTO labor_comment_requests/)
  assert.match(mutate, /target\.source === 'quote'/)
  assert.match(mutate, /UPDATE quote_comment_requests SET comment_id/)
  assert.match(mutate, /UPDATE labor_comment_requests SET comment_id/)
  assert.match(mutate, /QUOTE_MENTION_ROLE_CODES/)
  assert.match(mutate, /enqueueQuoteCommentArchive/)
  assert.doesNotMatch(mutate, /enqueueCommentFeishuNotifications/)
  assert.match(source, /commentBroadcasts\(commentType\)/)
  assert.match(source, /laborCommentRelatedRecipients/)
  assert.match(source, /enqueueCommentFeishuNotifications/)
  assert.match(source, /updateOwnedCommentType/)
  assert.match(source, /findLaborCommentMutationTarget/)
  assert.match(source, /loadMappedLaborWorkspaceComment/)
  assert.match(source, /isQuoterMarkedCommentType\(commentType\)/)
  assert.match(source, /loadActiveBossUnionIds/)
  assert.match(source, /listLaborWorkspaceComments/)
  assert.match(source, /viewerIsBoss: roles.has\('boss'\)/)
  assert.match(source, /assignedQuoterUnionId: row.quoter_union_id/)
  assert.match(source, /viewerIsBossParam: '\$5'/)
  assert.match(source, /assignedQuoterParam: '\$6'/)
  assert.match(source, /listMentionCandidates\(pool, LABOR_MENTION_ROLE_CODES/)
  assert.match(source, /allowedMentionNames\(client, LABOR_MENTION_ROLE_CODES/)
  assert.doesNotMatch(source, /laborMentionPeople/)
  assert.doesNotMatch(source, /在工费确认中@了你/)
})

test('listLaborWorkspaceComments tags related quote comments as source quote', async () => {
  const queries: string[] = []
  const pool = {
    query: async (sql: string) => {
      queries.push(sql)
      if (sql.includes('FROM labor_comments')) {
        return {
          rows: [{
            id: 'lc-1', authorUnionId: 'on-quoter', authorName: '报价员', body: '工费评论', commentType: 'general',
            approvalAction: 'return', sourceKey: null, createdAt: new Date('2026-09-02T00:00:00.000Z'), source: 'labor',
            attachments: [], mentions: [],
          }],
        }
      }
      if (sql.includes('FROM quotes WHERE')) return { rows: [{ id: 'quote-1', payload: { fields: {} } }] }
      if (sql.includes('FROM quote_comments')) {
        return {
          rows: [{
            id: 'qc-1', authorUnionId: 'on-sales', authorName: '业务员', body: '历史报价评论', commentType: 'general',
            approvalAction: 'return', sourceKey: null, createdAt: new Date('2026-08-01T00:00:00.000Z'), source: 'quote',
            attachments: [], mentions: [],
          }],
        }
      }
      if (sql.includes('FROM users')) return { rows: [] }
      return { rows: [] }
    },
  } as unknown as Pool

  const comments = await listLaborWorkspaceComments(pool, 'labor-1', { fields: { 关联报价ID: 'recv-quote' } }, 'rec-labor')
  const quoteComment = comments.find((comment) => comment.source === 'quote')
  const laborComment = comments.find((comment) => comment.source === 'labor')
  assert.equal(quoteComment?.body, '历史报价评论')
  assert.equal(quoteComment?.approvalLabel, '报价审核 · 退回业务')
  assert.equal(laborComment?.body, '工费评论')
  assert.equal(laborComment?.approvalLabel, '工费审核 · 退回报价')
  assert.equal(comments[0]?.id, 'qc-1')
  assert.equal(queries.some((sql) => sql.includes('FROM quote_comments')), true)
})

test('listLaborWorkspaceComments skips labor query without laborId and can hide internal notes', async () => {
  const queries: string[] = []
  const pool = {
    query: async (sql: string) => {
      queries.push(sql)
      if (sql.includes('FROM labor_comments')) return { rows: [{ id: 'should-not-run' }] }
      if (sql.includes('FROM quotes WHERE')) return { rows: [] }
      if (sql.includes('FROM users')) return { rows: [] }
      return { rows: [] }
    },
  } as unknown as Pool

  const comments = await listLaborWorkspaceComments(pool, null, { fields: {} }, 'rec-contract', {
    assetBase: '/api/supplier-contracts',
    hideInternalNotes: true,
  })
  assert.deepEqual(comments, [])
  assert.equal(queries.some((sql) => sql.includes('FROM labor_comments')), false)

  const withNotes = {
    query: async (sql: string) => {
      if (sql.includes('FROM labor_comments')) {
        return {
          rows: [
            { id: 'n1', authorUnionId: 'on-a', authorName: '跟单', body: '内部', commentType: 'follower_note', approvalAction: null, sourceKey: null, createdAt: '2026-09-02T00:00:00.000Z', source: 'labor', attachments: [], mentions: [] },
            { id: 'n2', authorUnionId: 'on-b', authorName: '报价员', body: '可见', commentType: 'general', approvalAction: null, sourceKey: null, createdAt: '2026-09-03T00:00:00.000Z', source: 'labor', attachments: [], mentions: [] },
          ],
        }
      }
      if (sql.includes('FROM users')) return { rows: [] }
      return { rows: [] }
    },
  } as unknown as Pool
  const visible = await listLaborWorkspaceComments(withNotes, 'labor-1', { fields: {} }, 'rec-labor', { hideInternalNotes: true })
  assert.deepEqual(visible.map((comment) => comment.id), ['n2'])
})

test('listLaborWorkspaceComments hides private comments from other viewers', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM labor_comments')) {
        return {
          rows: [
            { id: 'mine', authorUnionId: 'on-me', authorName: '我', body: '私密', commentType: 'private', approvalAction: null, sourceKey: null, createdAt: '2026-09-03T00:00:00.000Z', source: 'labor', attachments: [], mentions: [] },
            { id: 'theirs', authorUnionId: 'on-other', authorName: '别人', body: '别人的私密', commentType: 'private', approvalAction: null, sourceKey: null, createdAt: '2026-09-04T00:00:00.000Z', source: 'labor', attachments: [], mentions: [] },
            { id: 'open', authorUnionId: 'on-other', authorName: '别人', body: '普通', commentType: 'general', approvalAction: null, sourceKey: null, createdAt: '2026-09-05T00:00:00.000Z', source: 'labor', attachments: [], mentions: [] },
          ],
        }
      }
      if (sql.includes('FROM users')) return { rows: [] }
      return { rows: [] }
    },
  } as unknown as Pool
  const asAuthor = await listLaborWorkspaceComments(pool, 'labor-1', { fields: {} }, 'rec-labor', { viewerUnionId: 'on-me' })
  assert.deepEqual(asAuthor.map((comment) => comment.id), ['mine', 'open'])
  const asAdmin = await listLaborWorkspaceComments(pool, 'labor-1', { fields: {} }, 'rec-labor', { viewerUnionId: 'on-admin', isActualSuperAdmin: true })
  assert.deepEqual(asAdmin.map((comment) => comment.id), ['mine', 'theirs', 'open'])
  const asBoss = await listLaborWorkspaceComments(pool, 'labor-1', { fields: {} }, 'rec-labor', {
    viewerUnionId: 'on-boss',
    viewerIsBoss: true,
    quoterUnionIds: ['on-other'],
  })
  assert.deepEqual(asBoss.map((comment) => comment.id), ['theirs', 'open'])
  const asBossWithoutQuoter = await listLaborWorkspaceComments(pool, 'labor-1', { fields: {} }, 'rec-labor', {
    viewerUnionId: 'on-boss',
    viewerIsBoss: true,
    assignedQuoterUnionId: 'on-me',
    quoterUnionIds: [],
  })
  assert.deepEqual(asBossWithoutQuoter.map((comment) => comment.id), ['mine', 'open'])
})

test('listLaborWorkspaceComments hides withdrawn comments from other viewers', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM labor_comments')) {
        return {
          rows: [
            { id: 'mine', authorUnionId: 'on-me', authorName: '我', body: '撤回', commentType: 'general', approvalAction: null, sourceKey: null, createdAt: '2026-09-03T00:00:00.000Z', withdrawnAt: '2026-09-03T01:00:00.000Z', source: 'labor', attachments: [], mentions: [] },
            { id: 'theirs', authorUnionId: 'on-other', authorName: '别人', body: '别人撤回', commentType: 'general', approvalAction: null, sourceKey: null, createdAt: '2026-09-04T00:00:00.000Z', withdrawnAt: '2026-09-04T01:00:00.000Z', source: 'labor', attachments: [], mentions: [] },
            { id: 'open', authorUnionId: 'on-other', authorName: '别人', body: '普通', commentType: 'general', approvalAction: null, sourceKey: null, createdAt: '2026-09-05T00:00:00.000Z', source: 'labor', attachments: [], mentions: [] },
          ],
        }
      }
      if (sql.includes('FROM users')) return { rows: [] }
      return { rows: [] }
    },
  } as unknown as Pool
  const asAuthor = await listLaborWorkspaceComments(pool, 'labor-1', { fields: {} }, 'rec-labor', { viewerUnionId: 'on-me' })
  assert.deepEqual(asAuthor.map((comment) => comment.id), ['mine', 'open'])
  const asAdmin = await listLaborWorkspaceComments(pool, 'labor-1', { fields: {} }, 'rec-labor', { viewerUnionId: 'on-admin', isActualSuperAdmin: true })
  assert.deepEqual(asAdmin.map((comment) => comment.id), ['mine', 'theirs', 'open'])
  const asOther = await listLaborWorkspaceComments(pool, 'labor-1', { fields: {} }, 'rec-labor', { viewerUnionId: 'on-other' })
  assert.deepEqual(asOther.map((comment) => comment.id), ['theirs', 'open'])
})

test('listLaborWorkspaceComments loads quoter union ids when the viewer is a boss', async () => {
  const queries: string[] = []
  const pool = {
    query: async (sql: string) => {
      queries.push(sql)
      if (sql.includes('FROM labor_comments')) {
        return {
          rows: [
            { id: 'theirs', authorUnionId: 'on-quoter', authorName: '报价员', body: '私密', commentType: 'private', approvalAction: null, sourceKey: null, createdAt: '2026-09-04T00:00:00.000Z', source: 'labor', attachments: [], mentions: [] },
          ],
        }
      }
      if (sql.includes("r.code IN ('quoter', 'design_dev')")) return { rows: [{ feishu_union_id: 'on-quoter' }] }
      if (sql.includes('FROM users')) return { rows: [] }
      return { rows: [] }
    },
  } as unknown as Pool
  const comments = await listLaborWorkspaceComments(pool, 'labor-1', { fields: {} }, 'rec-labor', {
    viewerUnionId: 'on-boss',
    viewerIsBoss: true,
  })
  assert.deepEqual(comments.map((comment) => comment.id), ['theirs'])
  assert.equal(queries.some((sql) => sql.includes("r.code IN ('quoter', 'design_dev')")), true)
})

test('findLaborCommentMutationTarget uses labor comments first then related quote comments', async () => {
  const laborPool = {
    query: async (sql: string) => {
      if (sql.includes('FROM labor_comments')) return { rows: [{ id: 'lc-1' }] }
      return { rows: [] }
    },
  } as unknown as Pool
  assert.deepEqual(
    await findLaborCommentMutationTarget(laborPool, 'labor-1', { fields: { 关联报价ID: 'recv-quote' } }, 'lc-1'),
    { source: 'labor', recordId: 'labor-1' },
  )

  const queries: string[] = []
  const quotePool = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push(sql)
      if (sql.includes('FROM labor_comments')) return { rows: [] }
      if (sql.includes('FROM quotes q')) {
        assert.deepEqual(params, ['qc-1', 'recv-quote'])
        return { rows: [{ id: 'quote-uuid', feishu_record_id: 'recv-quote' }] }
      }
      return { rows: [] }
    },
  } as unknown as Pool
  assert.deepEqual(
    await findLaborCommentMutationTarget(quotePool, 'labor-1', { fields: { 关联报价ID: 'recv-quote' } }, 'qc-1'),
    { source: 'quote', quoteId: 'quote-uuid', quoteRecordId: 'recv-quote' },
  )

  const missingPool = {
    query: async () => ({ rows: [] }),
  } as unknown as Pool
  assert.equal(await findLaborCommentMutationTarget(missingPool, 'labor-1', { fields: {} }, 'missing'), null)
})

test('loadMappedLaborWorkspaceComment remaps related quote attachments onto the labor asset URL', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM quote_comments')) {
        return {
          rows: [{
            id: 'qc-1',
            author_union_id: 'on-quoter',
            author_name: '黄晓玲',
            author_avatar_url: null,
            body: '关联报价评论',
            comment_type: 'private',
            source_key: null,
            approval_action: null,
            created_at: new Date('2026-09-16T09:41:21.000Z'),
            withdrawn_at: null,
            edited_at: null,
            attachments: [{ asset_id: 'asset-1', original_name: '手写.jpg', content_type: 'image/jpeg' }],
            mentions: [],
          }],
        }
      }
      return { rows: [] }
    },
  } as unknown as Pool
  const comment = await loadMappedLaborWorkspaceComment(pool, 'qc-1', 'rec-labor', {
    source: 'quote',
    quoteId: 'quote-uuid',
    quoteRecordId: 'recv-quote',
  })
  assert.equal(comment?.source, 'quote')
  assert.equal(comment?.body, '关联报价评论')
  assert.equal(comment?.attachments[0]?.url, '/api/labor-fee-confirmations/rec-labor/comments/assets/asset-1')
})
