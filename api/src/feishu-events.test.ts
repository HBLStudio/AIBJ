import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'
import {
  ensureFeishuQuoteEventSubscription,
  decryptFeishuEncrypt,
  feishuEventAction,
  isAuthorizedBitableEvent,
  isBitableRecordEventType,
  isPearlPriceTableEvent,
  isPersonnelTableEvent,
  normalizeFeishuEventPayload,
  parseFeishuEventPayload,
  resolveFeishuEventJobType,
} from './feishu-events.js'

const EVENT_TYPE = 'drive.file.bitable_record_changed_v1'

function encryptFeishuPayload(value: string, encryptKey: string): string {
  const key = crypto.createHash('sha256').update(encryptKey).digest()
  const iv = Buffer.alloc(16, 7)
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv)
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return Buffer.concat([iv, encrypted]).toString('base64')
}

test('decrypts only encrypted JSON objects', () => {
  const key = 'event-key'
  assert.deepEqual(decryptFeishuEncrypt(encryptFeishuPayload('{"type":"event"}', key), key), { type: 'event' })
  assert.throws(() => decryptFeishuEncrypt(encryptFeishuPayload('[]', key), key), /feishu_encrypt_invalid_payload/)
})

test('normalizes the nested Feishu Bitable event shape', () => {
  const normalized = normalizeFeishuEventPayload({
    header: {
      event_id: 'event-nested',
      event_type: EVENT_TYPE,
    },
    event: {
      file_token: 'base-token',
      table_id: 'table-id',
      revision: '12',
      action_list: [{ record_id: 'record-id', record_edited: {} }],
    },
  })

  assert.equal(normalized.eventId, 'event-nested')
  assert.equal(normalized.eventType, EVENT_TYPE)
  assert.equal(normalized.fileToken, 'base-token')
  assert.equal(normalized.tableId, 'table-id')
  assert.equal(normalized.revision, '12')
  assert.deepEqual(normalized.actionList, [{ record_id: 'record-id', record_edited: {} }])
})

test('normalizes numeric revisions from Feishu events', () => {
  const normalized = normalizeFeishuEventPayload({
    header: { event_id: 'event-numeric', event_type: EVENT_TYPE },
    event: { file_token: 'base-token', table_id: 'table-id', revision: 238 },
  })

  assert.equal(normalized.revision, '238')
})

test('accepts only configured Bitable record-change event sources', () => {
  const config = loadConfig({
    NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791',
    FEISHU_QUOTE_BASE_TOKEN: 'quote-base', FEISHU_QUOTE_TABLE_ID: 'quote-table', FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'labor-base',
    FEISHU_NEW_QUOTE_TABLE_ID: 'new-quote-table',
    FEISHU_PRODUCTION_ORDER_BASE_TOKEN: 'labor-base',
    FEISHU_PRODUCTION_ORDER_TABLE_ID: 'prod-table',
    FEISHU_ROLE_BASE_TOKEN: 'role-base', FEISHU_ROLE_TABLE_ID: 'role-table',
  })
  const accepted = normalizeFeishuEventPayload({
    header: { event_type: EVENT_TYPE },
    event: { file_token: 'quote-base', table_id: 'quote-table' },
  })
  assert.equal(isAuthorizedBitableEvent(accepted, config), true)
  assert.equal(isAuthorizedBitableEvent({ ...accepted, fileToken: 'labor-base', tableId: 'new-quote-table' }, config), true)
  assert.equal(isAuthorizedBitableEvent({ ...accepted, fileToken: 'labor-base', tableId: 'prod-table' }, config), true)
  assert.equal(isAuthorizedBitableEvent({ ...accepted, eventType: 'drive.file.created_v1' }, config), false)
  assert.equal(isAuthorizedBitableEvent({ ...accepted, eventType: 'drive.file.bitable_record_created_v1' }, config), true)
  assert.equal(isAuthorizedBitableEvent({ ...accepted, fileToken: 'unknown-base' }, config), false)
  assert.equal(isAuthorizedBitableEvent({ ...accepted, tableId: 'unknown-table' }, config), false)
  assert.equal(isAuthorizedBitableEvent({ ...accepted, tableId: 'tblqtubMcCHRtHU3' }, config), true)
  assert.equal(isAuthorizedBitableEvent({ ...accepted, fileToken: 'EIH3bJrSDaPR5fsCSc2cweB8nDd', tableId: 'tblB52Zx0dS67NDx' }, config), true)
  assert.equal(isAuthorizedBitableEvent({ ...accepted, fileToken: 'role-base', tableId: 'role-table' }, config), false)
  assert.equal(isPersonnelTableEvent({ ...accepted, fileToken: 'role-base', tableId: 'role-table' }, config), true)
  assert.equal(isPearlPriceTableEvent({ ...accepted, fileToken: 'EIH3bJrSDaPR5fsCSc2cweB8nDd', tableId: 'tblB52Zx0dS67NDx' }, config), true)
  assert.equal(isBitableRecordEventType('drive.file.bitable_record_changed_v1'), true)
  assert.equal(isBitableRecordEventType('drive.file.bitable_record_created_v1'), true)
  assert.equal(isBitableRecordEventType('drive.file.created_v1'), false)
})

