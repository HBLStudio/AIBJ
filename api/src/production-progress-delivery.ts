import { createHash } from 'node:crypto'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { loadProgressRows, type ProgressRow } from './production-progress-query.js'
import { buildProgressWorkbook } from './production-progress-workbook.js'
import { progressConfigured } from './production-progress-schedule.js'
import { progressDate } from './production-progress-rules.js'
import { sendProgressFile, uploadProgressFile } from './feishu-progress-file.js'
import { queueProgressTarget } from './production-progress-targets.js'

type Delivery = { id: string; date: string; recipient_type: 'union_id' | 'chat_id'; recipient_id: string; status: string; first_send_attempt_at: Date | null }
export type ProgressTransport = {
  upload: typeof uploadProgressFile
  send: typeof sendProgressFile
}
const transport: ProgressTransport = { upload: uploadProgressFile, send: sendProgressFile }
const fingerprint = (rows: ProgressRow[]) => createHash('sha256').update(JSON.stringify(rows)).digest('hex')

/** A single persisted delivery is serialized without adding a database pool. */
export async function deliverProductionProgress(pool: Pool, config: AppConfig, deliveryId: string,
  options: { now?: Date; transport?: ProgressTransport } = {}) {
  if (!progressConfigured(config)) return
  const now = options.now ?? new Date()
  const io = options.transport ?? transport
  const client = await pool.connect()
  const lock = `production-progress-delivery:${deliveryId}`
  let locked = false
  let discard = false
  const onError = () => { discard = true }
  client.on?.('error', onError)
  try {
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [lock])
    locked = true
    const result = await client.query<Delivery>(`SELECT id, summary_date::text AS date, recipient_type, recipient_id, status, first_send_attempt_at
      FROM production_progress_deliveries WHERE id = $1`, [deliveryId])
    const delivery = result.rows[0]
    if (delivery?.status === 'uncertain') throw new Error('progress_delivery_receipt_uncertain')
    if (!delivery || delivery.status !== 'pending') return
    if (delivery.first_send_attempt_at && now.getTime() - delivery.first_send_attempt_at.getTime() > 50 * 60000) {
      await client.query("UPDATE production_progress_deliveries SET status='uncertain' WHERE id=$1", [deliveryId])
      throw new Error('progress_delivery_receipt_uncertain')
    }
    if (delivery.date !== progressDate(now)) {
      await client.query("UPDATE production_progress_deliveries SET status = 'expired' WHERE id = $1", [deliveryId])
      return
    }
    if (now < new Date(`${delivery.date}T10:00:00+08:00`)) throw new Error('progress_delivery_before_schedule')
    if (delivery.recipient_type === 'chat_id' && delivery.recipient_id !== config.FEISHU_PRODUCTION_PROGRESS_CHAT_ID) throw new Error('progress_delivery_chat_changed')
    const load = async () => {
      const items = await client.query<{ id: string }>('SELECT production_order_id AS id FROM production_progress_delivery_items WHERE delivery_id = $1 ORDER BY production_order_id', [deliveryId])
      const orderIds = items.rows.map(row => row.id)
      const current = await loadProgressRows(client, delivery.date, config.PRODUCTION_PROGRESS_REQUIREMENTS_SOURCE!, { orderIds })
      if (delivery.recipient_type === 'chat_id') return current
      const moved = new Map<string, string[]>()
      for (const row of current) if (row.handler !== delivery.recipient_id) moved.set(row.handler, [...(moved.get(row.handler) ?? []), row.id])
      for (const [recipient, ids] of moved) await queueProgressTarget(client, delivery.date, 'union_id', recipient, ids)
      return current.filter(row => row.handler === delivery.recipient_id)
    }
    let rows = await load()
    // Upload can take time. Recheck current ownership, terminal state and private-test marks after it.
    // Retry only a bounded number of local snapshots; never hold business row locks over a network call.
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!rows.length) {
        await client.query("UPDATE production_progress_deliveries SET status = 'empty' WHERE id = $1", [deliveryId])
        return
      }
      const who = delivery.recipient_type === 'chat_id' ? '全部跟单汇总' : rows[0]!.follower
      const filename = `生产进度提醒_${delivery.date}_${who.replace(/[\\/:*?"<>|]/g, '')}_${rows.length}条.xlsx`
      const before = fingerprint(rows)
      const key = await io.upload(config, filename, await buildProgressWorkbook(delivery.date, rows))
      rows = await load()
      if (fingerprint(rows) !== before) continue
      // Feishu UUID only deduplicates for an hour. Persist the first attempt, and
      // refuse a blind retry outside a conservative window when the receipt is unknown.
      await client.query(`UPDATE production_progress_deliveries SET first_send_attempt_at=COALESCE(first_send_attempt_at, $2) WHERE id=$1`, [deliveryId, now])
      const messageId = await io.send(config, delivery.recipient_type, delivery.recipient_id, key, `aibj-ppr-${delivery.id}`)
      await client.query(`UPDATE production_progress_deliveries SET status = 'sent', message_id = $2, sent_at = clock_timestamp() WHERE id = $1`, [deliveryId, messageId])
      return
    }
    throw new Error('progress_delivery_data_changed')
  } finally {
    if (locked && !discard) {
      await client.query('SELECT pg_advisory_unlock(hashtext($1))', [lock]).catch(() => { discard = true })
    }
    client.removeListener?.('error', onError)
    client.release(discard)
  }
}
