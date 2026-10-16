import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { applyPearlSourceUnitPrice, pearlUnitPriceChanged } from '../../shared/pearl-price-source.js'
import { overlayPearlUnitPricesFromSourceRows, pickPearlPriceSourceRow, syncPearlPriceFromFeishu } from './pearl-price-sync.js'

function config() {
  return loadConfig({
    NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791',
    FEISHU_APP_ID: 'app-id', FEISHU_APP_SECRET: 'app-secret',
    FEISHU_PEARL_PRICE_BASE_TOKEN: 'pearl-base',
    FEISHU_PEARL_PRICE_TABLE_ID: 'pearl-table',
  })
}

test('applies source unit price and recomputes derived pearl rates', () => {
  const next = applyPearlSourceUnitPrice({ 整条单价: 30, 整条粒数: 10, '整条长度/CM': 20, 商品名: '淡水珠' }, 46.8)
  assert.equal(next.单价, 46.8)
  assert.equal(next.每颗单价, 5.38)
  assert.equal(next.每厘米单价, 2.69)
  assert.equal(Object.prototype.hasOwnProperty.call(next, '整条单价'), false)
  assert.equal(pearlUnitPriceChanged({ 单价: 46.8 }, 46.8), false)
  assert.equal(pearlUnitPriceChanged({ 单价: 38 }, 46.8), true)
})

test('picks a source price row only when a match key and price exist', () => {
  assert.deepEqual(pickPearlPriceSourceRow({ SourceID: 'src-1', 新库存SKU: 'PP1', 单价: 30 }), {
    sourceId: 'src-1', sku: 'PP1', price: 30,
  })
  assert.equal(pickPearlPriceSourceRow({ 新库存SKU: 'PP1' }), null)
  assert.equal(pickPearlPriceSourceRow({ 单价: 30 }), null)
})

test('overlays matching local pearl rows by SourceID then SKU', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params })
      if (sql.includes('SELECT id, payload')) {
        return {
          rows: [
            { id: 'uuid-1', payload: { source: {}, fields: { SourceID: 'src-1', 新库存SKU: 'PP1', 单价: 38, 整条粒数: 10, '整条长度/CM': 20 } } },
            { id: 'uuid-2', payload: { source: {}, fields: { SourceID: 'other', 新库存SKU: 'PP2', 单价: 8 } } },
          ],
        }
      }
      return { rowCount: 1 }
    },
  }
  const result = await overlayPearlUnitPricesFromSourceRows(client, [
    { sourceId: 'src-1', sku: 'PP1', price: 46.8 },
    { sourceId: 'missing', sku: 'NOPE', price: 1 },
  ])
  assert.equal(result.updated, 1)
  assert.equal(result.unmatched, 1)
  const update = queries.find((query) => query.sql.includes('UPDATE reference_records'))
  const payload = JSON.parse(String(update?.params?.[1]))
  assert.equal(payload.fields.单价, 46.8)
  assert.equal(payload.fields.每颗单价, 5.38)
  assert.equal(queries.some((query) => query.sql.includes('INSERT INTO audit_logs')), true)
})

test('loads only the changed pearl purchase record and overlays by SourceID', async () => {
  const originalFetch = globalThis.fetch
  const requests: string[] = []
  globalThis.fetch = (async (input) => {
    const url = String(input)
    requests.push(url)
    if (url.includes('/auth/v3/tenant_access_token/')) return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    return new Response(JSON.stringify({
      code: 0,
      data: { record: { record_id: 'rec-source', fields: { SourceID: 'src-1', 新库存SKU: 'PP16-4A-6-7', 单价: 38 } } },
    }), { status: 200 })
  }) as typeof fetch

  const clientQueries: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      clientQueries.push({ sql, params })
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
      if (sql.includes("payload #>> '{fields,SourceID}'")) {
        return {
          rows: [{
            id: 'uuid-1',
            payload: { source: {}, fields: { SourceID: 'src-1', 新库存SKU: 'PP16-4A-6-7', 单价: 46.8, 整条粒数: 51 } },
          }],
        }
      }
      return { rowCount: 1, rows: [] }
    },
    release: () => undefined,
  }
  const pool = { connect: async () => client, query: async () => ({ rows: [] }) } as never

  try {
    const result = await syncPearlPriceFromFeishu(pool, config(), { recordId: 'rec-source', action: 'changed' })
    assert.equal(result.updated, 1)
    assert.equal(result.missing, false)
    assert.equal(requests.length, 2)
    assert.match(requests[1]!, /\/bitable\/v1\/apps\/pearl-base\/tables\/pearl-table\/records\/rec-source/)
    assert.match(requests[1]!, /[?&]user_id_type=union_id(?:&|$)/)
    assert.equal(requests.some((url) => url.includes('/records/search') || /\/records(?:\?|$)/.test(url)), false)
    const update = clientQueries.find((query) => query.sql.includes('UPDATE reference_records'))
    const payload = JSON.parse(String(update?.params?.[1]))
    assert.equal(payload.fields.单价, 38)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('treats a missing pearl purchase record as a successful no-op', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input) => {
    const url = String(input)
    if (url.includes('/auth/v3/tenant_access_token/')) return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    return new Response(JSON.stringify({ code: 1254040, msg: 'RecordIdNotFound' }), { status: 400 })
  }) as typeof fetch
  try {
    const result = await syncPearlPriceFromFeishu({ connect: async () => { throw new Error('should not open a client') } } as never, config(), {
      recordId: 'rec-gone', action: 'changed',
    })
    assert.deepEqual(result, { updated: 0, unmatched: 0, missing: true })
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('does not fetch or update local pearls when the source row is deleted', async () => {
  const originalFetch = globalThis.fetch
  let fetched = false
  globalThis.fetch = (async () => {
    fetched = true
    return new Response('{}', { status: 500 })
  }) as typeof fetch
  try {
    const result = await syncPearlPriceFromFeishu({} as never, config(), { recordId: 'rec-source', action: 'deleted' })
    assert.deepEqual(result, { updated: 0, unmatched: 0, missing: false })
    assert.equal(fetched, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})
