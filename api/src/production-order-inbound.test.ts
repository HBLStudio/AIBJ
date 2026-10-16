import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'
import { isAuthorizedBitableEvent, normalizeFeishuEventPayload } from './feishu-events.js'
import {
  findLinkedNewQuoteRecordIds,
  isProductionOrderTableEvent,
  productionOrderBaseTokens,
} from './production-order-inbound.js'
import { syncProductionOrderFromFeishu } from './production-order-inbound-sync.js'

const EVENT_TYPE = 'drive.file.bitable_record_changed_v1'

function productionConfig(overrides: Record<string, string> = {}) {
  return loadConfig({
    NODE_ENV: 'test',
    API_HOST: '127.0.0.1',
    API_PORT: '8791',
    FEISHU_EVENT_VERIFICATION_TOKEN: 'verify-token',
    FEISHU_QUOTE_BASE_TOKEN: 'quote-base',
    FEISHU_QUOTE_TABLE_ID: 'quote-table',
    FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'labor-base',
    FEISHU_NEW_QUOTE_TABLE_ID: 'new-quote-table',
    FEISHU_PRODUCTION_ORDER_BASE_TOKEN: 'labor-base',
    FEISHU_PRODUCTION_ORDER_TABLE_ID: 'prod-table',
    ...overrides,
  })
}

function productionEvent(overrides: Record<string, unknown> = {}) {
  return {
    header: { event_id: 'evt-prod', event_type: EVENT_TYPE, token: 'verify-token' },
    event: {
      file_token: 'labor-base',
      table_id: 'prod-table',
      revision: '9001',
      action_list: [{ record_id: 'prod-rec', record_edited: {} }],
      ...overrides,
    },
  }
}

function enqueuePool(linkedIds: string[] = ['new-quote-rec']) {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const query = async (sql: string, params?: unknown[]) => {
    queries.push({ sql, params })
    if (sql.includes('FROM production_quotes') && sql.includes('production_record_id')) {
      return { rows: linkedIds.map((id) => ({ feishu_record_id: id })), rowCount: linkedIds.length }
    }
    if (sql.includes('INSERT INTO inbound_events')) {
      return { rows: [{ id: 'inbound-1' }], rowCount: 1 }
    }
    if (sql.includes('FROM production_quotes') && sql.includes('source_table_id')) {
      return { rows: [{}], rowCount: 1 }
    }
    if (sql.includes('INSERT INTO feishu_sync_records')) {
      return { rows: [{ id: 'sync-1' }], rowCount: 1 }
    }
    if (sql.includes('INSERT INTO jobs')) {
      return { rows: [], rowCount: 1 }
    }
    return { rows: [], rowCount: 0 }
  }
  return {
    queries,
    pool: {
      query,
      connect: async () => ({
        query,
        release: () => undefined,
      }),
    },
  }
}

test('production workspace test-only gate defaults on and can be disabled explicitly', () => {
  assert.equal(productionConfig().PRODUCTION_WORKSPACE_TEST_ONLY, true)
  assert.equal(productionConfig({ PRODUCTION_WORKSPACE_TEST_ONLY: 'false' }).PRODUCTION_WORKSPACE_TEST_ONLY, false)
})

test('production order Base tokens include labor-contract and production-order tokens without duplicates', () => {
  const shared = productionConfig()
  assert.deepEqual(productionOrderBaseTokens(shared), ['labor-base'])
  const split = productionConfig({ FEISHU_PRODUCTION_ORDER_BASE_TOKEN: 'prod-base' })
  assert.deepEqual(productionOrderBaseTokens(split), ['prod-base', 'labor-base'])
  const laborOnly = productionConfig({ FEISHU_PRODUCTION_ORDER_BASE_TOKEN: '' })
  assert.deepEqual(productionOrderBaseTokens(laborOnly), ['labor-base'])
})

test('recognizes production-order table events on the labor-contract or production-order Base', () => {
  const config = productionConfig()
  const event = { fileToken: 'labor-base', tableId: 'prod-table' }
  assert.equal(isProductionOrderTableEvent(event, config), true)
  assert.equal(isProductionOrderTableEvent({ fileToken: 'quote-base', tableId: 'prod-table' }, config), false)
  assert.equal(isProductionOrderTableEvent({ fileToken: 'labor-base', tableId: 'new-quote-table' }, config), false)
  const split = productionConfig({ FEISHU_PRODUCTION_ORDER_BASE_TOKEN: 'prod-base' })
  assert.equal(isProductionOrderTableEvent({ fileToken: 'prod-base', tableId: 'prod-table' }, split), true)
  assert.equal(isProductionOrderTableEvent({ fileToken: 'labor-base', tableId: 'prod-table' }, split), true)
})

