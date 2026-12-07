import type { FastifyInstance } from 'fastify'
import crypto from 'node:crypto'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { pearlPriceBaseToken, pearlPriceTableId, preRecognitionTableId, supplierRosterTableId } from '../../shared/config.js'
import { parseJsonObject } from '../../shared/json.js'
import { cardActionResponse } from './access-request-card.js'
import { handleAccessRequestCardAction } from './access-requests.js'
import { handleProductionCloseCardAction } from './production-close-card-actions.js'
import { isProductionCloseCardAction } from './production-close-card.js'
import type { EventLogger } from './feishu-event-subscription.js'
import { insertFeishuSyncRecord, resolveFeishuSyncAction, type FeishuEventAction } from './feishu-sync-events.js'
import { enqueueJob } from './job-enqueue.js'
import { findLinkedNewQuoteRecordIdsBatch, isProductionOrderTableEvent, productionOrderBaseTokens } from './production-order-inbound.js'
import { isRegisteredReferenceTable } from './reference-sync.js'
export { ensureFeishuQuoteEventSubscription } from './feishu-event-subscription.js'
const BITABLE_RECORD_CHANGED_EVENT = 'drive.file.bitable_record_changed_v1'
const BITABLE_RECORD_CREATED_EVENT = 'drive.file.bitable_record_created_v1'
const MAX_EVENT_IDENTIFIER_LENGTH = 200
const MAX_EVENT_ACTIONS = 200

type JsonObject = Record<string, unknown>
const jsonObjectSchema = z.record(z.string(), z.unknown())

function objectValue(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {}
}

