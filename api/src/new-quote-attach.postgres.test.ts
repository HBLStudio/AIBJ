import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { Client, Pool } from 'pg'
import { attachNewQuoteRecordId } from './new-quote-create.js'

test('external labor attachment preserves one local identity and recovers from a real unique conflict', { skip: !process.env.TEST_DATABASE_URL }, async t => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const url = new URL(process.env.TEST_DATABASE_URL!)
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && /test/i.test(url.pathname))
  const schema = 'labor_attach_' + randomUUID().replaceAll('-', '')
  const admin = new Client({ connectionString: url.href })
  await admin.connect()
  await admin.query(`CREATE SCHEMA ${schema}`)
  t.after(async () => { await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end() })
  url.searchParams.set('options', '-c search_path=' + schema)
  const db = new Pool({ connectionString: url.href, max: 5 })
  t.after(() => db.end())
  await db.query(`CREATE TABLE production_quotes(id uuid PRIMARY KEY,source_base_token text,source_table_id text,
      feishu_record_id text,payload jsonb,sync_status text,last_sync_error text,deleted_at timestamptz,
      UNIQUE(source_base_token,source_table_id,feishu_record_id));
    CREATE TABLE labor_fee_confirmations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),production_quote_id uuid,
      payload jsonb,sync_status text,deleted_at timestamptz);
    CREATE TABLE supplier_contracts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),production_quote_id uuid,
      payload jsonb,sync_status text,deleted_at timestamptz);
    CREATE TABLE feishu_record_links(entity_type text,entity_id uuid,app_token text,table_id text,record_id text,
      last_event_at timestamptz,last_sync_error text,UNIQUE(entity_type,entity_id),UNIQUE(app_token,table_id,record_id));`)
  async function seed(recordId: string | null = null, deleted = false) {
    const id = randomUUID()
    const payload = { source: { origin: 'feishu' }, fields: { 工费: 0, 业务备注: '', 产品图: [{ file_token: 'original' }] } }
    await db.query('INSERT INTO production_quotes VALUES($1,$2,$3,$4,$5,$6,NULL,$7)',
      [id, 'base', 'table', recordId, payload, 'pending', deleted ? new Date() : null])
    for (const table of ['labor_fee_confirmations', 'supplier_contracts']) {
      await db.query(`INSERT INTO ${table}(production_quote_id,payload,sync_status) VALUES($1,$2,'pending')`, [id, payload])
    }
    return id
  }
  async function snapshot() {
    const result: Record<string, unknown> = {}
    for (const table of ['production_quotes', 'labor_fee_confirmations', 'supplier_contracts', 'feishu_record_links']) {
      result[table] = (await db.query(`SELECT to_jsonb(t) AS data FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows
    }
    return result
  }
  async function assertAttached(localId: string, recordId: string) {
    const quotes = (await db.query('SELECT * FROM production_quotes WHERE feishu_record_id=$1', [recordId])).rows
    assert.equal(quotes.length, 1)
    assert.equal(quotes[0].id, localId)
    assert.equal(quotes[0].sync_status, 'synced')
    assert.equal(quotes[0].payload.source.record_id, recordId)
    assert.deepEqual(quotes[0].payload.fields, { 工费: 0, 业务备注: '', 产品图: [{ file_token: 'original' }] })
    for (const table of ['labor_fee_confirmations', 'supplier_contracts']) {
      const linked = (await db.query(`SELECT * FROM ${table} WHERE production_quote_id=$1`, [localId])).rows
      assert.equal(linked.length, 1)
      assert.equal(linked[0].sync_status, 'synced')
      assert.equal(linked[0].deleted_at, null)
    }
    const links = (await db.query('SELECT * FROM feishu_record_links WHERE record_id=$1', [recordId])).rows
    assert.equal(links.length, 1)
    assert.equal(links[0].entity_id, localId)
  }

  await t.test('same-record concurrent retries retain a single attachment', async () => {
    const localId = await seed()
    const recordId = 'rec-' + randomUUID()
    await Promise.all(Array.from({ length: 4 }, () => attachNewQuoteRecordId(db, localId, recordId, 'base', 'table')))
    await assertAttached(localId, recordId)
  })

  await t.test('an inbound row arriving after the initial lookup causes a real unique violation and safe retry', async () => {
    const localId = await seed()
    const recordId = 'rec-' + randomUUID()
    let inboundId: string | undefined
    let uniqueViolations = 0
    const wrapped = {
      async connect() {
        const client = await db.connect()
        return {
          async query(sql: string, params?: unknown[]) {
            try {
              const result = await client.query(sql, params)
              if (sql.includes('SELECT id FROM production_quotes') && !inboundId) {
                inboundId = await seed(recordId)
              }
              return result
            } catch (error) {
              if ((error as { code?: string }).code === '23505') uniqueViolations++
              throw error
            }
          },
          release: (discard?: boolean) => client.release(discard),
        }
      },
    } as unknown as Pool
    await attachNewQuoteRecordId(wrapped, localId, recordId, 'base', 'table')
    assert.equal(uniqueViolations, 1)
    await assertAttached(localId, recordId)
    const retired = (await db.query('SELECT * FROM production_quotes WHERE id=$1', [inboundId])).rows[0]
    assert.equal(retired.feishu_record_id, null)
    assert.ok(retired.deleted_at)
  })

  for (const state of ['deleted', 'different_record']) {
    await t.test(`${state} local record refuses attachment and rolls back inbound retirement`, async () => {
      const localId = await seed(state === 'different_record' ? 'rec-' + randomUUID() : null, state === 'deleted')
      const recordId = 'rec-' + randomUUID()
      await seed(recordId)
      const before = await snapshot()
      await assert.rejects(attachNewQuoteRecordId(db, localId, recordId, 'base', 'table'), /new_quote_create_record_conflict/)
      assert.deepEqual(await snapshot(), before)
    })
  }
})
