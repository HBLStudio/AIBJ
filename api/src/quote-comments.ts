import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { getQuoteScope, quoteBelongsToScope, quoteWorkflowScope } from './quote-access.js'
import { canAccessTestRecord } from './test-record-scope.js'
import { MAX_IMAGE_UPLOAD_TOTAL_BYTES } from '../../shared/upload-limits.js'
import { enqueueQuoteCommentArchive } from './quote-save-records.js'
import { enqueueCommentFeishuNotifications, quoteCommentRelatedRecipients } from './comment-notifications.js'
import { QUOTE_MENTION_ROLE_CODES, allowedMentionNames, listMentionCandidates, validMentionUnionIds } from './comment-mentions.js'
import {
  commentBroadcasts,
  canReadPrivateCommentsAcrossScope,
  isQuoterMarkedCommentType,
  parseCommentType,
  parseRequiredCommentType,
  updateOwnedCommentType,
  type CommentType,
} from './comment-privacy.js'
import {
  commentFingerprint,
  commentListVisibleSql,
  parseMentionInputs,
  readIdempotencyKey,
  type MentionInput,
} from './comment-lifecycle.js'
import { registerQuoteCommentMutateRoutes } from './quote-comment-mutate.js'
import {
  QUOTE_COMMENT_GROUP_BY,
  QUOTE_COMMENT_SELECT,
  findQuoteCommentQuote,
  loadMappedQuoteComment,
  mapQuoteComment,
  type QuoteCommentRow,
} from './quote-comment-query.js'

export { parseCommentType, type CommentType } from './comment-privacy.js'
export {
  commentApprovalLabel,
  commentFingerprint,
  parseMentionInputs,
  readIdempotencyKey,
} from './comment-lifecycle.js'

