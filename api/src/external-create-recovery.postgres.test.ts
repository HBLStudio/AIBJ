import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { randomUUID } from 'node:crypto'
import { Client, Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { pushProductionOrderToFeishu } from './production-order-sync.js'
import { createNewQuoteInFeishu } from './new-quote-create.js'

async function fixture(t: TestContext) {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const url = new URL(process.env.TEST_DATABASE_URL!)
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && /test/i.test(url.pathname))
  const schema = 'external_create_' + randomUUID().replaceAll('-', '')
  const admin = new Client({ connectionString: url.href })
  await admin.connect()
  await admin.query(`CREATE SCHEMA ${schema}`)
  t.after(async () => { await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end() })
  url.searchParams.set('options', '-c search_path=' + schema + ',pg_catalog')
  const db = new Pool({ connectionString: url.href, max: 4 })
  t.after(() => db.end())
  await db.query(`CREATE TABLE production_orders(id uuid PRIMARY KEY,quote_id uuid,payload jsonb,
      feishu_record_id text,sync_status text,salesperson_union_id text,create_method text,deleted_at timestamptz);
    CREATE TABLE quotes(id uuid,owner_id uuid,feishu_record_id text,payload jsonb);
    CREATE TABLE users(id uuid,feishu_union_id text,name text,is_active boolean);
    CREATE TABLE roles(id uuid,code text);
    CREATE TABLE role_assignments(user_id uuid,role_id uuid,is_active boolean);
    CREATE TABLE production_quotes(id uuid PRIMARY KEY,feishu_record_id text,production_record_id text,
      labor_type text,labor_status text,contract_status text,payload jsonb,source_base_token text,source_table_id text,
      sync_status text,deleted_at timestamptz,last_sync_error text);
    CREATE UNIQUE INDEX quote_record ON production_quotes(source_base_token,source_table_id,feishu_record_id);
    CREATE TABLE labor_fee_confirmations(production_quote_id uuid,deleted_at timestamptz,sync_status text);
    CREATE TABLE supplier_contracts(production_quote_id uuid,deleted_at timestamptz,sync_status text);
    CREATE TABLE feishu_record_links(entity_type text,entity_id uuid,app_token text,table_id text,record_id text,
      last_event_at timestamptz,last_sync_error text,UNIQUE(app_token,table_id,record_id));`)
  const config = loadConfig({ NODE_ENV: 'test', FEISHU_APP_ID: 'synthetic-blank-id-test',
    FEISHU_APP_SECRET: 'synthetic-only', FEISHU_PRODUCTION_ORDER_BASE_TOKEN: 'synthetic-production',
    FEISHU_PRODUCTION_ORDER_TABLE_ID: 'tblSyntheticProduction', FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'synthetic-labor',
    FEISHU_NEW_QUOTE_TABLE_ID: 'tblSyntheticLabor' })
  const tokens: string[] = []
  const records = new Map<string, string>()
  let reject = false
  t.mock.method(globalThis, 'fetch', async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://open.feishu.cn')
    if (url.pathname === '/open-apis/auth/v3/tenant_access_token/internal') {
      return new Response(JSON.stringify({ tenant_access_token: 'synthetic-only', expire: 7200 }))
    }
    assert.ok(['/open-apis/bitable/v1/apps/synthetic-production/tables/tblSyntheticProduction/records',
      '/open-apis/bitable/v1/apps/synthetic-labor/tables/tblSyntheticLabor/records'].includes(url.pathname))
    assert.equal(init?.method, 'POST')
    assert.equal(url.searchParams.get('user_id_type'), 'union_id')
    const token = url.searchParams.get('client_token')!
    assert.match(token, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    tokens.push(token)
    if (reject) return new Response(JSON.stringify({ code: 1255006, msg: 'synthetic_rejection' }), { status: 400 })
    if (!records.has(token)) records.set(token, 'recSynthetic' + records.size)
    return new Response(JSON.stringify({ code: 0, data: { record: { record_id: records.get(token), fields: {} } } }))
  })
  return { db, config, tokens, records, setRejected: (value: boolean) => { reject = value } }
}

for (const kind of ['production', 'labor'] as const) {
  for (const blank of ['', '   ']) {
    test(`${kind}: real SQL retries and attaches an originally ${JSON.stringify(blank)} record id`, {
      skip: !process.env.TEST_DATABASE_URL,
    }, async (t) => {
      const f = await fixture(t)
      const id = randomUUID()
      const table = kind === 'production' ? 'production_orders' : 'production_quotes'
      if (kind === 'production') {
        await f.db.query(`INSERT INTO production_orders(id,payload,feishu_record_id,sync_status,create_method)
          VALUES($1,'{}',$2,'pending','quote_system')`, [id, blank])
      } else {
        await f.db.query(`INSERT INTO production_quotes(id,payload,feishu_record_id,sync_status,source_base_token,source_table_id)
          VALUES($1,'{"source":{}}',$2,'pending','synthetic-labor','tblSyntheticLabor')`, [id, blank])
      }
      const run = () => kind === 'production' ? pushProductionOrderToFeishu(f.db, f.config, id) : createNewQuoteInFeishu(f.db, f.config, id)
      f.setRejected(true)
      await assert.rejects(run(), /synthetic_rejection/)
      const failed = (await f.db.query(`SELECT feishu_record_id,sync_status FROM ${table} WHERE id=$1`, [id])).rows[0]
      assert.equal(failed.feishu_record_id, blank)
      assert.equal(failed.sync_status, 'failed')
      f.setRejected(false)
      const results = await Promise.all([run(), run()])
      assert.equal(new Set(results).size, 1)
      assert.match(results[0], /^recSynthetic/)
      const saved = (await f.db.query(`SELECT feishu_record_id,sync_status FROM ${table} WHERE id=$1`, [id])).rows[0]
      assert.equal(saved.feishu_record_id, results[0])
      assert.equal(saved.sync_status, 'synced')
      assert.equal(new Set(f.tokens).size, 1)
      assert.equal(f.records.size, 1)
      assert.equal(await run(), results[0])
    })
  }
}
