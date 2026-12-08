import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'
import { readQuoteCopyIdempotencyKey } from './quote-copy-delete-routes.js'

test('quote delete cancels unfinished recognition timeout watches', () => {
  const source = fs.readFileSync(new URL('./quote-copy-delete-routes.ts', import.meta.url), 'utf8')
  assert.match(source, /cancelRecognitionTimeout/)
})

test('quote delete SQL allows business confirmation and returned statuses', () => {
  const source = fs.readFileSync(new URL('./quote-copy-delete-routes.ts', import.meta.url), 'utf8')
  assert.match(source, /status IN \('business_confirmation', 'returned'\)/)
  assert.doesNotMatch(source, /status = 'business_confirmation' AND deleted_at IS NULL/)
})

test('quote copy idempotency keys are bounded', () => {
  assert.equal(readQuoteCopyIdempotencyKey(' copy-request-1 '), 'copy-request-1')
  assert.equal(readQuoteCopyIdempotencyKey(undefined), null)
  assert.throws(() => readQuoteCopyIdempotencyKey('bad key'), /quote_copy_idempotency_key_invalid/)
})

test('quote copy copies local product image file_assets into the new quote', () => {
  const source = fs.readFileSync(new URL('./quote-copy-delete-routes.ts', import.meta.url), 'utf8')
  assert.match(source, /async function copyQuoteProductImages/)
  assert.match(source, /quote-assets/)
  assert.match(source, /FROM file_assets/)
  assert.match(source, /INSERT INTO file_assets/)
})

test('quote copy leaves 触发识别 unchecked so Feishu recognition workflow does not run', () => {
  const source = fs.readFileSync(new URL('./quote-copy-delete-routes.ts', import.meta.url), 'utf8')
  const copyFn = source.slice(source.indexOf('async function copyQuote'), source.indexOf('export async function registerQuoteCopyDeleteRoutes'))
  assert.match(copyFn, /触发识别: false/)
  assert.doesNotMatch(copyFn, /触发识别: true/)
})

test('quote copy keeps 识别结果 and only clears recognition status and clock', () => {
  const source = fs.readFileSync(new URL('./quote-copy-delete-routes.ts', import.meta.url), 'utf8')
  const copyFn = source.slice(source.indexOf('async function copyQuote'), source.indexOf('export async function registerQuoteCopyDeleteRoutes'))
  assert.match(copyFn, /delete sourcePayload.fields.识别状态/)
  assert.match(copyFn, /delete sourcePayload.fields.识别开始时间/)
  assert.match(copyFn, /delete sourcePayload.fields.识别完成时间/)
  assert.match(copyFn, /stripLegacyQuoteFields\(sourcePayload.fields\)/)
  assert.doesNotMatch(copyFn, /delete sourcePayload.fields.识别结果/)
})