test('routes the new quote table to the new quote projection sync', () => {
  const config = loadConfig({
    NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791',
    FEISHU_QUOTE_BASE_TOKEN: 'quote-base', FEISHU_QUOTE_TABLE_ID: 'quote-table', FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'labor-base',
    FEISHU_NEW_QUOTE_TABLE_ID: 'new-quote-table',
  })
  const event = normalizeFeishuEventPayload({
    header: { event_type: EVENT_TYPE },
    event: { file_token: 'labor-base', table_id: 'new-quote-table' },
  })
  assert.equal(resolveFeishuEventJobType(event, config), 'feishu.new_quote.sync')
})

test('routes the pearl purchase price table to pearl unit-price sync', () => {
  const config = loadConfig({
    NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791',
    FEISHU_QUOTE_BASE_TOKEN: 'quote-base', FEISHU_QUOTE_TABLE_ID: 'quote-table',
  })
  const event = normalizeFeishuEventPayload({
    header: { event_type: EVENT_TYPE },
    event: { file_token: 'EIH3bJrSDaPR5fsCSc2cweB8nDd', table_id: 'tblB52Zx0dS67NDx' },
  })
  assert.equal(resolveFeishuEventJobType(event, config), 'feishu.pearl_price.sync')
})

test('acknowledges supplier roster webhooks without reading or queuing records', async () => {
  const config = loadConfig({
    NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791',
    FEISHU_EVENT_VERIFICATION_TOKEN: 'verify-token',
    FEISHU_SUPPLIER_ROSTER_BASE_TOKEN: 'supplier-base', FEISHU_SUPPLIER_ROSTER_TABLE_ID: 'supplier-table',
  })
  const event = normalizeFeishuEventPayload({
    header: { event_type: EVENT_TYPE },
    event: { file_token: 'supplier-base', table_id: 'supplier-table' },
  })
  assert.equal(isAuthorizedBitableEvent(event, config), false)
  assert.equal(resolveFeishuEventJobType(event, config), null)
  const app = await buildApp(config, {} as never)
  try {
    for (const action of ['record_added', 'record_edited', 'record_deleted']) {
      const response = await app.inject({
        method: 'POST', url: '/api/webhooks/feishu/events',
        payload: {
          header: { event_id: action, event_type: EVENT_TYPE, token: 'verify-token' },
          event: {
            file_token: 'supplier-base', table_id: 'supplier-table', revision: '10',
            action_list: [{ record_id: 'rec-supplier', [action]: {} }],
          },
        },
      })
      assert.equal(response.statusCode, 200)
      assert.deepEqual(response.json(), { ok: true })
    }
  } finally {
    await app.close()
  }
})