test('authorized Bitable sources include the production-order table', () => {
  const config = productionConfig()
  const event = normalizeFeishuEventPayload({
    header: { event_type: EVENT_TYPE },
    event: { file_token: 'labor-base', table_id: 'prod-table' },
  })
  assert.equal(isAuthorizedBitableEvent(event, config), true)
  assert.equal(isAuthorizedBitableEvent({ ...event, tableId: 'unknown-table' }, config), false)
})

test('production-order inbound events do not read Feishu or write the local workbench', async () => {
  const pool = { connect: async () => { throw new Error('database_should_not_be_used') } }
  const result = await syncProductionOrderFromFeishu(pool as never, {} as never, 'prod-rec')
  assert.deepEqual(result, { ignored: true })
})

test('findLinkedNewQuoteRecordIds returns unique trimmed new-quote record ids', async () => {
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  const db = {
    query: async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params })
      return {
        rows: [
          { feishu_record_id: ' rec-a ' },
          { feishu_record_id: 'rec-a' },
          { feishu_record_id: 'rec-b' },
          { feishu_record_id: '' },
          { feishu_record_id: null },
        ],
      }
    },
  }
  assert.deepEqual(await findLinkedNewQuoteRecordIds(db, ' prod-1 '), ['rec-a', 'rec-b'])
  assert.deepEqual(calls[0]?.params, ['prod-1'])
  assert.equal(calls[0]?.sql.includes('production_record_id'), true)
})

test('findLinkedNewQuoteRecordIds does not query blank production record ids', async () => {
  let called = false
  const db = {
    query: async () => {
      called = true
      return { rows: [] }
    },
  }
  assert.deepEqual(await findLinkedNewQuoteRecordIds(db, '   '), [])
  assert.equal(called, false)
})

test('production-order webhook fans out to new-quote sync without revision and as changed', async () => {
  const { pool, queries } = enqueuePool(['new-quote-rec'])
  const app = await buildApp(productionConfig(), pool as never)
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/api/webhooks/feishu/events',
      payload: productionEvent({
        action_list: [{ record_id: 'prod-rec', record_added: {} }],
      }),
    })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json(), { ok: true })
    const inbounds = queries.filter((item) => item.sql.includes('INSERT INTO inbound_events'))
    assert.equal(inbounds.some((item) => item.params?.[1] === 'prod-table' && item.params?.[2] === 'prod-rec'), true)
    assert.equal(inbounds.some((item) => item.params?.[1] === 'new-quote-table' && item.params?.[2] === 'new-quote-rec'), true)
    const jobs = queries.filter((item) => item.sql.includes('INSERT INTO jobs'))
    const productionSync = jobs.find((item) => item.params?.[1] === 'feishu.production_order.sync')
    const newQuoteSync = jobs.find((item) => item.params?.[1] === 'feishu.new_quote.sync')
    assert.equal((productionSync?.params?.[0] as { recordId?: string }).recordId, 'prod-rec')
    assert.deepEqual(newQuoteSync?.params?.[0], {
      eventId: 'evt-prod',
      tableId: 'new-quote-table',
      recordId: 'new-quote-rec',
      action: 'changed',
    })
    assert.equal(Object.prototype.hasOwnProperty.call(newQuoteSync?.params?.[0] as object, 'revision'), false)
  } finally {
    await app.close()
  }
})

test('production-order webhook acknowledges when no local new quote is linked', async () => {
  const { pool, queries } = enqueuePool([])
  const app = await buildApp(productionConfig(), pool as never)
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/api/webhooks/feishu/events',
      payload: productionEvent(),
    })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json(), { ok: true })
    assert.equal(queries.some((item) => item.sql.includes('INSERT INTO jobs') && item.params?.[1] === 'feishu.production_order.sync'), true)
    assert.equal(queries.some((item) => item.sql.includes('INSERT INTO jobs') && item.params?.[1] === 'feishu.new_quote.sync'), false)
  } finally {
    await app.close()
  }
})

test('production-order webhook acknowledges production order when the new quote table is not configured', async () => {
  const { pool, queries } = enqueuePool(['new-quote-rec'])
  const app = await buildApp(productionConfig({ FEISHU_NEW_QUOTE_TABLE_ID: '' }), pool as never)
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/api/webhooks/feishu/events',
      payload: productionEvent(),
    })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json(), { ok: true })
    assert.equal(queries.some((item) => item.sql.includes('INSERT INTO jobs') && item.params?.[1] === 'feishu.production_order.sync'), true)
    assert.equal(queries.some((item) => item.sql.includes('INSERT INTO jobs') && item.params?.[1] === 'feishu.new_quote.sync'), false)
  } finally {
    await app.close()
  }
})