function textValue(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

export function normalizeFeishuEventPayload(raw: unknown) {
  const source = objectValue(raw)
  const header = objectValue(source.header)
  const nestedEvent = objectValue(source.event)
  const event = Object.keys(nestedEvent).length ? nestedEvent : source
  const actionList = Array.isArray(event.action_list)
    ? event.action_list
    : Array.isArray(event.actionList)
      ? event.actionList
      : []

  return {
    source,
    header,
    event,
    eventId: textValue(header.event_id ?? header.eventId ?? source.event_id ?? source.eventId),
    eventType: textValue(header.event_type ?? header.eventType ?? source.event_type ?? source.eventType),
    fileToken: textValue(event.file_token ?? event.fileToken),
    tableId: textValue(event.table_id ?? event.tableId),
    revision: textValue(event.revision),
    actionList,
  }
}

/** Validate the untrusted webhook envelope before any auth or persistence work. */
export function parseFeishuEventPayload(raw: unknown) {
  const sourceResult = jsonObjectSchema.safeParse(raw)
  if (!sourceResult.success) throw new Error('invalid_feishu_event_body')
  const source = sourceResult.data
  for (const key of ['header', 'event'] as const) {
    const value = source[key]
    if (value !== undefined && !jsonObjectSchema.safeParse(value).success) throw new Error(`invalid_feishu_event_${key}`)
  }
  const normalized = normalizeFeishuEventPayload(source)
  if ([normalized.eventId, normalized.eventType, normalized.fileToken, normalized.tableId, normalized.revision].some((value) => value.length > MAX_EVENT_IDENTIFIER_LENGTH)) {
    throw new Error('invalid_feishu_event_identifier')
  }
  const actionValue = normalized.event.action_list ?? normalized.event.actionList
  if (actionValue !== undefined) {
    if (!Array.isArray(actionValue) || actionValue.length > MAX_EVENT_ACTIONS || actionValue.some((action) => !jsonObjectSchema.safeParse(action).success)) {
      throw new Error('invalid_feishu_event_actions')
    }
  }
  return normalized
}

export function isBitableRecordEventType(eventType: string) {
  return eventType === BITABLE_RECORD_CHANGED_EVENT || eventType === BITABLE_RECORD_CREATED_EVENT
}

export function isPersonnelTableEvent(
  event: ReturnType<typeof normalizeFeishuEventPayload>,
  config: AppConfig,
) {
  return Boolean(
    config.FEISHU_ROLE_BASE_TOKEN
    && config.FEISHU_ROLE_TABLE_ID
    && event.fileToken === config.FEISHU_ROLE_BASE_TOKEN
    && event.tableId === config.FEISHU_ROLE_TABLE_ID
  )
}

export function isPearlPriceTableEvent(
  event: ReturnType<typeof normalizeFeishuEventPayload>,
  config: AppConfig,
) {
  return event.fileToken === pearlPriceBaseToken(config) && event.tableId === pearlPriceTableId(config)
}

export function isAuthorizedBitableEvent(
  event: ReturnType<typeof normalizeFeishuEventPayload>,
  config: AppConfig,
) {
  if (!isBitableRecordEventType(event.eventType)) return false
  const sources = [
    { baseToken: config.FEISHU_QUOTE_BASE_TOKEN, tableId: config.FEISHU_QUOTE_TABLE_ID },
    { baseToken: config.FEISHU_QUOTE_BASE_TOKEN, tableId: preRecognitionTableId(config) },
    { baseToken: config.FEISHU_LABOR_CONTRACT_BASE_TOKEN, tableId: config.FEISHU_NEW_QUOTE_TABLE_ID },
    { baseToken: pearlPriceBaseToken(config), tableId: pearlPriceTableId(config) },
    ...productionOrderBaseTokens(config).map((baseToken) => ({
      baseToken,
      tableId: config.FEISHU_PRODUCTION_ORDER_TABLE_ID,
    })),
  ].filter((source): source is { baseToken: string; tableId: string } => Boolean(source.baseToken && source.tableId))
  return sources.some((source) => source.baseToken === event.fileToken && source.tableId === event.tableId)
}

export function resolveFeishuEventJobType(event: ReturnType<typeof normalizeFeishuEventPayload>, config: AppConfig) {
  if (isPersonnelTableEvent(event, config)) return null
  if (event.fileToken === config.FEISHU_LABOR_CONTRACT_BASE_TOKEN && event.tableId === config.FEISHU_NEW_QUOTE_TABLE_ID) return 'feishu.new_quote.sync'
  if (event.fileToken === config.FEISHU_QUOTE_BASE_TOKEN && event.tableId === config.FEISHU_QUOTE_TABLE_ID) return 'feishu.quote.sync'
  if (event.fileToken === config.FEISHU_QUOTE_BASE_TOKEN && event.tableId === preRecognitionTableId(config)) return 'feishu.pre_recognition.sync'
  if (isPearlPriceTableEvent(event, config)) return 'feishu.pearl_price.sync'
  return null
}

export function feishuEventAction(action: JsonObject): FeishuEventAction {
  const type = textValue(action.type ?? action.action)
  if (
    action.record_deleted !== undefined
    || action.recordDeleted !== undefined
    || type === 'record_deleted'
    || type === 'delete'
    || type === 'deleted'
  ) return 'deleted'
  if (
    action.record_added !== undefined
    || action.recordAdded !== undefined
    || type === 'record_added'
    || type === 'add'
    || type === 'added'
    || type === 'create'
    || type === 'created'
  ) return 'added'
  return 'changed'
}

export function decryptFeishuEncrypt(encrypt: string, encryptKey: string): Record<string, unknown> {
  const key = crypto.createHash('sha256').update(encryptKey).digest()
  const buffer = Buffer.from(encrypt, 'base64')
  if (buffer.length <= 16) throw new Error('feishu_encrypt_payload_too_short')
  const iv = buffer.subarray(0, 16)
  const data = buffer.subarray(16)
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv)
  const plain = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
  const payload = parseJsonObject(plain)
  if (!payload) throw new Error('feishu_encrypt_invalid_payload')
  return payload
}

function collectEventActions(event: ReturnType<typeof normalizeFeishuEventPayload>) {
  if (event.actionList.length) return event.actionList.map(objectValue)
  const recordId = textValue(event.event.record_id ?? event.event.recordId)
  if (!recordId) return []
  return [{
    record_id: recordId,
    type: event.eventType === BITABLE_RECORD_CREATED_EVENT ? 'record_added' : 'record_edited',
  }]
}