test('enqueues pearl unit-price sync for the purchase table', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params })
      return { rows: [], rowCount: 0 }
    },
    connect: async () => ({
      query: async (sql: string, params?: unknown[]) => {
        queries.push({ sql, params })
        if (sql.includes('INSERT INTO inbound_events')) return { rows: [{ id: 'inb-1' }], rowCount: 1 }
        return { rows: [], rowCount: 1 }
      },
      release: () => undefined,
    }),
  }
  const app = await buildApp(loadConfig({
    NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791',
    FEISHU_EVENT_VERIFICATION_TOKEN: 'verify-token',
    FEISHU_QUOTE_BASE_TOKEN: 'quote-base',
    FEISHU_QUOTE_TABLE_ID: 'quote-table',
  }), pool as never)
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/api/webhooks/feishu/events',
      payload: {
        header: { event_id: 'evt-pearl', event_type: EVENT_TYPE, token: 'verify-token' },
        event: {
          file_token: 'EIH3bJrSDaPR5fsCSc2cweB8nDd',
          table_id: 'tblB52Zx0dS67NDx',
          revision: '122',
          action_list: [{ record_id: 'rec-source', record_edited: {} }],
        },
      },
    })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json(), { ok: true })
    const job = queries.find((item) => item.sql.includes('INSERT INTO jobs'))
    assert.equal(job?.params?.[1], 'feishu.pearl_price.sync')
    assert.deepEqual(job?.params?.[0], {
      eventId: 'evt-pearl',
      tableId: 'tblB52Zx0dS67NDx',
      recordId: 'rec-source',
      action: 'changed',
      revision: '122',
    })
  } finally {
    await app.close()
  }
})

test('does not route registered reference tables to incremental reference sync', () => {
  const config = loadConfig({
    NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791',
    FEISHU_QUOTE_BASE_TOKEN: 'quote-base', FEISHU_QUOTE_TABLE_ID: 'quote-table',
  })
  const event = normalizeFeishuEventPayload({
    header: { event_type: EVENT_TYPE },
    event: { file_token: 'quote-base', table_id: 'reference-table' },
  })
  assert.equal(resolveFeishuEventJobType(event, config), null)
})

test('does not route personnel-table events to leftover role sync jobs', () => {
  const config = loadConfig({
    NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791',
    FEISHU_ROLE_BASE_TOKEN: 'role-base', FEISHU_ROLE_TABLE_ID: 'role-table',
  })
  const event = normalizeFeishuEventPayload({
    header: { event_type: EVENT_TYPE },
    event: { file_token: 'role-base', table_id: 'role-table' },
  })
  assert.equal(resolveFeishuEventJobType(event, config), null)
})

test('acknowledges registered reference-table events without enqueueing a job', async () => {
  const queries: string[] = []
  const pool = {
    query: async (sql: string) => {
      queries.push(sql)
      return { rows: [{ table_name: '链条表' }] }
    },
    connect: async () => ({
      query: async (sql: string) => {
        queries.push(sql)
        return { rows: [] }
      },
      release: () => undefined,
    }),
  }
  const app = await buildApp(loadConfig({
    NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791',
    FEISHU_EVENT_VERIFICATION_TOKEN: 'verify-token',
    FEISHU_QUOTE_BASE_TOKEN: 'quote-base',
    FEISHU_QUOTE_TABLE_ID: 'quote-table',
  }), pool as never)
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/api/webhooks/feishu/events',
      payload: {
        header: { event_id: 'evt-ref', event_type: EVENT_TYPE, token: 'verify-token' },
        event: {
          file_token: 'quote-base',
          table_id: 'reference-table',
          action_list: [
            { record_id: 'rec-added', record_added: {} },
            { record_id: 'rec-changed', record_edited: {} },
          ],
        },
      },
    })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json(), { ok: true })
    assert.equal(queries.some((sql) => /sync_scope = 'reference'/.test(sql)), true)
    assert.equal(queries.some((sql) => sql.includes('INSERT INTO inbound_events') || sql.includes('INSERT INTO jobs')), false)
  } finally {
    await app.close()
  }
})

