import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { createBitableRecord } from './feishu-base.js'
import { pushProductionOrderToFeishu, resolveProductionOrderUpdateFields } from './production-order-sync.js'
import { attachNewQuoteRecordId, createNewQuoteInFeishu } from './new-quote-create.js'

const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
type Kind = 'production' | 'labor'
type Mode = 'response_lost' | 'attach_failed' | 'concurrent' | 'normal'
function fixture(t: TestContext, kind: Kind, mode: Mode = 'normal') {
  const config = loadConfig({
    NODE_ENV: 'test', FEISHU_APP_ID: 'synthetic-external-create-tests', FEISHU_APP_SECRET: 'synthetic-only',
    FEISHU_PRODUCTION_ORDER_BASE_TOKEN: 'synthetic-production', FEISHU_PRODUCTION_ORDER_TABLE_ID: 'tblSyntheticProduction',
    FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'synthetic-labor', FEISHU_NEW_QUOTE_TABLE_ID: 'tblSyntheticLabor',
    FEISHU_QUOTE_BASE_TOKEN: 'synthetic-jewelry',
  })
  const row = {
    id: '00000000-0000-4000-8000-000000000001', quote_id: null, quote_feishu_record_id: null,
    payload: {} as Record<string, unknown>, quote_payload: {}, feishu_record_id: null as string | null,
    deleted_at: null as string | null, sync_status: 'pending', salesperson_union_id: null,
    create_method: 'quote_system', production_record_id: 'recSyntheticProduction', labor_type: '涨价工费',
    labor_status: '报价处理', contract_status: '未下发', source_base_token: 'synthetic-labor', source_table_id: 'tblSyntheticLabor',
  }
  const tokens: Array<string | null> = []
  const bodies: unknown[] = []
  const records = new Map<string, string>()
  const queries: string[] = []
  let firstAttach = true
  let gateRelease: (() => void) | undefined
  const gate = new Promise<void>((resolve) => { gateRelease = resolve })
  let onUpload: (() => void) | undefined
  let onCreate: (() => void) | undefined
  let onRead: ((ordinal: number) => void) | undefined
  let onFollowupComplete: (() => void) | undefined
  let reads = 0
  let fetches = 0
  let rejectionCode: number | undefined
  let responseRecord: unknown
  let abortTransaction = false
  const query = async (sql: string, params?: unknown[]) => {
    queries.push(sql)
    if (sql === 'ROLLBACK TO SAVEPOINT attach_new_quote') { abortTransaction = false; return { rows: [], rowCount: 1 } }
    if (abortTransaction && sql !== 'ROLLBACK') throw new Error('current transaction is aborted')
    if (sql === 'ROLLBACK') { abortTransaction = false; return { rows: [], rowCount: 1 } }
    if (sql.includes('FROM production_orders p') || sql.includes('SELECT id, feishu_record_id')
      || sql.includes('SELECT feishu_record_id FROM production_orders')) {
      onRead?.(++reads)
      return { rows: row.deleted_at && /deleted_at IS NULL/.test(sql) ? [] : [structuredClone(row)], rowCount: 1 }
    }
    if (sql.includes('SET feishu_record_id = $2')) {
      if (mode === 'attach_failed' && firstAttach) {
        firstAttach = false
        throw new Error('synthetic_attach_failed')
      }
      const normalized = row.feishu_record_id?.trim()
      const normalizedGuard = sql.includes("NULLIF(BTRIM(feishu_record_id), '') IS NULL")
      const canAttach = normalizedGuard
        ? !normalized || normalized === params?.[1]
        : row.feishu_record_id === null || row.feishu_record_id === params?.[1]
      if ((row.deleted_at && sql.includes('deleted_at IS NULL')) || !canAttach) {
        return { rows: [], rowCount: 0 }
      }
      row.feishu_record_id = params?.[1] as string
      return { rows: [{ id: row.id, feishu_record_id: row.feishu_record_id }], rowCount: 1 }
    }
    if (sql.includes('SELECT id FROM production_quotes')) return { rows: [], rowCount: 0 }
    if (sql.includes('FROM users') || sql.includes('FROM labor_save_records')) return { rows: [], rowCount: 0 }
    if (sql.includes('SELECT pq.id, l.id AS labor_id')) return { rows: [], rowCount: 0 }
    if (sql.includes('FROM labor_fee_confirmations WHERE production_quote_id')) return { rows: [], rowCount: 0 }
    if (sql.startsWith('UPDATE production_orders SET sync_status')) {
      if (row.deleted_at && sql.includes('deleted_at IS NULL')) return { rows: [], rowCount: 0 }
      if (sql.includes('BTRIM(feishu_record_id) = $2') && row.feishu_record_id?.trim() !== params?.[1]) {
        return { rows: [], rowCount: 0 }
      }
      row.sync_status = /sync_status = '([^']+)'/.exec(sql)![1]!
      return { rows: [], rowCount: 1 }
    }
    if (sql === 'COMMIT') onFollowupComplete?.()
    if (/^(BEGIN|COMMIT|SAVEPOINT|RELEASE SAVEPOINT|SELECT pg_advisory_|UPDATE |INSERT INTO feishu_record_links)/.test(sql)) return { rows: [], rowCount: 1 }
    throw new Error(`unexpected_test_sql:${sql}`)
  }
  const client = { query, release() {} }
  const pool = { query, connect: async () => client } as unknown as Pool
  t.mock.method(globalThis, 'fetch', async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    fetches++
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://open.feishu.cn')
    if (url.pathname === '/open-apis/auth/v3/tenant_access_token/internal') {
      return new Response(JSON.stringify({ tenant_access_token: 'synthetic-tenant-token', expire: 7200 }))
    }
    if (url.pathname === '/open-apis/drive/v1/medias/file-image/download') return new Response('synthetic-image')
    if (url.pathname === '/open-apis/drive/v1/medias/upload_all' && init?.method === 'POST') {
      onUpload?.()
      return new Response(JSON.stringify({ code: 0, data: { file_token: 'synthetic-upload' } }))
    }
    const base = kind === 'production' ? config.FEISHU_PRODUCTION_ORDER_BASE_TOKEN : config.FEISHU_LABOR_CONTRACT_BASE_TOKEN
    const table = kind === 'production' ? config.FEISHU_PRODUCTION_ORDER_TABLE_ID : config.FEISHU_NEW_QUOTE_TABLE_ID
    assert.equal(url.pathname, `/open-apis/bitable/v1/apps/${base}/tables/${table}/records`)
    assert.equal(init?.method, 'POST')
    assert.equal(url.searchParams.get('user_id_type'), 'union_id')
    const token = url.searchParams.get('client_token')
    tokens.push(token)
    bodies.push(JSON.parse(String(init?.body)))
    if (rejectionCode) return new Response(JSON.stringify({ code: rejectionCode, msg: 'synthetic_business_rejection' }), { status: 400 })
    const key = token ?? `no-idempotency-${tokens.length}`
    if (!records.has(key)) records.set(key, `recSynthetic${records.size + 1}`)
    onCreate?.()
    if (mode === 'concurrent') { if (tokens.length === 2) gateRelease?.(); await gate }
    if (mode === 'response_lost' && tokens.length === 1) throw new Error('synthetic_response_lost')
    return new Response(JSON.stringify({ code: 0, data: { record: responseRecord ?? { record_id: records.get(key), fields: {} } } }))
  })
  return { config, row, tokens, bodies, records, queries, pool,
    fetchCount: () => fetches,
    setRejection: (code: number) => { rejectionCode = code },
    setResponseRecord: (value: unknown) => { responseRecord = value },
    setOnUpload: (fn: () => void) => { onUpload = fn },
    setOnCreate: (fn: () => void) => { onCreate = fn },
    setOnRead: (fn: (ordinal: number) => void) => { onRead = fn },
    setOnFollowupComplete: (fn: () => void) => { onFollowupComplete = fn },
    abort: () => { abortTransaction = true },
    run: () => kind === 'production' ? pushProductionOrderToFeishu(pool, config, row.id) : createNewQuoteInFeishu(pool, config, row.id) }
}

