import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { increaseLaborFee } from '../../api/src/labor-increase.js'
import { insertNewQuoteFieldUpdate } from '../../api/src/labor-outbox.js'
import type { LaborQueryRow } from '../../api/src/labor-workspace-access.js'
import { attachNewQuoteRecordId } from '../../api/src/new-quote-create.js'
import { syncNewQuoteFromFeishu } from '../../api/src/new-quote-sync.js'
import { handleNewQuoteUpdate } from './new-quote-update.js'

// Opt in with explicit test configuration; never load .env or fall back to DATABASE_URL.
const connectionString = process.env.TEST_DATABASE_URL
test('attached new quote delivery validates the persisted destination in PostgreSQL', {
  skip: !connectionString,
}, async (t) => {
  assert.equal(process.env.NODE_ENV, 'test')
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const target = new URL(connectionString!)
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname))
  assert.match(target.pathname, /test/i)
  const tag = `attachment-test-${randomUUID()}`
  const database = new Pool({
    connectionString, max: 1, application_name: tag,
    connectionTimeoutMillis: 3_000, statement_timeout: 5_000,
  })
  const client = await database.connect()
  // Keep real SQL and constraints, but nest function transactions inside a rollback-only fixture.
  const query = (sql: string, params?: unknown[]) => {
    if (sql === 'BEGIN') return client.query('SAVEPOINT attachment_operation')
    if (sql === 'COMMIT') return client.query('RELEASE SAVEPOINT attachment_operation')
    if (sql === 'ROLLBACK') return client.query('ROLLBACK TO SAVEPOINT attachment_operation')
    return client.query(sql, params)
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
  const config = loadConfig({
    NODE_ENV: 'test', FEISHU_APP_ID: tag, FEISHU_APP_SECRET: 'synthetic-test-secret',
    FEISHU_LABOR_CONTRACT_BASE_TOKEN: tag, FEISHU_NEW_QUOTE_TABLE_ID: 'attachment-table',
  })
  const recordId = `recAttached${randomUUID().replaceAll('-', '')}`
  const sourceQuoteId = randomUUID()
  const sourceLaborId = randomUUID()
  const sourceOrderId = randomUUID()
  const productionRecordId = `recProduction${randomUUID().replaceAll('-', '')}`
  const sent: Array<Record<string, unknown>> = []
  let beforePut: (() => Promise<void>) | undefined
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    assert.equal(url.hostname, 'open.feishu.cn')
    if (url.pathname === '/open-apis/auth/v3/tenant_access_token/internal') {
      return new Response(JSON.stringify({ tenant_access_token: 'synthetic-attachment-token' }))
    }
    assert.equal(url.searchParams.get('user_id_type'), 'union_id')
    if (url.pathname.endsWith('/records/batch_get')) {
      assert.equal(url.pathname, `/open-apis/bitable/v1/apps/${tag}/tables/attachment-table/records/batch_get`)
      assert.equal(init?.method, 'POST')
      assert.deepEqual(JSON.parse(String(init.body)), { record_ids: [recordId], user_id_type: 'union_id', automatic_fields: true })
      return new Response(JSON.stringify({
        code: 0, data: { records: [{ record_id: recordId, fields: {
          工费: 20, 工费类型: '涨价工费', 确认工费状态: '报价处理', 合同状态: '未下发',
        } }] },
      }))
    }
    assert.equal(url.pathname, `/open-apis/bitable/v1/apps/${tag}/tables/attachment-table/records/${recordId}`)
    assert.equal(init?.method, 'PUT')
    const fields = JSON.parse(String(init.body)).fields as Record<string, unknown>
    sent.push(fields)
    await beforePut?.()
    return new Response(JSON.stringify({ code: 0, data: { record: { record_id: recordId, fields } } }))
  })

  try {
    await client.query('BEGIN')
    await client.query(
      `INSERT INTO production_orders (id, feishu_record_id, create_method, payload)
       VALUES ($1, $2, 'manual', '{"supplier":"test supplier"}')`,
      [sourceOrderId, productionRecordId],
    )
    await client.query(
      `INSERT INTO production_quotes
        (id, source_base_token, source_table_id, production_order_id, production_record_id,
         labor_status, labor_type, contract_status, payload)
       VALUES ($1, 'local', 'production_orders', $2, $3, '审核通过', '原始工费', '已下发', $4)`,
      [sourceQuoteId, sourceOrderId, productionRecordId, {
        source: { origin: 'local_production_order', production_order_id: sourceOrderId },
        fields: { 工费: 10, 给供应商的版费: 2 },
      }],
    )
    await client.query(
      `INSERT INTO labor_fee_confirmations (id, production_quote_id, final_amount, final_price, final_plate_fee)
       VALUES ($1, $2, 10, 10, 2)`, [sourceLaborId, sourceQuoteId],
    )
    await client.query(
      "INSERT INTO supplier_contracts (production_quote_id, supplier_name) VALUES ($1, 'test supplier')",
      [sourceQuoteId],
    )
    const derived = await increaseLaborFee(pool, {
      id: sourceLaborId, production_quote_id: sourceQuoteId,
    } as LaborQueryRow, { userId: null })
    await attachNewQuoteRecordId(pool, derived.productionQuoteId, recordId, tag, 'attachment-table')
    await client.query(
      `UPDATE production_quotes SET payload = jsonb_set(payload, '{fields,工费}', '20'),
       sync_status = 'pending' WHERE id = $1`, [derived.productionQuoteId],
    )
    await client.query("UPDATE labor_fee_confirmations SET sync_status = 'pending' WHERE id = $1", [derived.laborId])
    await client.query(
      "UPDATE supplier_contracts SET sync_status = 'pending' WHERE production_quote_id = $1",
      [derived.productionQuoteId],
    )
    const outboxId = await insertNewQuoteFieldUpdate(client, {
      productionQuoteId: derived.productionQuoteId, laborId: derived.laborId,
      recordId, fields: { 工费: 10 }, idempotencyKey: tag,
    })
    const job = (await client.query<{ id: string; payload: Record<string, unknown> }>(
      "SELECT id, payload FROM jobs WHERE payload->>'outboxId' = $1", [outboxId],
    )).rows[0]
    const deliver = (payload = job.payload) => handleNewQuoteUpdate(pool, config, job.id, payload)
    const status = async () => (await client.query(
      `SELECT pq.source_base_token, pq.source_table_id, pq.sync_status AS parent,
              l.sync_status AS labor, c.sync_status AS contract, o.status AS outbox
         FROM production_quotes pq
         JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id
         JOIN supplier_contracts c ON c.production_quote_id = pq.id
         JOIN outbox_messages o ON o.id = $2
        WHERE pq.id = $1`, [derived.productionQuoteId, outboxId],
    )).rows[0]
    const rejectDelivery = async (payload = job.payload) => {
      await assert.rejects(deliver(payload), /new_quote_update_record_not_found/)
      assert.deepEqual(sent, [])
      const state = await status()
      assert.deepEqual([state.parent, state.labor, state.contract, state.outbox], ['pending', 'pending', 'pending', 'pending'])
    }
    const scenario = async (name: string, run: () => Promise<void>) => {
      await t.test(name, async () => {
        await client.query('SAVEPOINT attachment_case')
        sent.length = 0
        beforePut = undefined
        try { await run() }
        finally {
          await client.query('ROLLBACK TO SAVEPOINT attachment_case')
          await client.query('RELEASE SAVEPOINT attachment_case')
        }
      })
    }

    await scenario('an inbound echo preserves the local attached identity and later delivery', async () => {
      const syncedId = await syncNewQuoteFromFeishu(pool, config, recordId)
      assert.equal(syncedId, derived.productionQuoteId)
      const matches = await client.query('SELECT id, payload FROM production_quotes WHERE feishu_record_id = $1', [recordId])
      assert.equal(matches.rowCount, 1, 'An echo must not create an imported shadow record')
      assert.equal(matches.rows[0].payload.source.origin, 'local_production_order')
      const link = await client.query('SELECT entity_id FROM feishu_record_links WHERE app_token = $1 AND table_id = $2 AND record_id = $3', [tag, 'attachment-table', recordId])
      assert.equal(link.rows[0].entity_id, derived.productionQuoteId)
      await deliver()
      assert.deepEqual(sent, [{ 工费: 20 }])
    })
    await scenario('local increase, attachment, and update send the latest value without changing provenance', async () => {
      await deliver()
      assert.deepEqual(sent, [{ 工费: 20 }])
      assert.deepEqual(await status(), {
        source_base_token: 'local', source_table_id: 'production_orders',
        parent: 'synced', labor: 'synced', contract: 'synced', outbox: 'completed',
      })
    })
    await scenario('a legacy job without productionQuoteId resolves the mapped local quote, not a same-record import', async () => {
      await client.query(
        `INSERT INTO production_quotes (source_base_token, source_table_id, feishu_record_id, payload)
         VALUES ($1, 'attachment-table', $2, '{"fields":{"工费":999}}')`, [tag, recordId],
      )
      const payload = { ...job.payload }
      delete payload.productionQuoteId
      await deliver(payload)
      assert.deepEqual(sent, [{ 工费: 20 }])
    })
    await scenario('an explicit productionQuoteId cannot redirect a mapped record to a same-record import', async () => {
      const otherId = randomUUID()
      await client.query(
        `INSERT INTO production_quotes (id, source_base_token, source_table_id, feishu_record_id, payload)
         VALUES ($1, $2, 'attachment-table', $3, '{"fields":{"工费":999}}')`, [otherId, tag, recordId],
      )
      await rejectDelivery({ ...job.payload, productionQuoteId: otherId })
    })
    await scenario('a different productionQuoteId is rejected before sending', async () => {
      await rejectDelivery({ ...job.payload, productionQuoteId: sourceQuoteId })
    })
    await scenario('a different recordId is rejected before sending', async () => {
      await rejectDelivery({ ...job.payload, recordId: 'recUnrelated' })
    })
    for (const [name, sql, params] of [
      ['missing destination mapping', 'DELETE FROM feishu_record_links WHERE entity_id = $1', [derived.productionQuoteId]],
      ['wrong destination base', "UPDATE feishu_record_links SET app_token = 'another-base' WHERE entity_id = $1", [derived.productionQuoteId]],
      ['wrong destination table', "UPDATE feishu_record_links SET table_id = 'another-table' WHERE entity_id = $1", [derived.productionQuoteId]],
      ['wrong destination record', "UPDATE feishu_record_links SET record_id = 'recUnrelated' WHERE entity_id = $1", [derived.productionQuoteId]],
      ['wrong mapped entity type', "UPDATE feishu_record_links SET entity_type = 'quote' WHERE entity_id = $1", [derived.productionQuoteId]],
      ['wrong mapped quote', 'UPDATE feishu_record_links SET entity_id = $2 WHERE entity_id = $1', [derived.productionQuoteId, sourceQuoteId]],
      ['stale local attachment', "UPDATE production_quotes SET feishu_record_id = 'recUnrelated' WHERE id = $1", [derived.productionQuoteId]],
      ['deleted local quote', 'UPDATE production_quotes SET deleted_at = now() WHERE id = $1', [derived.productionQuoteId]],
    ] as const) {
      await scenario(`${name} rejects a local-source update`, async () => {
        await client.query(sql, [...params])
        await rejectDelivery()
      })
    }
    await scenario('legacy imported quotes without a mapping still require the configured source destination', async () => {
      await client.query('DELETE FROM feishu_record_links WHERE entity_id = $1', [derived.productionQuoteId])
      await client.query(
        "UPDATE production_quotes SET source_base_token = $2, source_table_id = 'attachment-table' WHERE id = $1",
        [derived.productionQuoteId, tag],
      )
      await deliver()
      assert.deepEqual(sent, [{ 工费: 20 }])
      assert.equal((await status()).outbox, 'completed')
    })
    for (const [base, table] of [[tag, 'other-table'], ['other-base', 'attachment-table']]) {
      await scenario(`unmapped imports from ${base === tag ? 'another table' : 'another base'} are rejected`, async () => {
        await client.query('DELETE FROM feishu_record_links WHERE entity_id = $1', [derived.productionQuoteId])
        await client.query(
          'UPDATE production_quotes SET source_base_token = $2, source_table_id = $3 WHERE id = $1',
          [derived.productionQuoteId, base, table],
        )
        await rejectDelivery()
      })
    }
    await scenario('the locked completion check also requires the destination mapping', async () => {
      beforePut = async () => {
        await client.query('DELETE FROM feishu_record_links WHERE entity_id = $1', [derived.productionQuoteId])
      }
      await assert.rejects(deliver(), /new_quote_update_record_not_found/)
      assert.deepEqual(sent, [{ 工费: 20 }])
      const state = await status()
      assert.deepEqual([state.parent, state.labor, state.contract, state.outbox], ['pending', 'pending', 'pending', 'pending'])
    })
  } finally {
    await client.query('ROLLBACK')
    client.release()
    await database.end()
  }
})