test('acknowledges personnel-table events without enqueueing a job', async () => {
  const queries: string[] = []
  const pool = {
    query: async (sql: string) => {
      queries.push(sql)
      return { rows: [] }
    },
    connect: async () => ({
      query: async (sql: string) => {
        queries.push(sql)
        return { rows: [] }
      },
      release: () => undefined,
    }),
  }
  const app = await buildApp(loadConfig({
    NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791',
    FEISHU_EVENT_VERIFICATION_TOKEN: 'verify-token',
    FEISHU_ROLE_BASE_TOKEN: 'role-base',
    FEISHU_ROLE_TABLE_ID: 'role-table',
  }), pool as never)
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/api/webhooks/feishu/events',
      payload: {
        header: { event_id: 'evt-role', event_type: EVENT_TYPE, token: 'verify-token' },
        event: {
          file_token: 'role-base',
          table_id: 'role-table',
          action_list: [{ record_id: 'rec-person', record_edited: {} }],
        },
      },
    })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json(), { ok: true })
    assert.equal(queries.some((sql) => sql.includes('INSERT INTO inbound_events') || sql.includes('INSERT INTO jobs')), false)
  } finally {
    await app.close()
  }
})

test('routes the production-requirement pre-recognition table without stealing the quote table', () => {
  const config = loadConfig({
    NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791',
    FEISHU_QUOTE_BASE_TOKEN: 'quote-base', FEISHU_QUOTE_TABLE_ID: 'quote-table',
  })
  const preRecognition = normalizeFeishuEventPayload({
    header: { event_type: EVENT_TYPE },
    event: { file_token: 'quote-base', table_id: 'tblqtubMcCHRtHU3' },
  })
  const quote = normalizeFeishuEventPayload({
    header: { event_type: EVENT_TYPE },
    event: { file_token: 'quote-base', table_id: 'quote-table' },
  })
  assert.equal(resolveFeishuEventJobType(preRecognition, config), 'feishu.pre_recognition.sync')
  assert.equal(resolveFeishuEventJobType(quote, config), 'feishu.quote.sync')
  const colliding = loadConfig({
    NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791',
    FEISHU_QUOTE_BASE_TOKEN: 'quote-base', FEISHU_QUOTE_TABLE_ID: 'tblqtubMcCHRtHU3',
  })
  assert.equal(resolveFeishuEventJobType(preRecognition, colliding), 'feishu.quote.sync')
})

test('does not accept an unregistered table from the quote Base', () => {
  const config = loadConfig({
    NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791',
    FEISHU_QUOTE_BASE_TOKEN: 'quote-base', FEISHU_QUOTE_TABLE_ID: 'quote-table',
  })
  const event = normalizeFeishuEventPayload({
    header: { event_type: EVENT_TYPE },
    event: { file_token: 'quote-base', table_id: 'prompt-table' },
  })
  assert.equal(resolveFeishuEventJobType(event, config), null)
})

test('recognizes the supported Feishu add change and delete action shapes', async () => {
  assert.equal(feishuEventAction({ record_deleted: {} }), 'deleted')
  assert.equal(feishuEventAction({ recordDeleted: {} }), 'deleted')
  assert.equal(feishuEventAction({ type: 'record_deleted' }), 'deleted')
  assert.equal(feishuEventAction({ action: 'delete' }), 'deleted')
  assert.equal(feishuEventAction({ record_added: {} }), 'added')
  assert.equal(feishuEventAction({ recordAdded: {} }), 'added')
  assert.equal(feishuEventAction({ type: 'record_added' }), 'added')
  assert.equal(feishuEventAction({ action: 'created' }), 'added')
  assert.equal(feishuEventAction({ type: 'record_edited' }), 'changed')
})

test('normalizes flat and camelCase event payloads', () => {
  const normalized = normalizeFeishuEventPayload({
    eventId: 'event-flat',
    eventType: EVENT_TYPE,
    fileToken: 'base-token',
    tableId: 'table-id',
    actionList: [{ recordId: 'record-id', type: 'record_edited' }],
  })

  assert.equal(normalized.eventId, 'event-flat')
  assert.equal(normalized.eventType, EVENT_TYPE)
  assert.equal(normalized.fileToken, 'base-token')
  assert.equal(normalized.tableId, 'table-id')
  assert.deepEqual(normalized.actionList, [{ recordId: 'record-id', type: 'record_edited' }])
})

