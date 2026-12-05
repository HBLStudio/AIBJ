import assert from 'node:assert/strict'
import test from 'node:test'
import { commentApprovalLabel, commentFingerprint, parseCommentType, parseMentionInputs, readIdempotencyKey } from './quote-comments.js'

test('accepts only supported comment types', () => {
  assert.equal(parseCommentType(undefined), 'general')
  assert.equal(parseCommentType('quoter_note'), 'quoter_note')
  assert.equal(parseCommentType('supplier_note'), 'supplier_note')
  assert.equal(parseCommentType('private'), 'private')
  assert.equal(parseCommentType('unknown'), null)
})

test('normalizes bounded comment mentions', () => {
  assert.deepEqual(parseMentionInputs('[{"unionId":" union-1 ","name":" 业务员 "}]'), [{ unionId: 'union-1', name: '业务员' }])
  assert.deepEqual(parseMentionInputs('[]'), [])
})

test('rejects malformed or oversized comment mentions', () => {
  assert.equal(parseMentionInputs('[{"unionId":""}]'), null)
  assert.equal(parseMentionInputs('[{"unionId":"union-1"},null]'), null)
  assert.equal(parseMentionInputs(JSON.stringify(Array.from({ length: 21 }, (_, index) => ({ unionId: `union-${index}` })))), null)
  assert.equal(parseMentionInputs(`[{"unionId":"${'x'.repeat(201)}"}]`), null)
  assert.equal(parseMentionInputs('x'.repeat(8_001)), null)
})

test('validates and fingerprints comment idempotency requests', () => {
  assert.equal(readIdempotencyKey(' comment-request-1 '), 'comment-request-1')
  assert.throws(() => readIdempotencyKey('bad key'), /quote_comment_idempotency_key_invalid/)
  const files = [{ filename: 'a.png', mimetype: 'image/png', buffer: Buffer.from('a') }]
  const first = commentFingerprint('hello', 'general', [{ unionId: 'on-sales', name: '销售' }], files)
  assert.equal(first, commentFingerprint('hello', 'general', [{ unionId: 'on-sales', name: '销售' }], files))
  assert.notEqual(first, commentFingerprint('changed', 'general', [{ unionId: 'on-sales', name: '销售' }], files))
})

test('labels approval comments with the workflow action', () => {
  assert.equal(commentApprovalLabel('return'), '报价审核 · 退回业务')
  assert.equal(commentApprovalLabel('approve'), '报价审核 · 审核通过')
  assert.equal(commentApprovalLabel(null), null)
  assert.equal(commentApprovalLabel('return', 'labor'), '工费审核 · 退回报价')
  assert.equal(commentApprovalLabel('return_to_follower', 'labor'), '工费审核 · 退回跟单')
  assert.equal(commentApprovalLabel('update_labor', 'labor'), '工费审核 · 更新工费')
  assert.equal(commentApprovalLabel('return', 'quote'), '报价审核 · 退回业务')
})

test('comment submission checks quote visibility rather than quote field write access', async () => {
  const source = await import('node:fs/promises').then(({ readFile }) => readFile(new URL('./quote-comments.ts', import.meta.url), 'utf8'))
  const postRoute = source.slice(source.indexOf("app.post<{ Params: { recordId: string } }>('/api/quotes/:recordId/comments'"))
  assert.match(postRoute, /quoteBelongsToScope\(pool, scope, quote\)/)
  assert.doesNotMatch(postRoute.slice(0, postRoute.indexOf("let body = ''")), /quoteCanWrite\(/)
  assert.match(postRoute, /quote_comment_requests/)
  assert.match(postRoute, /quote_comment_idempotency_in_progress/)
  assert.match(postRoute, /commentBroadcasts\(commentType\)/)
  assert.match(postRoute, /enqueueQuoteCommentArchive/)
  assert.doesNotMatch(postRoute, /feishu\.quote\.comment\.archive/)
})

test('quoter comment type is guarded by the server role scope', async () => {
  const source = await import('node:fs/promises').then(({ readFile }) => readFile(new URL('./quote-comments.ts', import.meta.url), 'utf8'))
  const postRoute = source.slice(source.indexOf("app.post<{ Params: { recordId: string } }>('/api/quotes/:recordId/comments'"))
  assert.match(postRoute, /isQuoterMarkedCommentType\(commentType\)/)
  assert.match(postRoute, /!scope\.hasQuoterRole \|\| scope\.isSuperAdmin/)
  assert.match(postRoute, /comment_type\)/)
})

