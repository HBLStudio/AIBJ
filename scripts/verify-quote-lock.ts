import '../shared/load-env.js'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

const clients = [new Client({ connectionString: process.env.DATABASE_URL }), new Client({ connectionString: process.env.DATABASE_URL })]
const quoteId = randomUUID()

try {
  await Promise.all(clients.map((client) => client.connect()))
  await clients[0].query(
    `INSERT INTO quotes (id, status, payload) VALUES ($1, 'business_confirmation', $2)`,
    [quoteId, { fields: { 产品描述: 'aibj-quote-lock-probe', 材质: 'S925', 款式: '戒指' } }],
  )

  await clients[0].query('BEGIN')
  const first = await clients[0].query<{ version: string }>('SELECT version FROM quotes WHERE id = $1 FOR UPDATE', [quoteId])
  if (Number(first.rows[0]?.version) !== 1) throw new Error('temporary quote did not start at version 1')

  await clients[1].query('BEGIN')
  const secondLock = clients[1].query<{ version: string }>('SELECT version FROM quotes WHERE id = $1 FOR UPDATE', [quoteId])
  await new Promise((resolve) => setTimeout(resolve, 20))
  await clients[0].query('UPDATE quotes SET version = version + 1 WHERE id = $1', [quoteId])
  await clients[0].query('COMMIT')

  const second = await secondLock
  if (Number(second.rows[0]?.version) !== 2) throw new Error('second transaction did not observe the committed version')
  await clients[1].query('UPDATE quotes SET version = version + 1 WHERE id = $1', [quoteId])
  await clients[1].query('COMMIT')

  const final = await clients[0].query<{ version: string }>('SELECT version FROM quotes WHERE id = $1', [quoteId])
  if (Number(final.rows[0]?.version) !== 3) throw new Error('quote version did not serialize to 3')
  console.info(JSON.stringify({ ok: true, firstVersion: Number(first.rows[0]!.version), secondObservedVersion: Number(second.rows[0]!.version), finalVersion: Number(final.rows[0]!.version) }))
} finally {
  await Promise.all(clients.map(async (client) => {
    await client.query('ROLLBACK').catch(() => undefined)
  }))
  await clients[0].query('DELETE FROM quotes WHERE id = $1', [quoteId]).catch(() => undefined)
  await Promise.all(clients.map((client) => client.end().catch(() => undefined)))
}
