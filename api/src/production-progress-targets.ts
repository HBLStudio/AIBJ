import { createHash } from 'node:crypto'
import type { Pool } from 'pg'
import { enqueueJob } from './job-enqueue.js'

export const PROGRESS_DELIVERY_JOB = 'production.progress.deliver'
export async function queueProgressTarget(db: Pick<Pool, 'query'>, date: string, type: 'union_id' | 'chat_id', recipient: string, ids: string[]) {
  if (!ids.length) return false
  const inserted = await db.query<{ id: string; generation: number }>(`INSERT INTO production_progress_deliveries
    (summary_date, recipient_type, recipient_id) VALUES ($1, $2, $3)
    ON CONFLICT (summary_date, recipient_type, recipient_id) DO UPDATE SET status='pending',
      generation=production_progress_deliveries.generation + CASE WHEN production_progress_deliveries.status='empty' THEN 1 ELSE 0 END
      WHERE production_progress_deliveries.status IN ('pending', 'empty') RETURNING id, generation`, [date, type, recipient])
  const id = inserted.rows[0]?.id
  if (!id) return false // A recipient who already received today's summary gets the next update tomorrow.
  const added = await db.query(`INSERT INTO production_progress_delivery_items (delivery_id, production_order_id)
    SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING RETURNING production_order_id`, [id, ids])
  const digest = createHash('sha256').update([...ids].sort().join(',')).digest('hex').slice(0, 16)
  await enqueueJob(db, PROGRESS_DELIVERY_JOB, { deliveryId: id }, { idempotencyKey: `${PROGRESS_DELIVERY_JOB}:${id}:${inserted.rows[0]!.generation}:${digest}` })
  return !!added.rowCount
}
