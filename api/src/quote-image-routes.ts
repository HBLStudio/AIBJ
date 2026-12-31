import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { MAX_IMAGE_UPLOAD_TOTAL_BYTES } from '../../shared/upload-limits.js'
import type { BaseImage } from './feishu-base.js'
import { getSessionUser } from './feishu-auth.js'
import { getQuoteScope, quoteBelongsToScope, quoteCanCopy, quoteCanDelete, quoteCanEditImages, quoteCanReplaceCadImages, quoteCanWrite, quoteWorkflowScope } from './quote-access.js'
import {
  applyQuoteCadImages,
  applyQuoteProductImages,
  parseQuoteImageInsertAt,
  parseQuoteImageKeep,
} from './quote-image-write.js'
import { quotePayloadFields } from './quote-payload.js'
import { normalizeQuoteImageMetadata } from './quote-store-formatters.js'
import { resolveRecognitionDetails } from './quote-reference.js'
import { getQuoteByIdOrFeishu, quoteRowFromDb } from './quote-store.js'

export async function registerQuoteImageRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.put<{ Params: { recordId: string } }>('/api/quotes/:recordId/images', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    if (!request.isMultipart()) return reply.code(400).send({ error: 'multipart_required' })
    const quote = await getQuoteByIdOrFeishu(pool, request.params.recordId)
    if (!quote) return reply.code(404).send({ error: 'quote_not_found' })
    let scope = await getQuoteScope(pool, session)
    if (!await quoteBelongsToScope(pool, scope, quote)) return reply.code(404).send({ error: 'quote_not_found' })
    if (!await quoteCanWrite(pool, scope, quote)) return reply.code(403).send({ error: 'quote_read_only' })
    if (!quoteCanEditImages(quote, scope)) return reply.code(403).send({ error: 'quote_images_not_editable' })

    let keepRaw: string | undefined
    let insertAtRaw: string | undefined
    const files: BaseImage[] = []
    let imageBytes = 0
    try {
      for await (const part of request.parts()) {
        if (part.type === 'field' && part.fieldname === 'keep') keepRaw = String(part.value ?? '')
        else if (part.type === 'field' && part.fieldname === 'insertAt') insertAtRaw = String(part.value ?? '')
        else if (part.type === 'file') {
          if (!part.mimetype.startsWith('image/')) return reply.code(400).send({ error: 'product_image_type_invalid' })
          const buffer = await part.toBuffer()
          imageBytes += buffer.byteLength
          if (imageBytes > MAX_IMAGE_UPLOAD_TOTAL_BYTES) return reply.code(413).send({ error: 'image_total_too_large' })
          files.push({ filename: part.filename || 'image.png', mimetype: part.mimetype, buffer })
        }
      }
    } catch (error) {
      if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') return reply.code(413).send({ error: 'image_too_large' })
      throw error
    }

    const keepIds = parseQuoteImageKeep(keepRaw ?? '[]')
    if (!keepIds) return reply.code(400).send({ error: 'quote_images_invalid' })
    const insertAt = parseQuoteImageInsertAt(insertAtRaw, files.length, keepIds.length)
    if (!insertAt) return reply.code(400).send({ error: 'quote_images_invalid' })

    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const locked = await client.query<{ status: string; payload: unknown; owner_id: string | null }>(
        'SELECT status, payload, owner_id FROM quotes WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
        [quote.id],
      )
      if (!locked.rowCount) throw new Error('quote_not_found')
      scope = await getQuoteScope(client, session)
      const lockedQuote = { ...quote, status: locked.rows[0]!.status, payload: locked.rows[0]!.payload, owner_id: locked.rows[0]!.owner_id }
      if (!await quoteBelongsToScope(client, scope, lockedQuote)) throw new Error('quote_not_found')
      if (!await quoteCanWrite(client, scope, lockedQuote)) throw new Error('quote_read_only')
      if (!quoteCanEditImages(lockedQuote, scope)) throw new Error('quote_images_not_editable')
      await applyQuoteProductImages(client, config, {
        quoteId: quote.id,
        actorId: session.userId,
        actingAsRole: session.actingAsRole,
        keepIds,
        files,
        insertAt,
      })
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error({ err: error, quoteId: quote.id }, 'Quote image update failed')
      const code = error instanceof Error ? error.message : ''
      if (code === 'quote_not_found') return reply.code(404).send({ error: code })
      if (code === 'quote_read_only' || code === 'quote_images_not_editable') return reply.code(403).send({ error: code })
      if (code === 'quote_images_required' || code === 'quote_images_invalid' || code === 'quote_images_too_many' || code === 'product_image_invalid' || code === 'product_image_type_invalid' || code === 'image_too_small') {
        return reply.code(400).send({ error: code })
      }
      if (code === 'image_too_large' || code === 'image_total_too_large') return reply.code(413).send({ error: code })
      return reply.code(500).send({ error: 'quote_images_update_failed' })
    } finally {
      client.release()
    }

    const updated = await getQuoteByIdOrFeishu(pool, quote.id)
    if (!updated) return reply.code(404).send({ error: 'quote_not_found' })
    const mapped = quoteRowFromDb(updated)
    const canEdit = await quoteCanWrite(pool, scope, updated)
    return {
      ...mapped,
      canEdit,
      canAccessForWorkflow: await quoteBelongsToScope(pool, quoteWorkflowScope(scope), updated),
      canEditForWorkflow: await quoteCanWrite(pool, quoteWorkflowScope(scope), updated),
      hasWorkspaceEditor: Boolean(scope.hasWorkspaceEditor),
      canEditImages: canEdit && quoteCanEditImages(updated, scope),
      canEditCadImages: await quoteCanReplaceCadImages(pool, session, updated),
      canCopy: quoteCanCopy(scope, updated),
      canDelete: quoteCanDelete(scope, updated),
      recognitionDetails: await resolveRecognitionDetails(pool, mapped.recognitionResult, mapped.material, mapped.style),
    }
  })

  app.put<{ Params: { recordId: string } }>('/api/quotes/:recordId/cad-images', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    if (!request.isMultipart()) return reply.code(400).send({ error: 'multipart_required' })
    const quote = await getQuoteByIdOrFeishu(pool, request.params.recordId)
    if (!quote) return reply.code(404).send({ error: 'quote_not_found' })
    let scope = await getQuoteScope(pool, session)
    if (!await quoteBelongsToScope(pool, scope, quote)) return reply.code(404).send({ error: 'quote_not_found' })
    if (!await quoteCanReplaceCadImages(pool, session, quote)) return reply.code(403).send({ error: 'quote_cad_images_not_editable' })

    let keepRaw: string | undefined
    let insertAtRaw: string | undefined
    const files: BaseImage[] = []
    let imageBytes = 0
    try {
      for await (const part of request.parts()) {
        if (part.type === 'field' && part.fieldname === 'keep') keepRaw = String(part.value ?? '')
        else if (part.type === 'field' && part.fieldname === 'insertAt') insertAtRaw = String(part.value ?? '')
        else if (part.type === 'file') {
          if (!part.mimetype.startsWith('image/')) return reply.code(400).send({ error: 'quote_cad_image_type_invalid' })
          const buffer = await part.toBuffer()
          imageBytes += buffer.byteLength
          if (imageBytes > MAX_IMAGE_UPLOAD_TOTAL_BYTES) return reply.code(413).send({ error: 'image_total_too_large' })
          files.push({ filename: part.filename || 'image.png', mimetype: part.mimetype, buffer })
        }
      }
    } catch (error) {
      if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') return reply.code(413).send({ error: 'image_too_large' })
      throw error
    }

    const keepIds = parseQuoteImageKeep(keepRaw ?? '[]')
    if (!keepIds || files.length !== 1) return reply.code(400).send({ error: 'quote_cad_images_replace_invalid' })
    const insertAt = parseQuoteImageInsertAt(insertAtRaw, files.length, keepIds.length)
    if (!insertAt) return reply.code(400).send({ error: 'quote_images_invalid' })

    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const locked = await client.query<{ status: string; payload: unknown; owner_id: string | null }>(
        'SELECT status, payload, owner_id FROM quotes WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
        [quote.id],
      )
      if (!locked.rowCount) throw new Error('quote_not_found')
      scope = await getQuoteScope(client, session)
      const lockedQuote = { ...quote, status: locked.rows[0]!.status, payload: locked.rows[0]!.payload, owner_id: locked.rows[0]!.owner_id }
      if (!await quoteBelongsToScope(client, scope, lockedQuote)) throw new Error('quote_not_found')
      if (!await quoteCanReplaceCadImages(client, session, lockedQuote)) throw new Error('quote_cad_images_not_editable')
      const currentCadImages = normalizeQuoteImageMetadata(quotePayloadFields(lockedQuote.payload).CAD图)
      if (keepIds.length !== Math.max(currentCadImages.length - 1, 0)) throw new Error('quote_cad_images_replace_invalid')
      await applyQuoteCadImages(client, config, {
        quoteId: quote.id,
        actorId: session.userId,
        actingAsRole: session.actingAsRole,
        keepIds,
        files,
        insertAt,
      })
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error({ err: error, quoteId: quote.id }, 'Quote CAD image update failed')
      const code = error instanceof Error ? error.message : ''
      if (code === 'quote_not_found') return reply.code(404).send({ error: code })
      if (code === 'quote_cad_images_not_editable') return reply.code(403).send({ error: code })
      if (code === 'quote_cad_images_replace_invalid' || code === 'quote_images_required' || code === 'quote_images_invalid' || code === 'quote_images_too_many' || code === 'product_image_invalid' || code === 'image_too_small') return reply.code(400).send({ error: code })
      if (code === 'image_too_large' || code === 'image_total_too_large') return reply.code(413).send({ error: code })
      return reply.code(500).send({ error: 'quote_cad_images_update_failed' })
    } finally {
      client.release()
    }

    const updated = await getQuoteByIdOrFeishu(pool, quote.id)
    if (!updated) return reply.code(404).send({ error: 'quote_not_found' })
    const mapped = quoteRowFromDb(updated)
    const canEdit = await quoteCanWrite(pool, scope, updated)
    return {
      ...mapped,
      canEdit,
      canAccessForWorkflow: await quoteBelongsToScope(pool, quoteWorkflowScope(scope), updated),
      canEditForWorkflow: await quoteCanWrite(pool, quoteWorkflowScope(scope), updated),
      hasWorkspaceEditor: Boolean(scope.hasWorkspaceEditor),
      canEditImages: canEdit && quoteCanEditImages(updated, scope),
      canEditCadImages: await quoteCanReplaceCadImages(pool, session, updated),
      canCopy: quoteCanCopy(scope, updated),
      canDelete: quoteCanDelete(scope, updated),
      recognitionDetails: await resolveRecognitionDetails(pool, mapped.recognitionResult, mapped.material, mapped.style),
    }
  })
}
