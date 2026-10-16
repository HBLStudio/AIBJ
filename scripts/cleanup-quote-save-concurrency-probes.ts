import '../shared/load-env.js'
import { Client } from 'pg'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

const client = new Client({ connectionString: process.env.DATABASE_URL })
const marker = 'aibj-quote-save-concurrency'

try {
  await client.connect()
  const probes = await client.query<{ id: string; owner_id: string | null }>(
    "SELECT id, owner_id FROM quotes WHERE payload #>> '{fields,产品描述}' = $1",
    [marker],
  )
  const quoteIds = probes.rows.map((row) => row.id)
  const userIds = [...new Set(probes.rows.map((row) => row.owner_id).filter((id): id is string => Boolean(id)))]

  for (const quoteId of quoteIds) {
    await client.query("DELETE FROM jobs WHERE payload->>'quoteId' = $1", [quoteId])
    await client.query('DELETE FROM outbox_messages WHERE aggregate_id = $1', [quoteId])
    await client.query('DELETE FROM feishu_record_links WHERE entity_id = $1', [quoteId])
    await client.query('DELETE FROM quote_calculations WHERE quote_id = $1', [quoteId])
    await client.query('DELETE FROM quote_snapshots WHERE quote_id = $1', [quoteId])
    await client.query('DELETE FROM quote_reference_selections WHERE quote_id = $1', [quoteId])
    await client.query('DELETE FROM quotes WHERE id = $1', [quoteId])
  }
  for (const userId of userIds) {
    await client.query('DELETE FROM auth_sessions WHERE union_id = (SELECT feishu_union_id FROM users WHERE id = $1)', [userId])
    await client.query('DELETE FROM role_assignments WHERE user_id = $1', [userId])
    await client.query('DELETE FROM users WHERE id = $1', [userId])
  }
  console.info(JSON.stringify({ ok: true, removedQuotes: quoteIds.length, removedUsers: userIds.length }))
} finally {
  await client.end().catch(() => undefined)
}