test('rejects malformed webhook envelopes at the parser boundary', () => {
  assert.throws(() => parseFeishuEventPayload('not-an-object'), /invalid_feishu_event_body/)
  assert.throws(() => parseFeishuEventPayload({ header: [] }), /invalid_feishu_event_header/)
  assert.throws(() => parseFeishuEventPayload({ event: { action_list: [{ record_id: 'ok' }, 'bad'] } }), /invalid_feishu_event_actions/)
  assert.deepEqual(parseFeishuEventPayload({ type: 'url_verification', challenge: 'challenge' }).actionList, [])
  assert.equal(parseFeishuEventPayload({ header: { event_id: { value: 'event-id' } } }).eventId, '')
  assert.throws(() => parseFeishuEventPayload({ header: { event_id: 'x'.repeat(201) } }), /invalid_feishu_event_identifier/)
  assert.throws(() => parseFeishuEventPayload({ event: { action_list: Array.from({ length: 201 }, () => ({})) } }), /invalid_feishu_event_actions/)
})

test('subscribes the configured quote Base after obtaining a tenant token', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; init?: RequestInit }> = []
  globalThis.fetch = (async (input, init) => {
    calls.push({ url: String(input), init })
    const body = calls.length === 1
      ? { tenant_access_token: 'tenant-token' }
      : { code: 0 }
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch

  try {
    const config = loadConfig({
      NODE_ENV: 'test',
      API_HOST: '127.0.0.1',
      API_PORT: '8791',
      FEISHU_APP_ID: 'app-id',
      FEISHU_APP_SECRET: 'app-secret',
      FEISHU_QUOTE_BASE_TOKEN: 'base-token',
      FEISHU_QUOTE_TABLE_ID: 'table-id',
    })
    const log = {
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    } as never

    assert.equal(await ensureFeishuQuoteEventSubscription(config, log), true)
    assert.equal(calls[0]?.url, 'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal')
    assert.equal(calls[1]?.url, 'https://open.feishu.cn/open-apis/drive/v1/files/base-token/subscribe?file_type=bitable')
    assert.equal(calls[1]?.init?.method, 'POST')
    assert.equal((calls[1]?.init?.headers as Record<string, string>).authorization, 'Bearer tenant-token')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('acknowledges unrouted Bitable tables instead of returning 403', async () => {
  const queries: string[] = []
  const pool = {
    query: async (sql: string) => {
      queries.push(sql)
      return { rows: [] }
    },
    connect: async () => ({
      query: async (sql: string) => {
        queries.push(sql)
        return { rows: [] }
      },
      release: () => undefined,
    }),
  }
  const app = await buildApp(loadConfig({
    NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791',
    FEISHU_EVENT_VERIFICATION_TOKEN: 'verify-token',
    FEISHU_QUOTE_BASE_TOKEN: 'quote-base',
    FEISHU_QUOTE_TABLE_ID: 'quote-table',
    FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'labor-base',
    FEISHU_NEW_QUOTE_TABLE_ID: 'new-quote-table',
  }), pool as never)
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/api/webhooks/feishu/events',
      payload: {
        header: { event_id: 'evt-unrouted', event_type: EVENT_TYPE, token: 'verify-token' },
        event: {
          file_token: 'labor-base',
          table_id: 'tbl-save-record',
          action_list: [{ record_id: 'rec-save', record_edited: {} }],
        },
      },
    })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json(), { ok: true })
    assert.equal(queries.some((sql) => sql.includes('INSERT INTO inbound_events') || sql.includes('INSERT INTO jobs')), false)
  } finally {
    await app.close()
  }
})

