import { enqueueJob } from './job-enqueue.js'
import { laborStatusIdempotencyKey, newQuoteUpdateIdempotencyKey, pickFeishuNewQuoteUpdateFields } from './labor-fields.js'

type QueryClient = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<{ id: string }>; rowCount?: number | null }>
}

async function insertNewQuoteOutbox(
  client: QueryClient,
  input: {
    aggregateType: string
    aggregateId: string
    payload: Record<string, unknown>
    idempotencyKey: string
  },
) {
  const inserted = await client.query(
    `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
     VALUES ('feishu.new_quote.update', $1, $2, $3, $4)
     ON CONFLICT (idempotency_key) WHERE (idempotency_key IS NOT NULL) DO NOTHING
     RETURNING id`,
    [input.aggregateType, input.aggregateId, input.payload, input.idempotencyKey],
  )
  const outboxId = inserted.rows[0]?.id ?? (await client.query(
    'SELECT id FROM outbox_messages WHERE idempotency_key = $1',
    [input.idempotencyKey],
  )).rows[0]?.id
  return outboxId ?? null
}

export async function insertNewQuoteFieldUpdate(
  client: QueryClient,
  input: {
    laborId?: string | null
    contractId?: string | null
    productionQuoteId: string
    recordId: string
    fields: Record<string, unknown>
    idempotencyKey?: string
  },
) {
  const fields = pickFeishuNewQuoteUpdateFields(input.fields)
  if (!Object.keys(fields).length || !input.recordId) return null
  const aggregateId = input.laborId || input.contractId || input.productionQuoteId
  const aggregateType = input.laborId ? 'labor_fee_confirmation' : input.contractId ? 'supplier_contract' : 'production_quote'
  const payload = {
    productionQuoteId: input.productionQuoteId,
    recordId: input.recordId,
    fields,
    ...(input.laborId ? { laborId: input.laborId } : {}),
    ...(input.contractId ? { contractId: input.contractId } : {}),
  }
  const outboxId = await insertNewQuoteOutbox(client, {
    aggregateType,
    aggregateId,
    payload,
    idempotencyKey: input.idempotencyKey ?? newQuoteUpdateIdempotencyKey(aggregateId, fields),
  })
  if (!outboxId) return null
  await enqueueJob(client, 'feishu.new_quote.update', {
    ...payload,
    outboxId,
  })
  return outboxId
}

export async function insertLaborFeishuUpdate(
  client: QueryClient,
  input: { laborId: string; productionQuoteId: string; recordId: string; fields: Record<string, unknown>; idempotencyKey?: string },
) {
  return insertNewQuoteFieldUpdate(client, input)
}

export async function insertLaborFeishuStatus(
  client: QueryClient,
  input: {
    laborId: string
    productionQuoteId: string
    recordId: string
    action: string
    fromStatus: string
    fields: Record<string, unknown>
    occurrenceId?: string
  },
) {
  if (!input.recordId) return null
  const payload = {
    productionQuoteId: input.productionQuoteId,
    recordId: input.recordId,
    fields: input.fields,
  }
  const outboxId = await insertNewQuoteOutbox(client, {
    aggregateType: 'labor_fee_confirmation',
    aggregateId: input.laborId,
    payload,
    idempotencyKey: laborStatusIdempotencyKey(input.laborId, input.action, input.fromStatus, input.occurrenceId ?? 'v1'),
  })
  if (!outboxId) return null
  await enqueueJob(client, 'feishu.new_quote.update', {
    laborId: input.laborId,
    productionQuoteId: input.productionQuoteId,
    recordId: input.recordId,
    fields: input.fields,
    outboxId,
  })
  return outboxId
}