export async function registerQuoteCommentRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Params: { recordId: string } }>('/api/quotes/:recordId/comments', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const scope = await getQuoteScope(pool, session)
    const quote = await findQuoteCommentQuote(pool, request.params.recordId)
    if (!quote || !canAccessTestRecord(quote, session.unionId)) return reply.code(404).send({ error: 'quote_not_found' })
    const canReadAllComments = await canReadPrivateCommentsAcrossScope(pool, session, 'quotation')
    if (!canReadAllComments && !await quoteBelongsToScope(pool, scope, quote)) return reply.code(404).send({ error: 'quote_not_found' })
    const result = await pool.query<QuoteCommentRow>(
      `${QUOTE_COMMENT_SELECT}
       WHERE c.quote_id = $1 AND ${commentListVisibleSql('c', '$2', '$3')}
       GROUP BY ${QUOTE_COMMENT_GROUP_BY}
       ORDER BY c.created_at ASC`,
      [quote.id, session.unionId, canReadAllComments],
    )
    return { comments: result.rows.map((row) => mapQuoteComment(row, request.params.recordId)) }
  })

  app.get<{ Params: { recordId: string }; Querystring: { query?: string } }>('/api/quotes/:recordId/comments/mention-candidates', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const quote = await findQuoteCommentQuote(pool, request.params.recordId)
    if (!quote) return reply.code(404).send({ error: 'quote_not_found' })
    const scope = await getQuoteScope(pool, session)
    if (!await quoteBelongsToScope(pool, scope, quote)) return reply.code(404).send({ error: 'quote_not_found' })
    return { users: await listMentionCandidates(pool, QUOTE_MENTION_ROLE_CODES, request.query.query ?? '') }
  })

  app.post<{ Params: { recordId: string } }>('/api/quotes/:recordId/comments', async (request, reply) => {
    const sessionUser = await getSessionUser(request, config, pool)
    if (!sessionUser) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    if (!request.isMultipart()) return reply.code(400).send({ error: 'multipart_required' })
    let idempotencyKey: string | null
    try {
      idempotencyKey = readIdempotencyKey(request.headers['idempotency-key'])
    } catch {
      return reply.code(400).send({ error: 'quote_comment_idempotency_key_invalid' })
    }
    const quote = await findQuoteCommentQuote(pool, request.params.recordId)
    if (!quote) return reply.code(404).send({ error: 'quote_not_found' })
    const scope = await getQuoteScope(pool, sessionUser)
    if (!await quoteBelongsToScope(pool, scope, quote)) return reply.code(404).send({ error: 'quote_not_found' })
    if (!await quoteBelongsToScope(pool, quoteWorkflowScope(scope), quote)) return reply.code(403).send({ error: 'quote_read_only' })

    let body = ''
    let commentType: CommentType = 'general'
    let mentions: MentionInput[] = []
    const files: Array<{ filename: string; mimetype: string; buffer: Buffer }> = []
    let fileBytes = 0
    try {
      for await (const part of request.parts()) {
        if (part.type === 'field' && part.fieldname === 'body') body = String(part.value ?? '').trim()
        if (part.type === 'field' && part.fieldname === 'commentType') {
          const parsed = parseCommentType(String(part.value ?? ''))
          if (!parsed) return reply.code(400).send({ error: 'invalid_comment_type' })
          commentType = parsed
        }
        if (part.type === 'field' && part.fieldname === 'mentions') {
          const parsed = parseMentionInputs(String(part.value ?? '[]'))
          if (!parsed) return reply.code(400).send({ error: 'invalid_mentions' })
          mentions = parsed
        }
        if (part.type === 'file') {
          if (files.length >= 9) return reply.code(413).send({ error: 'too_many_comment_images' })
          if (!part.mimetype.startsWith('image/')) return reply.code(400).send({ error: 'comment_images_only' })
          const buffer = await part.toBuffer()
          fileBytes += buffer.byteLength
          if (fileBytes > MAX_IMAGE_UPLOAD_TOTAL_BYTES) return reply.code(413).send({ error: 'image_total_too_large' })
          files.push({ filename: part.filename || 'image.png', mimetype: part.mimetype, buffer })
        }
      }
    } catch (error) {
      if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') return reply.code(413).send({ error: 'image_too_large' })
      throw error
    }
    if (!body && files.length === 0) return reply.code(400).send({ error: 'comment_content_required' })
    if (files.length > 9) return reply.code(400).send({ error: 'too_many_comment_images' })
    if (isQuoterMarkedCommentType(commentType) && (!scope.hasQuoterRole || scope.isSuperAdmin)) return reply.code(403).send({ error: 'quoter_comment_forbidden' })

    const client = await pool.connect()
    let commentId: string = crypto.randomUUID()
    let reuseExisting = false
    const writtenPaths: string[] = []
    try {
      await client.query('BEGIN')
      if (idempotencyKey) {
        const fingerprint = commentFingerprint(body, commentType, mentions, files)
        const claimed = await client.query<{ quote_id: string; owner_union_id: string; request_fingerprint: string; comment_id: string | null }>(
          `INSERT INTO quote_comment_requests (idempotency_key, quote_id, owner_union_id, request_fingerprint)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (idempotency_key) DO NOTHING
           RETURNING quote_id, owner_union_id, request_fingerprint, comment_id`,
          [idempotencyKey, quote.id, sessionUser.unionId, fingerprint],
        )
        const inserted = Boolean(claimed.rows[0])
        const existing = claimed.rows[0] ?? (await client.query<{ quote_id: string; owner_union_id: string; request_fingerprint: string; comment_id: string | null }>(
          `SELECT quote_id, owner_union_id, request_fingerprint, comment_id
             FROM quote_comment_requests
            WHERE idempotency_key = $1
            FOR UPDATE`,
          [idempotencyKey],
        )).rows[0]
        if (!existing) throw new Error('quote_comment_idempotency_claim_missing')
        if (existing.quote_id !== quote.id || existing.owner_union_id !== sessionUser.unionId || existing.request_fingerprint !== fingerprint) throw new Error('quote_comment_idempotency_key_reused')
        if (existing.comment_id) {
          commentId = existing.comment_id
          reuseExisting = true
        } else if (!inserted) {
          throw new Error('quote_comment_idempotency_in_progress')
        }
      }
      if (!reuseExisting) {
        await client.query(
          `INSERT INTO quote_comments (id, quote_id, author_union_id, author_name, body, comment_type)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [commentId, quote.id, sessionUser.unionId, sessionUser.name, body, commentType],
        )
        for (const file of files) {
          const assetId = crypto.randomUUID()
          const safeName = file.filename.replace(/[^\w.-]+/g, '_') || 'image.png'
          const storagePath = path.posix.join('comment-assets', quote.id, `${assetId}-${safeName}`)
          const absolutePath = path.resolve(config.BUSINESS_DATA_DIR, storagePath)
          await fs.mkdir(path.dirname(absolutePath), { recursive: true })
          await fs.writeFile(absolutePath, file.buffer)
          writtenPaths.push(absolutePath)
          const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex')
          await client.query(
            `INSERT INTO file_assets (id, storage_path, original_name, content_type, byte_size, sha256, access_scope)
             VALUES ($1, $2, $3, $4, $5, $6, 'comment')`,
            [assetId, storagePath, file.filename, file.mimetype, file.buffer.byteLength, sha256],
          )
          await client.query('INSERT INTO quote_comment_attachments (comment_id, asset_id) VALUES ($1, $2)', [commentId, assetId])
        }
        if (commentBroadcasts(commentType)) {
          const allowed = await allowedMentionNames(client, QUOTE_MENTION_ROLE_CODES, mentions.map((item) => item.unionId))
          const validMentions = validMentionUnionIds(mentions, allowed)
          for (const unionId of validMentions) {
            await client.query('INSERT INTO quote_comment_mentions (comment_id, mentioned_union_id, mentioned_name) VALUES ($1, $2, $3)', [commentId, unionId, allowed.get(unionId)])
          }
          const relatedRecipients = quoteCommentRelatedRecipients({
            authorUnionId: sessionUser.unionId,
            hasSalesRole: scope.hasSalesRole,
            hasQuoterRole: scope.hasQuoterRole,
            salespersonUnionId: quote.salesperson_union_id,
            quoterUnionId: quote.quoter_union_id,
          })
          await enqueueCommentFeishuNotifications(client, {
            kind: 'quote',
            authorUnionId: sessionUser.unionId,
            authorName: sessionUser.name,
            body,
            entityId: quote.id,
            actionUrl: `${config.PUBLIC_BASE_URL ?? config.WEB_BASE_URL}/quotes/${request.params.recordId}`,
            commentId,
            recipients: [...relatedRecipients, ...validMentions],
          })
          await enqueueQuoteCommentArchive(client, quote.id, commentId)
        }
        if (idempotencyKey) {
          await client.query('UPDATE quote_comment_requests SET comment_id = $2 WHERE idempotency_key = $1', [idempotencyKey, commentId])
        }
      }
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError) => request.log.error({ err: rollbackError, quoteId: quote.id }, 'Comment rollback failed'))
      await Promise.all(writtenPaths.map(async (filePath) => {
        try { await fs.unlink(filePath) } catch { /* database rollback may leave no file to remove */ }
      }))
      request.log.error({ err: error, quoteId: quote.id }, 'Comment creation failed')
      const code = error instanceof Error ? error.message : ''
      if (code === 'quote_comment_idempotency_key_reused' || code === 'quote_comment_idempotency_in_progress') return reply.code(409).send({ error: code })
      return reply.code(500).send({ error: 'comment_create_failed' })
    } finally {
      client.release()
    }
    const comment = await loadMappedQuoteComment(pool, commentId, request.params.recordId)
    if (!comment) return reply.code(500).send({ error: 'comment_create_failed' })
    return { comment }
  })

  app.patch<{ Params: { recordId: string; commentId: string }; Body: { commentType?: unknown } }>('/api/quotes/:recordId/comments/:commentId', async (request, reply) => {
    const sessionUser = await getSessionUser(request, config, pool)
    if (!sessionUser) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const nextType = parseRequiredCommentType(request.body?.commentType)
    if (!nextType) return reply.code(400).send({ error: 'invalid_comment_type' })
    const quote = await findQuoteCommentQuote(pool, request.params.recordId)
    if (!quote) return reply.code(404).send({ error: 'quote_not_found' })
    const scope = await getQuoteScope(pool, sessionUser)
    if (!await quoteBelongsToScope(pool, scope, quote)) return reply.code(404).send({ error: 'quote_not_found' })
    if (!await quoteBelongsToScope(pool, quoteWorkflowScope(scope), quote)) return reply.code(403).send({ error: 'quote_read_only' })
    const updated = await updateOwnedCommentType(pool, {
      table: 'quote_comments',
      recordColumn: 'quote_id',
      commentId: request.params.commentId,
      recordId: quote.id,
      authorUnionId: sessionUser.unionId,
      nextType,
      canMarkQuoterNote: Boolean(scope.hasQuoterRole && !scope.isSuperAdmin),
    })
    if (updated.error) return reply.code(updated.status).send({ error: updated.error })
    const comment = await loadMappedQuoteComment(pool, request.params.commentId, request.params.recordId)
    if (!comment) return reply.code(404).send({ error: 'comment_not_found' })
    return { comment }
  })

  app.get<{ Params: { recordId: string; assetId: string } }>('/api/quotes/:recordId/comments/assets/:assetId', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const scope = await getQuoteScope(pool, session)
    const quote = await findQuoteCommentQuote(pool, request.params.recordId)
    if (!quote || !canAccessTestRecord(quote, session.unionId)) return reply.code(404).send({ error: 'comment_asset_not_found' })
    const canReadAllComments = await canReadPrivateCommentsAcrossScope(pool, session, 'quotation')
    if (!canReadAllComments && !await quoteBelongsToScope(pool, scope, quote)) return reply.code(404).send({ error: 'comment_asset_not_found' })
    const result = await pool.query<{ storage_path: string; content_type: string | null; original_name: string }>(
      `SELECT a.storage_path, a.content_type, a.original_name
       FROM file_assets a
       JOIN quote_comment_attachments ca ON ca.asset_id = a.id
       JOIN quote_comments c ON c.id = ca.comment_id
       JOIN quotes q ON q.id = c.quote_id
       WHERE a.id = $1 AND (q.id::text = $2 OR q.feishu_record_id = $2) AND a.access_scope = 'comment' AND a.deleted_at IS NULL
         AND ${commentListVisibleSql('c', '$3', '$4')}`,
      [request.params.assetId, request.params.recordId, session.unionId, canReadAllComments],
    )
    const asset = result.rows[0]
    if (!asset) return reply.code(404).send({ error: 'comment_asset_not_found' })
    try {
      reply.header('cache-control', 'private, max-age=300').type(asset.content_type || 'application/octet-stream')
      return reply.send(await fs.readFile(path.resolve(config.BUSINESS_DATA_DIR, asset.storage_path)))
    } catch {
      return reply.code(404).send({ error: 'comment_asset_not_found' })
    }
  })

  registerQuoteCommentMutateRoutes(app, config, pool)
}