test('ordinary comments are visible to anyone who can open the quote', async () => {
  const source = await import('node:fs/promises').then(({ readFile }) => readFile(new URL('./quote-comments.ts', import.meta.url), 'utf8'))
  const listRoute = source.slice(source.indexOf("app.get<{ Params: { recordId: string } }>('/api/quotes/:recordId/comments'"), source.indexOf("app.get<{ Params: { recordId: string }; Querystring"))
  assert.match(listRoute, /WHERE c\.quote_id = \$1 AND \$\{commentListVisibleSql\('c', '\$2', '\$3'\)\}/)
  assert.doesNotMatch(listRoute, /mentioned_union_id = \$3/)
})

test('authors can later mark their own quote comments private', async () => {
  const source = await import('node:fs/promises').then(({ readFile }) => readFile(new URL('./quote-comments.ts', import.meta.url), 'utf8'))
  assert.match(source, /app.patch<\{ Params: \{ recordId: string; commentId: string \}; Body: \{ commentType\?: unknown \} \}>\('\/api\/quotes\/:recordId\/comments\/:commentId'/)
  assert.match(source, /updateOwnedCommentType\(pool, \{[\s\S]*table: 'quote_comments'/)
})

test('quote comment edits stay silent and withdrawals use the original notification records', async () => {
  const source = await import('node:fs/promises').then(({ readFile }) => readFile(new URL('./quote-comments.ts', import.meta.url), 'utf8'))
  const mutate = await import('node:fs/promises').then(({ readFile }) => readFile(new URL('./quote-comment-mutate.ts', import.meta.url), 'utf8'))
  assert.match(source, /registerQuoteCommentMutateRoutes/)
  assert.match(mutate, /app.put<\{ Params: \{ recordId: string; commentId: string \} \}>\('\/api\/quotes\/:recordId\/comments\/:commentId'/)
  assert.match(mutate, /\/comments\/:commentId\/withdraw/)
  assert.match(mutate, /updateOwnedCommentContent/)
  assert.match(mutate, /withdrawCommentAndNotify/)
  assert.match(mutate, /commentArchiveRevision/)
  assert.doesNotMatch(mutate, /enqueueCommentFeishuNotifications/)
})

test('quote comments notify related people without requiring @', async () => {
  const source = await import('node:fs/promises').then(({ readFile }) => readFile(new URL('./quote-comments.ts', import.meta.url), 'utf8'))
  const candidatesRoute = source.slice(source.indexOf("'/api/quotes/:recordId/comments/mention-candidates'"), source.indexOf("app.post<{ Params: { recordId: string } }>('/api/quotes/:recordId/comments'"))
  assert.match(candidatesRoute, /listMentionCandidates\(pool, QUOTE_MENTION_ROLE_CODES/)
  assert.doesNotMatch(candidatesRoute, /quoteMentionPeople/)
  const postRoute = source.slice(source.indexOf("app.post<{ Params: { recordId: string } }>('/api/quotes/:recordId/comments'"))
  assert.match(postRoute, /allowedMentionNames\(client, QUOTE_MENTION_ROLE_CODES/)
  assert.match(postRoute, /quoteCommentRelatedRecipients/)
  assert.match(postRoute, /enqueueCommentFeishuNotifications/)
  assert.match(postRoute, /INSERT INTO quote_comment_mentions/)
  assert.doesNotMatch(postRoute, /在报价中@了你/)
})
