import fs from 'node:fs/promises'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { MAX_IMAGE_UPLOAD_TOTAL_BYTES } from '../../shared/upload-limits.js'
import { enqueueQuoteCommentArchive } from './quote-save-records.js'
import { QUOTE_MENTION_ROLE_CODES, allowedMentionNames, validMentionUnionIds } from './comment-mentions.js'
import { commentBroadcasts } from './comment-privacy.js'
import { getSessionUser } from './feishu-auth.js'
import { getQuoteScope, quoteBelongsToScope, quoteWorkflowScope } from './quote-access.js'
import {
  commentArchiveRevision,
  commentEditFingerprint,
  parseKeepAttachmentIds,
  parseMentionInputs,
  readIdempotencyKey,
  updateOwnedCommentContent,
  withdrawOwnedComment,
  type CommentFile,
  type MentionInput,
} from './comment-lifecycle.js'
import { findQuoteCommentQuote, loadMappedQuoteComment } from './quote-comment-query.js'

export function registerQuoteCommentMutateRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.put<{ Params: { recordId: string; commentId: string } }>('/api/quotes/:recordId/comments/:commentId', async (request, reply) => {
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
    let mentions: MentionInput[] = []
    let keepAttachmentIds: string[] | undefined
    const files: CommentFile[] = []
    let fileBytes = 0
    try {
      for await (const part of request.parts()) {
        if (part.type === 'field' && part.fieldname === 'body') body = String(part.value ?? '').trim()
        if (part.type === 'field' && part.fieldname === 'mentions') {
          const parsed = parseMentionInputs(String(part.value ?? '[]'))
          if (!parsed) return reply.code(400).send({ error: 'invalid_mentions' })
          mentions = parsed
        }
        if (part.type === 'field' && part.fieldname === 'keepAttachmentIds') {
          const parsed = parseKeepAttachmentIds(String(part.value ?? ''))
          if (parsed === null) return reply.code(400).send({ error: 'comment_images_invalid' })
          keepAttachmentIds = parsed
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
    if (!body && files.length === 0 && keepAttachmentIds?.length === 0) return reply.code(400).send({ error: 'comment_content_required' })

    const client = await pool.connect()
    let reuseExisting = false
    const writtenPaths: string[] = []
    try {
      await client.query('BEGIN')
      if (idempotencyKey) {
        const fingerprint = commentEditFingerprint(request.params.commentId, body, mentions, keepAttachmentIds, files)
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
        if (existing.quote_id !== quote.id || existing.owner_union_id !== sessionUser.unionId || existing.request_fingerprint !== fingerprint) {
          throw new Error('quote_comment_idempotency_key_reused')
        }
        if (existing.comment_id) {
          if (existing.comment_id !== request.params.commentId) throw new Error('quote_comment_idempotency_key_reused')
          reuseExisting = true
        } else if (!inserted) {
          throw new Error('quote_comment_idempotency_in_progress')
        }
      }
      if (!reuseExisting) {
        const allowed = await allowedMentionNames(client, QUOTE_MENTION_ROLE_CODES, mentions.map((item) => item.unionId))
        const validMentions = validMentionUnionIds(mentions, allowed)
        const updated = await updateOwnedCommentContent(client, {
          table: 'quote_comments',
          recordColumn: 'quote_id',
          attachmentTable: 'quote_comment_attachments',
          mentionTable: 'quote_comment_mentions',
          commentId: request.params.commentId,
          recordId: quote.id,
          authorUnionId: sessionUser.unionId,
          body,
          mentions: validMentions.map((unionId) => ({ unionId, name: allowed.get(unionId) ?? '' })),
          keepAttachmentIds,
          files,
          storageDirId: quote.id,
          businessDataDir: config.BUSINESS_DATA_DIR,
          writtenPaths,
        })
        if (updated.error) {
          await client.query('ROLLBACK')
          return reply.code(updated.status).send({ error: updated.error })
        }
        if (commentBroadcasts(updated.commentType) && updated.editedAt) {
          await enqueueQuoteCommentArchive(client, quote.id, request.params.commentId, commentArchiveRevision('edit', updated.editedAt))
        }
        if (idempotencyKey) {
          await client.query('UPDATE quote_comment_requests SET comment_id = $2 WHERE idempotency_key = $1', [idempotencyKey, request.params.commentId])
        }
      }
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError) => request.log.error({ err: rollbackError, quoteId: quote.id }, 'Comment edit rollback failed'))
      await Promise.all(writtenPaths.map(async (filePath) => {
        try { await fs.unlink(filePath) } catch { /* database rollback may leave no file to remove */ }
      }))
      request.log.error({ err: error, quoteId: quote.id }, 'Comment edit failed')
      const code = error instanceof Error ? error.message : ''
      if (code === 'quote_comment_idempotency_key_reused' || code === 'quote_comment_idempotency_in_progress') return reply.code(409).send({ error: code })
      return reply.code(500).send({ error: 'comment_update_failed' })
    } finally {
      client.release()
    }
    const comment = await loadMappedQuoteComment(pool, request.params.commentId, request.params.recordId)
    if (!comment) return reply.code(404).send({ error: 'comment_not_found' })
    return { comment }
  })

  app.post<{ Params: { recordId: string; commentId: string } }>('/api/quotes/:recordId/comments/:commentId/withdraw', async (request, reply) => {
    const sessionUser = await getSessionUser(request, config, pool)
    if (!sessionUser) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const quote = await findQuoteCommentQuote(pool, request.params.recordId)
    if (!quote) return reply.code(404).send({ error: 'quote_not_found' })
    const scope = await getQuoteScope(pool, sessionUser)
    if (!await quoteBelongsToScope(pool, scope, quote)) return reply.code(404).send({ error: 'quote_not_found' })
    if (!await quoteBelongsToScope(pool, quoteWorkflowScope(scope), quote)) return reply.code(403).send({ error: 'quote_read_only' })
    const withdrawn = await withdrawOwnedComment(pool, {
      table: 'quote_comments',
      recordColumn: 'quote_id',
      commentId: request.params.commentId,
      recordId: quote.id,
      authorUnionId: sessionUser.unionId,
    })
    if (withdrawn.error) return reply.code(withdrawn.status).send({ error: withdrawn.error })
    if (commentBroadcasts(withdrawn.commentType) && withdrawn.withdrawnAt) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await enqueueQuoteCommentArchive(client, quote.id, request.params.commentId, commentArchiveRevision('withdraw', withdrawn.withdrawnAt))
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK').catch((rollbackError) => request.log.error({ err: rollbackError, quoteId: quote.id }, 'Comment withdraw archive rollback failed'))
        request.log.error({ err: error, quoteId: quote.id }, 'Comment withdraw archive failed')
      } finally {
        client.release()
      }
    }
    const comment = await loadMappedQuoteComment(pool, request.params.commentId, request.params.recordId)
    if (!comment) return reply.code(404).send({ error: 'comment_not_found' })
    return { comment }
  })
}