test('inherited quote CAD is copied to the production attachment space; native CAD is reused', async t => {
  const f = fixture(t, 'production')
  const cad = [{ file_token: 'file-image', name: '原报价CAD图.png', inheritedQuoteCad: true }, { file_token: 'native-cad' }]
  f.row.payload.cadImages = cad
  f.row.payload.finalConfirmationImages = structuredClone(cad)
  let uploads = 0
  f.setOnUpload(() => { uploads += 1 })
  await f.run()
  const expected = [{ file_token: 'synthetic-upload' }, { file_token: 'native-cad' }]
  assert.deepEqual((f.bodies[0] as { fields: Record<string, unknown> }).fields.CAD图, expected)
  assert.deepEqual((f.bodies[0] as { fields: Record<string, unknown> }).fields.最终确认图片, expected)
  assert.equal(uploads, 1)
  assert.deepEqual(await resolveProductionOrderUpdateFields(f.pool, f.config, { CAD图: cad, 最终确认图片: structuredClone(cad) }), { CAD图: expected, 最终确认图片: expected })
  assert.equal(uploads, 2)
})

for (const kind of ['production', 'labor'] as const) {
  for (const mode of ['response_lost', 'attach_failed', 'concurrent'] as const) {
    test(`${kind}: ${mode} uses one UUID and creates one remote record`, async (t) => {
      const f = fixture(t, kind, mode)
      if (mode === 'concurrent') assert.equal(new Set(await Promise.all([f.run(), f.run()])).size, 1)
      else { await assert.rejects(f.run(), /synthetic_(response_lost|attach_failed)/); await f.run() }
      assert.equal(f.tokens.length, 2)
      assert.match(f.tokens[0] ?? '', uuidV4)
      assert.equal(f.tokens[1], f.tokens[0])
      assert.equal(f.records.size, 1)
      assert.equal(f.row.feishu_record_id, [...f.records.values()][0])
    })
  }
  test(`${kind}: a known external id is reused without a create request`, async (t) => {
    const f = fixture(t, kind)
    f.row.feishu_record_id = 'recAlreadySaved'
    assert.equal(await f.run(), 'recAlreadySaved')
    assert.equal(f.tokens.length, 0)
  })
  test(`${kind}: an existing padded external id is normalized and reused`, async (t) => {
    const f = fixture(t, kind)
    f.row.feishu_record_id = '  recAlreadySaved  '
    assert.equal(await f.run(), 'recAlreadySaved')
    assert.equal(f.tokens.length, 0)
  })
  for (const code of [1255006, 1254037]) {
    test(`${kind}: rejection ${code} does not rotate the token or automatically replay`, async (t) => {
      const f = fixture(t, kind)
      f.setRejection(code)
      for (let attempt = 0; attempt < 2; attempt++) {
        await assert.rejects(f.run(), /synthetic_business_rejection/)
        assert.equal(f.tokens.length, attempt + 1)
      }
      assert.match(f.tokens[0] ?? '', uuidV4)
      assert.equal(f.tokens[0], f.tokens[1])
      assert.equal(f.row.feishu_record_id, null)
      assert.equal(f.records.size, 0)
    })
  }
}