async function enqueueInboundBitableJobs(input: {
  pool: Pool
  config: AppConfig
  log: EventLogger
  event: ReturnType<typeof normalizeFeishuEventPayload>
  jobType: string
  tableId: string
  actions: JsonObject[]
  revision?: string
  actionOverride?: FeishuEventAction
}) {
  const eventId = input.event.eventId
  const eventType = input.event.eventType || 'unknown'
  for (const actionValue of input.actions) {
    const recordId = textValue(actionValue.record_id ?? actionValue.recordId)
    if (!eventId || !input.tableId || !recordId) continue
    const client = await input.pool.connect()
    let discard = false
    const onError = () => { discard = true }
    client.on?.('error', onError)
    try {
      await client.query('BEGIN')
      const inserted = await client.query(
        `INSERT INTO inbound_events (event_id, table_id, record_id, event_type, payload)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (event_id, table_id, record_id) DO NOTHING
         RETURNING id`,
        [eventId, input.tableId, recordId, eventType, { header: input.event.header, event: input.event.event, action: actionValue }],
      )
      if (!inserted.rowCount) {
        await client.query('ROLLBACK').catch(() => { discard = true })
        continue
      }
      const rawAction = input.actionOverride ?? feishuEventAction(actionValue)
      const resolvedAction = await resolveFeishuSyncAction(client, {
        jobType: input.jobType, action: rawAction, eventType, tableId: input.tableId, recordId,
      })
      await insertFeishuSyncRecord(client, input.config, {
        jobType: input.jobType, action: resolvedAction, eventId, tableId: input.tableId, recordId,
      })
      const payload: JsonObject = { eventId, tableId: input.tableId, recordId, action: rawAction }
      if (input.revision) payload.revision = input.revision
      await enqueueJob(client, input.jobType, payload)
      await client.query('COMMIT')
      input.log.info({ eventId, tableId: input.tableId, recordId, jobType: input.jobType, action: rawAction, syncAction: resolvedAction }, 'Feishu event queued for worker')
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError) => {
        discard = true
        input.log.error({ err: rollbackError, eventId, tableId: input.tableId, recordId }, 'Feishu event rollback failed')
      })
      input.log.error({ err: error, eventId, tableId: input.tableId, recordId }, 'Feishu event enqueue failed')
      throw error
    } finally {
      client.removeListener?.('error', onError)
      client.release(discard)
    }
  }
}

function resolveEventBody(raw: unknown, config: AppConfig, log: EventLogger): JsonObject {
  const source = objectValue(raw)
  if (typeof source.encrypt === 'string' && source.encrypt) {
    if (!config.FEISHU_EVENT_ENCRYPT_KEY) {
      log.warn({ hasEncrypt: true }, 'Received encrypted Feishu event but FEISHU_EVENT_ENCRYPT_KEY is not configured')
      throw new Error('feishu_encrypt_key_missing')
    }
    const decrypted = decryptFeishuEncrypt(source.encrypt, config.FEISHU_EVENT_ENCRYPT_KEY)
    log.info({ decryptedKeys: Object.keys(decrypted), type: decrypted.type, eventType: objectValue(decrypted.header).event_type }, 'Decrypted Feishu event')
    return decrypted
  }
  return source
}

