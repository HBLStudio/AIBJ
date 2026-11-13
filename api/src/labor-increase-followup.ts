import type { Pool } from 'pg'
import { enqueueJob, jobIdempotencyKey } from './job-enqueue.js'

export async function enqueueIncreaseLaborNewQuoteAfterProductionSync(pool: Pool, orderId: string, productionRecordId: string) {
  const recordId = productionRecordId.trim()
  if (!recordId) throw new Error('production_order_sync_record_id_missing')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [orderId])
    const production = await client.query<{ feishu_record_id: string | null }>(
      `SELECT feishu_record_id FROM production_orders
        WHERE id = $1 AND deleted_at IS NULL AND create_method = 'price_increase'
          AND COALESCE(payload->>'increaseSyncTarget', 'feishu') = 'feishu'
        FOR UPDATE`,
      [orderId],
    )
    const order = production.rows[0]
    if (order) {
      if (order.feishu_record_id?.trim() && order.feishu_record_id.trim() !== recordId) {
        throw new Error('production_order_sync_record_mismatch')
      }
      const pending = await client.query<{ id: string; labor_id: string }>(
        `SELECT pq.id, l.id AS labor_id
           FROM production_quotes pq
           JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id AND l.deleted_at IS NULL
          WHERE pq.production_order_id = $1 AND pq.deleted_at IS NULL
            AND NULLIF(BTRIM(pq.feishu_record_id), '') IS NULL
            AND pq.source_production_quote_id IS NOT NULL
            AND COALESCE(pq.payload #>> '{source,increase_sync_target}', 'feishu') = 'feishu'
          ORDER BY pq.id, l.id
          FOR UPDATE OF pq, l`,
        [orderId],
      )
      for (const row of pending.rows) {
        await client.query('UPDATE production_quotes SET production_record_id = $2 WHERE id = $1', [row.id, recordId])
        const key = `feishu.new_quote.create:${row.labor_id}`
        const inserted = await client.query<{ id: string; status: string }>(
          `INSERT INTO outbox_messages (topic, aggregate_type, aggregate_id, payload, idempotency_key)
           VALUES ('feishu.new_quote.create', 'labor_fee_confirmation', $1, $2, $3)
           ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
           RETURNING id, status`,
          [row.labor_id, { laborId: row.labor_id, productionQuoteId: row.id }, key],
        )
        let outbox = inserted.rows[0]
        if (!outbox) {
          const existing = (await client.query<{ id: string }>(
            'SELECT id FROM outbox_messages WHERE idempotency_key = $1', [key],
          )).rows[0]
          if (!existing) throw new Error('labor_increase_followup_outbox_missing')
          // The worker records a failure by locking the job before its message.
          // Follow that same order, then recheck the message's latest lifecycle state.
          await client.query('SELECT idempotency_key FROM jobs WHERE idempotency_key = $1 FOR UPDATE', [
            jobIdempotencyKey('feishu.new_quote.create', { outboxId: existing.id }),
          ])
          outbox = (await client.query<{ id: string; status: string }>(
            'SELECT id, status FROM outbox_messages WHERE id = $1 FOR UPDATE', [existing.id],
          )).rows[0]
        }
        if (!outbox) throw new Error('labor_increase_followup_outbox_missing')
        if (outbox.status === 'pending' || outbox.status === 'retrying') {
          await enqueueJob(client, 'feishu.new_quote.create', {
            laborId: row.labor_id,
            productionQuoteId: row.id,
            outboxId: outbox.id,
          })
        }
      }
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}