test('quote copy writes source 识别结果 onto the new quote payload', async () => {
  const recognition = JSON.stringify({ 规格: '长×宽：41*18.5mm', 品质要求: '高品质', 倒模重量: '5.56g' })
  let insertedPayload: { fields?: Record<string, unknown> } | undefined
  const source = {
    id: 'source-quote-id', owner_id: 'user-id', feishu_record_id: 'recvvsqAVdHMOw', status: 'quote_review',
    payload: { fields: {
      业务员: [{ id: 'on_admin', id_type: 'union_id' }],
      产品描述: 'source', 材质: 'S925', 款式: '耳钉', 客户名称: '客户',
      银价: '13.000000', 银价来源: 'auto',
      识别结果: recognition, 识别状态: '识别成功', 识别开始时间: 't0', 识别完成时间: 't1', 触发识别: true,
      旧系统ID: 'recOld1', 旧报价明细: '{"items":[]}',
    } },
    updated_at: new Date(), created_at: new Date(), final_amount: '17.18', version: 8,
  }
  const copied = { ...source, id: 'copied-quote-id', feishu_record_id: null, status: 'business_confirmation' }
  let savedAfter: { sourceQuoteId?: string; sourceFeishuRecordId?: string | null } | undefined
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      if (/FROM (auth_sessions|role_assignments)/.test(sql)) return pool.query(sql)
      if (sql.includes('FROM quotes WHERE') && sql.includes('FOR SHARE')) return { rows: [source], rowCount: 1 }
      if (sql.includes('FROM silver_price_periods')) return { rows: [{ id: 'active', price: '11.500000', effective_at: '2026-11-16T01:40:30.000Z', ended_at: null }], rowCount: 1 }
      if (sql.includes('INSERT INTO quotes')) {
        insertedPayload = params?.[2] as { fields?: Record<string, unknown> }
        copied.payload = insertedPayload ?? copied.payload
        return { rows: [{ id: copied.id }], rowCount: 1 }
      }
      if (sql.includes('INSERT INTO quote_save_records')) {
        savedAfter = params?.[6] as { sourceQuoteId?: string; sourceFeishuRecordId?: string | null }
        return { rows: [], rowCount: 1 }
      }
      if (sql.includes('outbox_messages') && sql.includes('RETURNING id')) return { rows: [{ id: 'outbox-id' }], rowCount: 1 }
      return { rows: [], rowCount: 1 }
    },
    release() {},
  }
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, acting_as_role: null, user_id: 'user-id' }], rowCount: 1 }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }], rowCount: 1 }
      if (sql.includes('FROM quotes q')) return { rows: values?.[0] === copied.id ? [copied] : [source], rowCount: 1 }
      throw new Error(`Unexpected pool query: ${sql}`)
    },
    connect: async () => client,
  } as unknown as Pool
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const copiedResponse = await app.inject({ method: 'POST', url: '/api/quotes/recvvsqAVdHMOw/copy', headers: { cookie: 'test_session=session-test' } })
  assert.equal(copiedResponse.statusCode, 200)
  assert.equal(insertedPayload?.fields?.识别结果, recognition)
  assert.equal(insertedPayload?.fields?.银价, '11.500000')
  assert.equal(insertedPayload?.fields?.倒模重量, undefined)
  assert.equal(insertedPayload?.fields?.触发识别, false)
  assert.equal(insertedPayload?.fields?.识别状态, undefined)
  assert.equal(insertedPayload?.fields?.识别开始时间, undefined)
  assert.equal(insertedPayload?.fields?.识别完成时间, undefined)
  assert.equal(insertedPayload?.fields?.旧系统ID, undefined)
  assert.equal(insertedPayload?.fields?.旧报价明细, undefined)
  assert.deepEqual(savedAfter, { sourceQuoteId: source.id, sourceFeishuRecordId: source.feishu_record_id })
  await app.close()
})


test('quote copy keeps a manual silver price', async () => {
  let insertedPayload: { fields?: Record<string, unknown> } | undefined
  const source = {
    id: 'source-quote-id', owner_id: 'user-id', feishu_record_id: 'rec_manual', status: 'approved',
    payload: { fields: { 材质: 'S925', 款式: '戒指', 客户名称: '客户', 银价: '13', 银价来源: 'manual' } },
    updated_at: new Date(), created_at: new Date(), final_amount: '100', version: 5,
  }
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      if (/FROM (auth_sessions|role_assignments)/.test(sql)) return pool.query(sql)
      if (sql.includes('FROM quotes WHERE') && sql.includes('FOR SHARE')) return { rows: [source], rowCount: 1 }
      if (sql.includes('FROM silver_price_periods')) throw new Error('manual silver prices must not query the live period')
      if (sql.includes('INSERT INTO quotes')) {
        insertedPayload = params?.[2] as { fields?: Record<string, unknown> }
        return { rows: [{ id: 'copied-quote-id' }], rowCount: 1 }
      }
      if (sql.includes('outbox_messages') && sql.includes('RETURNING id')) return { rows: [{ id: 'outbox-id' }], rowCount: 1 }
      return { rows: [], rowCount: 1 }
    },
    release() {},
  }
  const copied = { ...source, id: 'copied-quote-id', status: 'business_confirmation', payload: { fields: { ...source.payload.fields, 银价来源: 'manual' } } }
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, acting_as_role: null, user_id: 'user-id' }], rowCount: 1 }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }], rowCount: 1 }
      if (sql.includes('FROM quotes q')) return { rows: values?.[0] === copied.id ? [copied] : [source], rowCount: 1 }
      throw new Error(`Unexpected pool query: ${sql}`)
    },
    connect: async () => client,
  } as unknown as Pool
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({ method: 'POST', url: '/api/quotes/rec_manual/copy', headers: { cookie: 'test_session=session-test' } })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(insertedPayload?.fields?.银价, '13')
  await app.close()
})