export async function registerFeishuEventRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post('/api/webhooks/feishu/events', async (request, reply) => {
    let body: JsonObject
    try {
      body = resolveEventBody(request.body, config, request.log)
    } catch (error) {
      request.log.error({ err: error, bodyKeys: request.body && typeof request.body === 'object' ? Object.keys(request.body as object) : [] }, 'Failed to resolve Feishu event body')
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'invalid_feishu_event' })
    }

    let event: ReturnType<typeof normalizeFeishuEventPayload>
    try {
      event = parseFeishuEventPayload(body)
    } catch (error) {
      request.log.warn({ err: error, bodyKeys: Object.keys(body) }, 'Invalid Feishu webhook payload')
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'invalid_feishu_event' })
    }
    request.log.info({
      bodyKeys: body && typeof body === 'object' ? Object.keys(body) : [],
      type: body?.type,
      eventType: event.eventType,
      tableId: event.tableId,
      actionCount: event.actionList.length,
    }, 'Feishu webhook received')

    const tokenMatches = (provided: unknown, expected: string) => {
      if (typeof provided !== 'string') return false
      const a = Buffer.from(provided, 'utf8')
      const b = Buffer.from(expected, 'utf8')
      return a.length === b.length && crypto.timingSafeEqual(a, b)
    }

    if (body?.type === 'url_verification' && typeof body.challenge === 'string' && body.challenge.length <= MAX_EVENT_IDENTIFIER_LENGTH) {
      if (!config.FEISHU_EVENT_VERIFICATION_TOKEN) return reply.code(503).send({ error: 'event_verification_not_configured' })
      if (!tokenMatches(body.token, config.FEISHU_EVENT_VERIFICATION_TOKEN)) {
        return reply.code(403).send({ error: 'invalid_event_token' })
      }
      return { challenge: body.challenge }
    }

    if (!config.FEISHU_EVENT_VERIFICATION_TOKEN) return reply.code(503).send({ error: 'event_verification_not_configured' })
    const eventToken = textValue(event.header.token ?? event.source.token)
    if (!tokenMatches(eventToken, config.FEISHU_EVENT_VERIFICATION_TOKEN)) {
      return reply.code(403).send({ error: 'invalid_event_token' })
    }
    if (event.eventType === 'card.action.trigger') {
      if (!pool) return cardActionResponse('error', '系统暂不可用，请稍后重试。')
      try {
        if (isProductionCloseCardAction(body)) {
          return await handleProductionCloseCardAction(pool, config, body, request.log)
        }
        return await handleAccessRequestCardAction(pool, body)
      } catch (error) {
        request.log.error({ err: error, eventId: event.eventId }, 'Feishu card action failed')
        return cardActionResponse('error', '处理失败，请稍后重试。')
      }
    }
    if (!isBitableRecordEventType(event.eventType)) return reply.code(403).send({ error: 'invalid_event_source' })
    if (event.tableId === supplierRosterTableId(config)) return { ok: true }
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    if (isPersonnelTableEvent(event, config)) {
      request.log.info({ eventId: event.eventId, tableId: event.tableId }, 'Ignoring Feishu personnel table event; local roles are source of truth')
      return { ok: true }
    }
    const actions = collectEventActions(event)
    if (actions.length > MAX_EVENT_ACTIONS) return reply.code(413).send({ error: 'too_many_event_actions' })
    if (!actions.length) {
      request.log.warn({ eventId: event.eventId, eventType: event.eventType, tableId: event.tableId, bodyKeys: body ? Object.keys(body) : [] }, 'Feishu webhook had no action_list')
    }
    if (isProductionOrderTableEvent(event, config)) {
      if (event.tableId) {
        await enqueueInboundBitableJobs({
          pool,
          config,
          log: request.log,
          event,
          jobType: 'feishu.production_order.sync',
          tableId: event.tableId,
          actions,
        })
      }
      const newQuoteTableId = config.FEISHU_NEW_QUOTE_TABLE_ID
      if (!newQuoteTableId) return { ok: true }
      const linkedActions: JsonObject[] = []
      const productionRecordIds = actions
        .map((actionValue) => textValue(actionValue.record_id ?? actionValue.recordId))
        .filter(Boolean)
      const linkedByProduction = await findLinkedNewQuoteRecordIdsBatch(pool, productionRecordIds)
      for (const actionValue of actions) {
        const productionRecordId = textValue(actionValue.record_id ?? actionValue.recordId)
        if (!productionRecordId) continue
        const linkedIds = linkedByProduction.get(productionRecordId)
        if (!linkedIds?.length) continue
        for (const recordId of linkedIds) linkedActions.push({ ...actionValue, record_id: recordId, recordId })
      }
      if (linkedActions.length) {
        await enqueueInboundBitableJobs({
          pool,
          config,
          log: request.log,
          event,
          jobType: 'feishu.new_quote.sync',
          tableId: newQuoteTableId,
          actions: linkedActions,
          actionOverride: 'changed',
        })
      }
      return { ok: true }
    }
    const jobType = resolveFeishuEventJobType(event, config)
    if (!jobType) {
      if (event.fileToken === config.FEISHU_QUOTE_BASE_TOKEN && await isRegisteredReferenceTable(pool, config, event.tableId)) {
        request.log.info({ eventId: event.eventId, tableId: event.tableId }, 'Ignoring Feishu reference table event; local records are source of truth until explicit full sync')
        return { ok: true }
      }
      request.log.info({ eventId: event.eventId, tableId: event.tableId }, 'Ignoring unrouted Feishu bitable event')
      return { ok: true }
    }
    await enqueueInboundBitableJobs({
      pool,
      config,
      log: request.log,
      event,
      jobType,
      tableId: event.tableId,
      actions,
      revision: event.revision || undefined,
    })
    return { ok: true }
  })
}