for (const record of [{}, { record_id: null }, { record_id: '' }, { record_id: '   ' }]) {
  test(`production rejects invalid creation record ${JSON.stringify(record)} before attach or synced`, async (t) => {
    const f = fixture(t, 'production')
    f.setResponseRecord(record)
    await assert.rejects(f.run(), /feishu_base_record_invalid|production_order_sync_record_id_missing/)
    assert.equal(f.row.feishu_record_id, null)
    assert.equal(f.queries.some((sql) => sql.includes('SET feishu_record_id = $2')), false)
    assert.equal(f.queries.some((sql) => sql.includes("SET sync_status = 'synced'")), false)
  })
}

test('production rejects a soft-deleted source before creating', async (t) => {
  const f = fixture(t, 'production')
  f.row.deleted_at = '2026-11-13T00:00:00Z'
  await assert.rejects(f.run(), /production_order_not_found/)
  assert.equal(f.tokens.length, 0)
})

for (const change of ['delete', 'local', 'payload', 'already_created'] as const) {
  test(`production rechecks ${change} after attachment upload`, async (t) => {
    const f = fixture(t, 'production')
    f.row.payload = { productImages: [{ file_token: 'file-image' }] }
    f.setOnUpload(() => {
      if (change === 'delete') f.row.deleted_at = '2026-11-13T00:00:00Z'
      if (change === 'local') f.row.payload.increaseSyncTarget = 'local'
      if (change === 'payload') f.row.payload.sku = 'changed-during-upload'
      if (change === 'already_created') f.row.feishu_record_id = 'recAlreadySaved'
    })
    if (change === 'already_created') assert.equal(await f.run(), 'recAlreadySaved')
    else await assert.rejects(f.run(), /production_order_not_found|local_labor_sync_forbidden|production_order_sync_changed/)
    assert.equal(f.tokens.length, 0)
  })
}