test('subscribes unique quote, labor-contract and production-order Base tokens', async () => {
  const originalFetch = globalThis.fetch
  const calls: string[] = []
  globalThis.fetch = (async (input) => {
    calls.push(String(input))
    return new Response(JSON.stringify(calls.length === 1 ? { tenant_access_token: 'tenant-token' } : { code: 0 }), { status: 200 })
  }) as typeof fetch

  try {
    const log = { info: () => undefined, warn: () => undefined, error: () => undefined } as never
    assert.equal(await ensureFeishuQuoteEventSubscription(loadConfig({
      NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', FEISHU_APP_ID: 'app-id', FEISHU_APP_SECRET: 'app-secret',
      FEISHU_QUOTE_BASE_TOKEN: 'quote-base',
      FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'labor-base',
      FEISHU_PRODUCTION_ORDER_BASE_TOKEN: 'labor-base',
    }), log), true)
    assert.equal(calls.filter((url) => url.includes('/files/quote-base/subscribe')).length, 1)
    assert.equal(calls.filter((url) => url.includes('/files/labor-base/subscribe')).length, 1)
    assert.equal(calls.filter((url) => url.includes('/files/EIH3bJrSDaPR5fsCSc2cweB8nDd/subscribe')).length, 1)
    calls.length = 0
    assert.equal(await ensureFeishuQuoteEventSubscription(loadConfig({
      NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', FEISHU_APP_ID: 'app-id', FEISHU_APP_SECRET: 'app-secret',
      FEISHU_QUOTE_BASE_TOKEN: 'quote-base',
      FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'labor-base',
      FEISHU_PRODUCTION_ORDER_BASE_TOKEN: 'prod-base',
    }), log), true)
    assert.equal(calls.some((url) => url.includes('/files/quote-base/subscribe')), true)
    assert.equal(calls.some((url) => url.includes('/files/labor-base/subscribe')), true)
    assert.equal(calls.some((url) => url.includes('/files/prod-base/subscribe')), true)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('does not subscribe the personnel Base for role events', async () => {
  const originalFetch = globalThis.fetch
  const calls: string[] = []
  globalThis.fetch = (async (input) => {
    calls.push(String(input))
    return new Response(JSON.stringify(calls.length === 1 ? { tenant_access_token: 'tenant-token' } : { code: 0 }), { status: 200 })
  }) as typeof fetch

  try {
    const config = loadConfig({
      NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', FEISHU_APP_ID: 'app-id', FEISHU_APP_SECRET: 'app-secret',
      FEISHU_QUOTE_BASE_TOKEN: 'quote-base', FEISHU_ROLE_BASE_TOKEN: 'role-base', FEISHU_ROLE_TABLE_ID: 'role-table',
    })
    const log = { info: () => undefined, warn: () => undefined, error: () => undefined } as never
    assert.equal(await ensureFeishuQuoteEventSubscription(config, log), true)
    assert.equal(calls.some((url) => url.includes('/files/quote-base/subscribe')), true)
    assert.equal(calls.some((url) => url.includes('/files/role-base/subscribe')), false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('keeps API startup resilient when Feishu subscription times out and later recovers', async () => {
  const originalFetch = globalThis.fetch
  let subscriptionAttempts = 0
  globalThis.fetch = (async (input) => {
    const url = String(input)
    if (url.includes('/auth/v3/tenant_access_token/')) return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    subscriptionAttempts += 1
    if (subscriptionAttempts === 1) throw new Error('external_request_timeout')
    return new Response(JSON.stringify({ code: 0 }), { status: 200 })
  }) as typeof fetch

  try {
    const config = loadConfig({
      NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', FEISHU_APP_ID: 'app-id', FEISHU_APP_SECRET: 'app-secret',
      FEISHU_QUOTE_BASE_TOKEN: 'base-token', FEISHU_QUOTE_TABLE_ID: 'table-id',
    })
    const log = { info: () => undefined, warn: () => undefined, error: () => undefined } as never
    assert.equal(await ensureFeishuQuoteEventSubscription(config, log), false)
    assert.equal(await ensureFeishuQuoteEventSubscription(config, log), true)
    assert.equal(subscriptionAttempts, 3)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('keeps API startup resilient when Feishu subscription returns malformed JSON', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input) => {
    const url = String(input)
    if (url.includes('/auth/v3/tenant_access_token/')) return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    return new Response('not-json', { status: 200, headers: { 'content-type': 'text/plain' } })
  }) as typeof fetch

  try {
    const config = loadConfig({
      NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', FEISHU_APP_ID: 'app-id', FEISHU_APP_SECRET: 'app-secret',
      FEISHU_QUOTE_BASE_TOKEN: 'base-token', FEISHU_QUOTE_TABLE_ID: 'table-id',
    })
    const log = { info: () => undefined, warn: () => undefined, error: () => undefined } as never
    assert.equal(await ensureFeishuQuoteEventSubscription(config, log), false)
  } finally {
    globalThis.fetch = originalFetch
  }
})
