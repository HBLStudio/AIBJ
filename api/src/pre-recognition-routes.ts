import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { MAX_IMAGE_UPLOAD_TOTAL_BYTES, multipartLimitError } from '../../shared/upload-limits.js'
import type { BaseImage } from './feishu-base.js'
import { getSessionUser } from './feishu-auth.js'
import { canCreateQuote, getQuoteScope } from './quote-access.js'
import {
  MAX_PRE_RECOGNITION_IMAGES,
  createPreRecognitionJob,
  getPreRecognitionJob,
  normalizeClientProductId,
  normalizePreRecognitionDescription,
} from './pre-recognition.js'

const JOB_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export async function registerPreRecognitionRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post('/api/quotes/pre-recognition', async (request, reply) => {
    const sessionUser = await getSessionUser(request, config, pool)
    if (!sessionUser) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const scope = await getQuoteScope(pool, sessionUser)
    if (!canCreateQuote(scope)) return reply.code(403).send({ error: 'pre_recognition_forbidden' })
    if (!request.isMultipart()) return reply.code(400).send({ error: 'multipart_required' })

    let clientProductId: string | null = null
    let description = ''
    let clientProductSeen = false
    let descriptionSeen = false
    const images: BaseImage[] = []
    let imageBytes = 0
    try {
      for await (const part of request.parts()) {
        if (part.type === 'field' && part.fieldname === 'clientProductId') {
          if (clientProductSeen) return reply.code(400).send({ error: 'pre_recognition_input_invalid' })
          clientProductSeen = true
          clientProductId = normalizeClientProductId(part.value)
          if (!clientProductId) return reply.code(400).send({ error: 'pre_recognition_input_invalid' })
        } else if (part.type === 'field' && part.fieldname === 'description') {
          if (descriptionSeen) return reply.code(400).send({ error: 'pre_recognition_input_invalid' })
          descriptionSeen = true
          const parsed = normalizePreRecognitionDescription(part.value)
          if (parsed === null) return reply.code(400).send({ error: 'pre_recognition_input_invalid' })
          description = parsed
        } else if (part.type === 'file') {
          if (!part.mimetype.startsWith('image/')) return reply.code(415).send({ error: 'image_type_invalid' })
          if (images.length >= MAX_PRE_RECOGNITION_IMAGES) return reply.code(400).send({ error: 'pre_recognition_images_too_many' })
          const buffer = await part.toBuffer()
          imageBytes += buffer.byteLength
          if (imageBytes > MAX_IMAGE_UPLOAD_TOTAL_BYTES) return reply.code(413).send({ error: 'image_total_too_large' })
          images.push({ filename: part.filename || 'image.png', mimetype: part.mimetype, buffer })
        }
      }
    } catch (error) {
      const limit = multipartLimitError(error)
      if (limit === 'image_too_large') return reply.code(413).send({ error: limit })
      if (limit === 'image_too_many') return reply.code(400).send({ error: limit })
      throw error
    }
    if (!clientProductId) return reply.code(400).send({ error: 'pre_recognition_input_invalid' })
    if (!images.length) return reply.code(400).send({ error: 'pre_recognition_images_required' })

    try {
      return await createPreRecognitionJob(pool, config, {
        clientProductId,
        salespersonUnionId: sessionUser.unionId,
        description,
        images,
        actorId: sessionUser.userId,
        actingAsRole: sessionUser.actingAsRole,
      })
    } catch (error) {
      request.log.error({ err: error }, 'Pre-recognition job creation failed')
      const code = error instanceof Error ? error.message : ''
      if (code === 'image_too_large' || code === 'image_total_too_large') return reply.code(413).send({ error: code })
      if (code === 'image_too_many') return reply.code(400).send({ error: code })
      if (
        code === 'pre_recognition_images_required'
        || code === 'pre_recognition_images_too_many'
        || code === 'pre_recognition_salesperson_invalid'
        || code === 'product_image_invalid'
        || code === 'product_image_type_invalid'
        || code === 'image_too_small'
      ) return reply.code(400).send({ error: code })
      return reply.code(500).send({ error: 'pre_recognition_create_failed' })
    }
  })

  app.get<{ Params: { jobId: string } }>('/api/quotes/pre-recognition/:jobId', async (request, reply) => {
    const sessionUser = await getSessionUser(request, config, pool)
    if (!sessionUser) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const scope = await getQuoteScope(pool, sessionUser)
    if (!canCreateQuote(scope)) return reply.code(403).send({ error: 'pre_recognition_forbidden' })
    if (!JOB_ID_PATTERN.test(request.params.jobId)) return reply.code(400).send({ error: 'pre_recognition_input_invalid' })
    const job = await getPreRecognitionJob(pool, request.params.jobId, sessionUser.unionId)
    if (!job) return reply.code(404).send({ error: 'pre_recognition_not_found' })
    return job
  })
}