test('production does not attach a new id over a concurrent different id', async (t) => {
  const f = fixture(t, 'production')
  f.setOnCreate(() => { f.row.feishu_record_id = 'recOtherCreation' })
  await assert.rejects(f.run(), /production_order_sync_conflict/)
  assert.equal(f.row.feishu_record_id, 'recOtherCreation')
})

test('production deleted during the external request is not locally restored or attached', async (t) => {
  const f = fixture(t, 'production')
  f.setOnCreate(() => { f.row.deleted_at = '2026-11-13T00:00:00Z' })
  await assert.rejects(f.run(), /production_order_sync_conflict|production_order_not_found/)
  assert.equal(f.row.feishu_record_id, null)
  assert.ok(f.row.deleted_at)
})

test('existing price-increase production retries the followup even when the previous attempt failed', async (t) => {
  const f = fixture(t, 'production')
  f.row.feishu_record_id = 'recAlreadySaved'
  f.row.create_method = 'price_increase'
  let calls = 0
  f.pool.connect = async () => { calls++; throw new Error('synthetic_followup_failed') }
  for (let attempt = 0; attempt < 2; attempt++) await assert.rejects(f.run(), /synthetic_followup_failed/)
  assert.equal(calls, 2)
  assert.equal(f.tokens.length, 0)
})

test('price-increase creation that attached before followup failure becomes synced after successful retry', async (t) => {
  const f = fixture(t, 'production')
  f.row.create_method = 'price_increase'
  const connect = f.pool.connect.bind(f.pool)
  let failures = 2
  f.pool.connect = (async () => {
    if (failures-- > 0) throw new Error('synthetic_followup_failed')
    return connect()
  }) as Pool['connect']
  await assert.rejects(f.run(), /synthetic_followup_failed/)
  const recordId = f.row.feishu_record_id
  assert.ok(recordId)
  assert.equal(f.row.sync_status, 'failed')
  await assert.rejects(f.run(), /synthetic_followup_failed/)
  assert.equal(f.row.sync_status, 'failed')
  assert.equal(await f.run(), recordId)
  assert.equal(f.row.sync_status, 'synced')
  assert.equal(f.row.feishu_record_id, recordId)
  assert.equal(f.tokens.length, 1)
})