test('quote copy writes a local archive without enqueueing save-record before Feishu create finishes', async () => {
  const source = fs.readFileSync(new URL('./quote-copy-delete-routes.ts', import.meta.url), 'utf8')
  assert.match(source, /insertQuoteSaveRecord/)
  assert.match(source, /action: 'quote.copy.save'/)
  const copyFn = source.slice(source.indexOf('async function copyQuote'), source.indexOf('export async function registerQuoteCopyDeleteRoutes'))
  assert.doesNotMatch(copyFn, /feishu\.quote\.save-record/)
  assert.match(copyFn, /feishu\.quote\.create/)
})

test('quote copy archives the source Feishu record id', () => {
  const source = fs.readFileSync(new URL('./quote-copy-delete-routes.ts', import.meta.url), 'utf8')
  const copyFn = source.slice(source.indexOf('async function copyQuote'), source.indexOf('export async function registerQuoteCopyDeleteRoutes'))
  assert.match(copyFn, /sourceFeishuRecordId: source\.feishu_record_id/)
  assert.match(copyFn, /jsonb_build_object\('sourceQuoteId', \$4::text, 'sourceFeishuRecordId', \$5::text\)/)
})

test('quote copy replay returns the original copy without inserting again', async () => {
  let copiedQuoteId: string | null = null
  let quoteInsertCount = 0
  let sourceAccessible = true
  const clientQueries: string[] = []
  const placements: unknown[][] = []
  const notifications: unknown[][] = []
  const source = {
    id: 'source-quote-id', owner_id: 'user-id', feishu_record_id: 'source-record-id', status: 'business_confirmation',
    payload: { fields: { 业务员: [{ id: 'on_admin', id_type: 'union_id' }], 产品描述: 'source', 材质: 'S925', 款式: '戒指', 客户名称: '客户' } },
    updated_at: new Date(), created_at: new Date(), final_amount: null, version: 1,
  }
  const copied = { ...source, id: 'copied-quote-id', feishu_record_id: null, payload: { fields: { ...source.payload.fields, 业务员: [{ id: 'on_admin', id_type: 'union_id' }] } } }
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      clientQueries.push(sql)
      if (/FROM (auth_sessions|role_assignments)/.test(sql)) return pool.query(sql)
      if (sql.includes('FROM quotes WHERE') && sql.includes('FOR SHARE')) return { rows: [source], rowCount: 1 }
      if (sql.includes('FROM quote_copy_requests')) return { rows: [{ source_quote_id: 'source-quote-id', owner_union_id: 'on_admin', copied_quote_id: copiedQuoteId }], rowCount: 1 }
      if (sql.includes('INSERT INTO quotes')) { quoteInsertCount += 1; copiedQuoteId = copied.id; return { rows: [{ id: copied.id }], rowCount: 1 } }
      if (sql.includes('place_quote_after')) placements.push(params)
      if (sql.includes('pg_notify')) notifications.push(params)
      if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: null }], rowCount: 1 }
      if (sql.includes('outbox_messages') && sql.includes('RETURNING id')) return { rows: [{ id: 'outbox-id' }], rowCount: 1 }
      return { rows: [], rowCount: 1 }
    },
    release() {},
  }
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, acting_as_role: null, user_id: 'user-id' }], rowCount: 1 }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }], rowCount: 1 }
      if (sql.includes('FROM quote_copy_requests r JOIN quotes q')) return { rows: [{ source_quote_id: source.id, source_feishu_record_id: source.feishu_record_id, copied_quote_id: copiedQuoteId }], rowCount: 1 }
      if (sql.includes('FROM quotes q')) return { rows: values?.[0] === copied.id ? [copied] : (sourceAccessible ? [source] : []), rowCount: sourceAccessible || values?.[0] === copied.id ? 1 : 0 }
      throw new Error(`Unexpected pool query: ${sql}`)
    },
    connect: async () => client,
  } as unknown as Pool
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const headers = { cookie: 'test_session=session-test', 'Idempotency-Key': 'copy-request-1' }
  const first = await app.inject({ method: 'POST', url: '/api/quotes/source-quote-id/copy', headers })
  sourceAccessible = false
  const replay = await app.inject({ method: 'POST', url: '/api/quotes/source-quote-id/copy', headers })
  assert.equal(first.statusCode, 200)
  assert.equal(replay.statusCode, 200)
  assert.equal(replay.json().quote.localId, copied.id)
  assert.equal(first.json().quote.localId, copied.id)
  assert.equal(quoteInsertCount, 1)
  assert.deepEqual(placements, [[copied.id, source.id]])
  assert.ok(clientQueries.findIndex((sql) => sql.includes('place_quote_after')) < clientQueries.indexOf('COMMIT'))
  assert.deepEqual(notifications, [['aibj_quote_updated', JSON.stringify({ recordId: copied.id, localId: copied.id, tableId: '', action: 'created' })]])
  assert.equal(clientQueries.some((sql) => sql.includes('INSERT INTO quote_save_records')), true)
  assert.equal(clientQueries.some((sql) => sql.includes("'feishu.quote.create'")), true)
  assert.equal(clientQueries.some((sql) => sql.includes("'feishu.quote.save-record'")), false)
  await app.close()
})

test('salesperson can delete own returned quotes and preview includes them', async () => {
  const quote = {
    id: 'quote-returned-id',
    owner_id: 'user-id',
    feishu_record_id: 'rec-returned',
    status: 'returned',
    payload: { fields: { 业务员: [{ id: 'on_sales', id_type: 'union_id' }] } },
    updated_at: new Date(),
    created_at: new Date(),
    final_amount: null,
    version: 1,
    deleted_at: null,
  }
  let deleteSql = ''
  const client = {
    query: async (sql: string) => {
      if (/FROM (auth_sessions|role_assignments)/.test(sql)) return pool.query(sql)
      if (sql.includes('FROM quotes') && sql.includes('FOR UPDATE')) return { rows: [quote], rowCount: 1 }
      if (sql.includes('UPDATE quotes SET deleted_at')) {
        deleteSql = sql
        return { rows: [], rowCount: 1 }
      }
      if (sql.includes('outbox_messages') && sql.includes('RETURNING id')) return { rows: [{ id: 'outbox-id' }], rowCount: 1 }
      return { rows: [], rowCount: 1 }
    },
    release() {},
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, acting_as_role: null, user_id: 'user-id' }], rowCount: 1 }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }], rowCount: 1 }
      if (sql.includes('FROM quotes q')) return { rows: [quote], rowCount: 1 }
      throw new Error(`Unexpected pool query: ${sql}`)
    },
    connect: async () => client,
  } as unknown as Pool
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const headers = { cookie: 'test_session=session-test' }
  const preview = await app.inject({ method: 'POST', url: '/api/quotes/batch-delete/preview', headers, payload: { recordIds: ['rec-returned'] } })
  assert.equal(preview.statusCode, 200)
  assert.deepEqual(preview.json(), { eligible: ['rec-returned'], excludedCount: 0 })
  const deleted = await app.inject({ method: 'DELETE', url: '/api/quotes/rec-returned', headers })
  assert.equal(deleted.statusCode, 200)
  assert.equal(deleted.json().deleted, true)
  assert.match(deleteSql, /status IN \('business_confirmation', 'returned'\)/)
  quote.status = 'quote_review'
  const forbidden = await app.inject({ method: 'DELETE', url: '/api/quotes/rec-returned', headers })
  assert.equal(forbidden.statusCode, 404)
  assert.equal(forbidden.json().error, 'quote_not_found')
  await app.close()
})