for (const change of ['delete', 'different_id'] as const) {
  test(`price-increase recovery refuses ${change} after followup without changing its status or id`, async (t) => {
    const f = fixture(t, 'production')
    f.row.create_method = 'price_increase'
    f.row.feishu_record_id = 'recAlreadySaved'
    f.row.sync_status = 'failed'
    f.setOnFollowupComplete(() => {
      if (change === 'delete') f.row.deleted_at = '2026-11-13T00:00:00Z'
      else f.row.feishu_record_id = 'recOtherCreation'
    })
    await assert.rejects(f.run(), /production_order_sync_conflict/)
    assert.equal(f.row.sync_status, 'failed')
    assert.equal(f.row.feishu_record_id, change === 'delete' ? 'recAlreadySaved' : 'recOtherCreation')
    assert.equal(f.tokens.length, 0)
  })
}

test('labor does not reuse the stale initial row when deleted before its final read', async (t) => {
  const f = fixture(t, 'labor')
  f.setOnRead((ordinal) => { if (ordinal === 2) f.row.deleted_at = '2026-11-13T00:00:00Z' })
  await assert.rejects(f.run(), /production_quote_not_found/)
  assert.equal(f.tokens.length, 0)
})

for (const change of ['delete', 'different_id'] as const) {
  test(`labor refuses ${change} during external creation without overwriting the local id`, async (t) => {
    const f = fixture(t, 'labor')
    f.setOnCreate(() => {
      if (change === 'delete') f.row.deleted_at = '2026-11-13T00:00:00Z'
      else f.row.feishu_record_id = 'recOtherCreation'
    })
    await assert.rejects(f.run(), /new_quote_create_record_conflict/)
    assert.equal(f.row.feishu_record_id, change === 'delete' ? null : 'recOtherCreation')
  })
}

test('attachNewQuoteRecordId rolls back to a savepoint before retrying a unique violation', async () => {
  let aborted = false
  let attempts = 0
  const queries: string[] = []
  const client = {
    async query(sql: string) {
      queries.push(sql)
      if (sql === 'ROLLBACK TO SAVEPOINT attach_new_quote') aborted = false
      if (aborted && sql !== 'ROLLBACK') throw new Error('current transaction is aborted')
      if (sql.includes('SET feishu_record_id = $2') && ++attempts === 1) {
        aborted = true
        throw Object.assign(new Error('synthetic unique violation'), { code: '23505' })
      }
      return { rows: [], rowCount: 1 }
    },
    release() {},
  }
  await attachNewQuoteRecordId({ connect: async () => client } as unknown as Pool, 'local-id', 'recSame', 'base', 'table')
  assert.equal(attempts, 2)
  assert.ok(queries.includes('ROLLBACK TO SAVEPOINT attach_new_quote'))
})

test('explicit create token is a query parameter, leaves fields intact, and preserves the no-token call', async (t) => {
  const f = fixture(t, 'labor')
  const token = '01234567-89ab-4cde-8fab-0123456789ab'
  await createBitableRecord(f.config, 'synthetic-labor', 'tblSyntheticLabor', { 工费: 0 }, token)
  await createBitableRecord(f.config, 'synthetic-labor', 'tblSyntheticLabor', { 工费: 0 })
  assert.deepEqual(f.tokens, [token, null])
  assert.deepEqual(f.bodies, [{ fields: { 工费: 0 } }, { fields: { 工费: 0 } }])
})

test('invalid explicit creation UUID is rejected before any fetch', async (t) => {
  const f = fixture(t, 'labor')
  for (const token of ['', 'not-uuid', '01234567-89ab-1cde-8fab-0123456789ab', '01234567-89ab-4cde-7fab-0123456789ab']) {
    await assert.rejects(createBitableRecord(f.config, 'synthetic-labor', 'tblSyntheticLabor', {}, token), /feishu_create_client_token_invalid/)
  }
  assert.equal(f.tokens.length, 0)
  assert.equal(f.fetchCount(), 0)
})
