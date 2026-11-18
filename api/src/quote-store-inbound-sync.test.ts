import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { applyQuoteRecordFromFeishu, syncQuoteFromFeishu } from './quote-store-inbound-sync.js'

type QueryCall = { sql: string; values?: unknown[] }

function config() {
  return loadConfig({
    NODE_ENV: 'test',
    FEISHU_APP_ID: 'app-id',
    FEISHU_APP_SECRET: 'app-secret',
    FEISHU_QUOTE_BASE_TOKEN: 'base-token',
    FEISHU_QUOTE_TABLE_ID: 'table-id',
  })
}

function installFeishuFetch(recordId: string, fields: Record<string, unknown>, updateFailure = false) {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/auth/v3/tenant_access_token/internal')) {
      return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    }
    if (url.includes('/records/batch_get')) return Response.json({ code: 0, data: { records: [{ record_id: recordId, fields }] } })
    if (url.includes(`/records/${recordId}`) && init?.method === 'PUT' && updateFailure) {
      return new Response(JSON.stringify({ code: 1, msg: 'RecordIdNotFound' }), { status: 404 })
    }
    if (url.includes(`/records/${recordId}`)) {
      return new Response(JSON.stringify({ code: 0, data: { record: { record_id: recordId, fields } } }), { status: 200 })
    }
    throw new Error(`unexpected_feishu_request:${url}`)
  }) as typeof fetch
  return () => { globalThis.fetch = originalFetch }
}

function makeClient(existing: Record<string, unknown>, calls: QueryCall[]) {
  return {
    async query(sql: string, values?: unknown[]) {
      calls.push({ sql, values })
      if (sql.includes('SELECT q.id, q.version')) return { rows: [existing], rowCount: 1 }
      return { rows: [], rowCount: 0 }
    },
    release() {},
  }
}

test('updates a locally deleted quote instead of inserting a duplicate feishu_record_id', async () => {
  const restoreFetch = installFeishuFetch('rec-deleted', { 业务状态: '业务确认', 删除标记: '已删除', 材质: 'S925', 款式: '项链' })
  const calls: QueryCall[] = []
  const client = makeClient({
    id: 'quote-deleted',
    version: 2,
    status: 'business_confirmation',
    sync_status: 'synced',
    payload: { fields: { 材质: 'S925', 款式: '项链' } },
    last_seen_revision: 1,
  }, calls)
  const pool = { connect: async () => client } as unknown as Pool

  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-deleted', '2')
    const lookup = calls.find(({ sql }) => sql.includes('SELECT q.id, q.version'))
    assert.ok(lookup)
    assert.equal(lookup?.sql.includes('deleted_at IS NULL'), false)
    assert.equal(calls.some(({ sql }) => sql.includes('INSERT INTO quotes')), false)
    const updated = calls.find(({ sql }) => sql.includes('UPDATE quotes SET status'))
    assert.ok(updated)
    assert.equal(updated?.values?.[0], 'quote-deleted')
    assert.equal(updated?.values?.[4], true)
  } finally {
    restoreFetch()
  }
})

test('ignores an older Feishu revision after the local quote is synced', async () => {
  const restoreFetch = installFeishuFetch('rec-stale', { 业务状态: '业务确认', 材质: 'S925', 款式: '项链' })
  const calls: QueryCall[] = []
  const client = makeClient({
    id: 'quote-stale',
    version: 3,
    status: 'business_confirmation',
    sync_status: 'synced',
    payload: { fields: { 材质: 'S925', 款式: '项链' } },
    last_seen_revision: 5,
  }, calls)
  const pool = { connect: async () => client } as unknown as Pool

  try {
    const result = await syncQuoteFromFeishu(pool, config(), 'rec-stale', '4')
    assert.equal(result.applied, false)
    assert.equal(calls.some(({ sql }) => sql.startsWith('ROLLBACK')), true)
    assert.equal(calls.some(({ sql }) => sql.includes('UPDATE quotes SET status')), false)
    assert.equal(calls.some(({ sql }) => sql.includes('INSERT INTO quote_snapshots')), false)
  } finally {
    restoreFetch()
  }
})

test('retains a pending sync and records the external write failure', async () => {
  const restoreFetch = installFeishuFetch('rec-failure', { 业务状态: '业务确认', 材质: 'S925', 款式: '项链' }, true)
  const calls: QueryCall[] = []
  const client = makeClient({
    id: 'quote-failure',
    version: 2,
    status: 'business_confirmation',
    sync_status: 'pending',
    payload: { fields: { 材质: 'S925', 款式: '项链' } },
    last_seen_revision: null,
  }, calls)
  const pool = { connect: async () => client } as unknown as Pool

  try {
    await assert.rejects(syncQuoteFromFeishu(pool, config(), 'rec-failure', '7'), /RecordIdNotFound/)
    const pendingUpdate = calls.find(({ sql }) => sql.includes("UPDATE quotes SET sync_status = 'pending'"))
    assert.ok(pendingUpdate)
    const errorUpdate = calls.find(({ sql }) => sql.includes('UPDATE feishu_record_links SET last_sync_error'))
    assert.ok(errorUpdate)
    assert.equal(errorUpdate?.values?.[1], 'RecordIdNotFound')
  } finally {
    restoreFetch()
  }
})

test('does not notify when the first Feishu sync is already recognized', async () => {
  const restoreFetch = installFeishuFetch('rec-recognized', {
    业务状态: '业务确认',
    识别状态: '识别成功',
    识别完成时间: '2026-09-03T01:00:00.000Z',
    业务员: [{ id: 'on-sales', id_type: 'union_id' }],
    款式: '戒指',
  })
  const calls: QueryCall[] = []
  const client = {
    async query(sql: string, values?: unknown[]) {
      calls.push({ sql, values })
      if (sql.includes('SELECT q.id, q.version')) return { rows: [], rowCount: 0 }
      if (sql.includes('RETURNING id')) return { rows: [{ id: `created-${calls.length}` }], rowCount: 1 }
      return { rows: [], rowCount: 0 }
    },
    release() {},
  }
  const pool = { connect: async () => client } as unknown as Pool

  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-recognized', '1')
    assert.equal(calls.some(({ sql }) => sql.includes("'quote.recognition_success'")), false)
    assert.equal(calls.some(({ sql }) => sql.includes("'feishu.notification.quote.recognition_success'")), false)
    assert.equal(calls.some(({ sql, values }) => sql.includes('INSERT INTO jobs') && values?.[1] === 'quote.recognition.timeout'), false)
  } finally {
    restoreFetch()
  }
})

test('schedules a recognition timeout on first import of 识别中 with 识别开始时间', async () => {
  const startedAt = '2026-09-10T01:00:00.000Z'
  const restoreFetch = installFeishuFetch('rec-watching', {
    业务状态: '业务确认',
    识别状态: '识别中',
    识别开始时间: startedAt,
    款式: '戒指',
  })
  const calls: QueryCall[] = []
  const client = {
    async query(sql: string, values?: unknown[]) {
      calls.push({ sql, values })
      if (sql.includes('SELECT q.id, q.version')) return { rows: [], rowCount: 0 }
      if (sql.includes('RETURNING id')) return { rows: [{ id: `created-${calls.length}` }], rowCount: 1 }
      return { rows: [], rowCount: 0 }
    },
    release() {},
  }
  const pool = { connect: async () => client } as unknown as Pool

  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-watching', '1')
    const quoteInsert = calls.find(({ sql }) => sql.includes('INSERT INTO quotes'))
    assert.match(quoteInsert?.sql ?? '', /review_submitted_at/)
    assert.equal(quoteInsert?.values?.[5], null)
    const quoteId = quoteInsert?.values?.[0]
    const timeoutJob = calls.find(({ sql, values }) => sql.includes('INSERT INTO jobs') && values?.[1] === 'quote.recognition.timeout')
    assert.ok(timeoutJob)
    assert.equal((timeoutJob?.values?.[0] as { quoteId?: string; recordId?: string; startedAt?: string }).quoteId, quoteId)
    assert.equal((timeoutJob?.values?.[0] as { startedAt?: string }).startedAt, startedAt)
    assert.equal(timeoutJob?.values?.[2], `quote.recognition.timeout:${quoteId}:${startedAt}`)
    assert.equal(calls.some(({ sql }) => sql.includes("'quote.recognition_success'")), false)
  } finally {
    restoreFetch()
  }
})

test('imports Feishu review quotes with 业务提交时间 and leaves confirmation quotes empty', async () => {
  const submittedAt = '2026-09-02T04:00:00.000Z'
  const restoreFetch = installFeishuFetch('rec-review', {
    业务状态: '报价审核',
    业务提交时间: submittedAt,
    款式: '戒指',
  })
  const calls: QueryCall[] = []
  const client = {
    async query(sql: string, values?: unknown[]) {
      calls.push({ sql, values })
      if (sql.includes('SELECT q.id, q.version')) return { rows: [], rowCount: 0 }
      if (sql.includes('RETURNING id')) return { rows: [{ id: `created-${calls.length}` }], rowCount: 1 }
      return { rows: [], rowCount: 0 }
    },
    release() {},
  }
  const pool = { connect: async () => client } as unknown as Pool

  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-review', '1')
    const quoteInsert = calls.find(({ sql }) => sql.includes('INSERT INTO quotes'))
    assert.match(quoteInsert?.sql ?? '', /review_submitted_at/)
    assert.equal(quoteInsert?.values?.[2], 'quote_review')
    assert.equal(quoteInsert?.values?.[5], submittedAt)
  } finally {
    restoreFetch()
  }
})

test('does not start a recognition clock when 识别中 is missing 识别开始时间', async () => {
  const restoreFetch = installFeishuFetch('rec-no-start', {
    业务状态: '业务确认',
    识别状态: '识别中',
    款式: '戒指',
  })
  const calls: QueryCall[] = []
  const client = {
    async query(sql: string, values?: unknown[]) {
      calls.push({ sql, values })
      if (sql.includes('SELECT q.id, q.version')) return { rows: [], rowCount: 0 }
      if (sql.includes('RETURNING id')) return { rows: [{ id: `created-${calls.length}` }], rowCount: 1 }
      return { rows: [], rowCount: 0 }
    },
    release() {},
  }
  const pool = { connect: async () => client } as unknown as Pool

  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-no-start', '1')
    assert.equal(calls.some(({ sql, values }) => sql.includes('INSERT INTO jobs') && values?.[1] === 'quote.recognition.timeout'), false)
    assert.equal(calls.some(({ sql }) => sql.includes('DELETE FROM jobs') && sql.includes('quote.recognition.timeout')), true)
  } finally {
    restoreFetch()
  }
})

test('keeps local 识别中 when a Feishu change event has not written recognition yet', async () => {
  const restoreFetch = installFeishuFetch('rec-keep-recognizing', {
    业务状态: '业务确认',
    材质: '9K',
    款式: '素链-项链',
  })
  const calls: QueryCall[] = []
  const client = makeClient({
    id: 'quote-keep-recognizing',
    version: 2,
    status: 'business_confirmation',
    sync_status: 'synced',
    payload: { fields: { 识别状态: '识别中', 识别开始时间: '2026-09-10T05:52:50.000Z', 产品描述: '本地描述' } },
    last_seen_revision: 378,
    has_return_history: false,
  }, calls)
  const pool = { connect: async () => client } as unknown as Pool

  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-keep-recognizing', '379')
    const update = calls.find(({ sql }) => sql.includes('UPDATE quotes SET status'))
    const payload = update?.values?.[3] as { fields?: { 识别状态?: string; 识别开始时间?: string } }
    assert.equal(payload?.fields?.识别状态, '识别中')
    assert.equal(payload?.fields?.识别开始时间, '2026-09-10T05:52:50.000Z')
  } finally {
    restoreFetch()
  }
})

test('keeps local 识别开始时间 when Feishu echo is still 识别中 without a start time', async () => {
  const restoreFetch = installFeishuFetch('rec-keep-start', {
    业务状态: '业务确认',
    识别状态: '识别中',
    款式: '素链-项链',
  })
  const calls: QueryCall[] = []
  const client = makeClient({
    id: 'quote-keep-start',
    version: 2,
    status: 'business_confirmation',
    sync_status: 'synced',
    payload: { fields: { 识别状态: '识别中', 识别开始时间: '2026-09-10T07:10:19.000Z', 产品描述: '本地描述' } },
    last_seen_revision: 378,
    has_return_history: false,
  }, calls)
  const pool = { connect: async () => client } as unknown as Pool

  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-keep-start', '379')
    const update = calls.find(({ sql }) => sql.includes('UPDATE quotes SET status'))
    const payload = update?.values?.[3] as { fields?: { 识别状态?: string; 识别开始时间?: string } }
    assert.equal(payload?.fields?.识别状态, '识别中')
    assert.equal(payload?.fields?.识别开始时间, '2026-09-10T07:10:19.000Z')
    assert.equal(calls.some(({ sql, values }) => sql.includes('INSERT INTO jobs') && values?.[1] === 'quote.recognition.timeout'), true)
    assert.equal(calls.some(({ sql }) => sql.includes("'quote.recognition_success'")), false)
  } finally {
    restoreFetch()
  }
})

test('restores an assigned quoter from access when inbound payload is empty', async () => {
  const restoreFetch = installFeishuFetch('rec-missing-quoter', {
    业务状态: '业务确认',
    材质: '铜',
    款式: '套链（链条+吊坠）',
  })
  const calls: QueryCall[] = []
  const client = {
    async query(sql: string, values?: unknown[]) {
      calls.push({ sql, values })
      if (sql.includes('SELECT q.id, q.version')) {
        return {
          rows: [{
            id: 'quote-missing-quoter',
            version: 5,
            status: 'quote_review',
            sync_status: 'pending',
            payload: { fields: { 材质: '铜', 款式: '套链（链条+吊坠）' } },
            last_seen_revision: 1,
            has_return_history: false,
          }],
          rowCount: 1,
        }
      }
      if (sql.includes('FROM quote_quoter_access')) {
        return { rows: [{ union_id: 'on-quoter', name: '黄晓玲' }], rowCount: 1 }
      }
      return { rows: [], rowCount: 0 }
    },
    release() {},
  }
  const pool = { connect: async () => client } as unknown as Pool
  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-missing-quoter', '2')
    const update = calls.find(({ sql }) => sql.includes('UPDATE quotes SET status'))
    const payload = update?.values?.[3] as { fields?: { 报价员?: Array<{ id?: string; name?: string }>; 业务状态?: unknown } }
    assert.deepEqual(payload?.fields?.报价员, [{ id: 'on-quoter', name: '黄晓玲', id_type: 'union_id' }])
    assert.deepEqual(payload?.fields?.业务状态, ['报价审核'])
  } finally {
    restoreFetch()
  }
})

test('reads Feishu quote records with user_id_type=union_id', async () => {
  const originalFetch = globalThis.fetch
  const urls: string[] = []
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    urls.push(url)
    if (url.includes('/auth/v3/tenant_access_token/internal')) {
      return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    }
    if (url.includes('/records/batch_get')) {
      return new Response(JSON.stringify({ code: 0, data: { records: [{ record_id: 'rec-union', fields: { 业务状态: '业务确认' } }] } }), { status: 200 })
    }
    throw new Error(`unexpected_feishu_request:${url}`)
  }) as typeof fetch
  const calls: QueryCall[] = []
  const pool = { connect: async () => makeClient({
    id: 'quote-union',
    version: 1,
    status: 'business_confirmation',
    sync_status: 'synced',
    payload: { fields: { 识别状态: '识别中' } },
    last_seen_revision: 1,
    has_return_history: false,
  }, calls) } as unknown as Pool
  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-union', '2')
    assert.equal(urls.some((url) => url.includes('/records/batch_get') && url.includes('user_id_type=union_id')), true)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('keeps local union_id salesperson and notifies when Feishu recognition success returns open_id', async () => {
  const restoreFetch = installFeishuFetch('rec-open-id-sales', {
    业务状态: '业务确认',
    识别状态: '识别成功',
    识别完成时间: '2026-09-11T02:06:00.000Z',
    业务员: [{ id: 'ou_feishu_open', name: '黄彬琳' }],
    款式: '耳圈',
  })
  const calls: QueryCall[] = []
  const client = {
    async query(sql: string, values?: unknown[]) {
      calls.push({ sql, values })
      if (sql.includes('SELECT q.id, q.version')) {
        return {
          rows: [{
            id: 'quote-open-id-sales',
            version: 4,
            status: 'business_confirmation',
            sync_status: 'synced',
            payload: { fields: { 识别状态: '识别中', 业务员: [{ id: 'on-sales', name: '黄彬琳' }] } },
            last_seen_revision: 1,
            owner_union_id: 'on-sales',
            has_return_history: false,
          }],
          rowCount: 1,
        }
      }
      if (sql.includes('RETURNING id')) return { rows: [{ id: `created-${calls.length}` }], rowCount: 1 }
      return { rows: [], rowCount: 0 }
    },
    release() {},
  }
  const pool = { connect: async () => client } as unknown as Pool
  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-open-id-sales', '2')
    const update = calls.find(({ sql }) => sql.includes('UPDATE quotes SET status'))
    const payload = update?.values?.[3] as { fields?: { 业务员?: Array<{ id?: string }> } }
    assert.equal(payload?.fields?.业务员?.[0]?.id, 'on-sales')
    const recognitionNotice = calls.find(({ sql }) => sql.includes("'quote.recognition_success'"))
    assert.equal(recognitionNotice?.values?.[0], 'on-sales')
    assert.equal(calls.some(({ sql, values }) => sql.includes('INSERT INTO jobs') && values?.[1] === 'feishu.notification.quote.recognition_success'), true)
  } finally {
    restoreFetch()
  }
})

test('notifies the quote owner when recognition succeeds but salesperson fields are only open_id', async () => {
  const restoreFetch = installFeishuFetch('rec-open-id-both', {
    业务状态: '业务确认',
    识别状态: '识别成功',
    识别完成时间: '2026-09-11T02:06:44.000Z',
    业务员: [{ id: 'ou_feishu_open', name: '黄彬琳' }],
    款式: '套链（链条+吊坠）',
  })
  const calls: QueryCall[] = []
  const client = {
    async query(sql: string, values?: unknown[]) {
      calls.push({ sql, values })
      if (sql.includes('SELECT q.id, q.version')) {
        return {
          rows: [{
            id: 'quote-open-id-both',
            version: 5,
            status: 'business_confirmation',
            sync_status: 'synced',
            payload: { fields: { 识别状态: '识别中', 业务员: [{ id: 'ou_already_overwritten', name: '黄彬琳' }] } },
            last_seen_revision: 2,
            owner_union_id: 'on-owner',
            has_return_history: false,
          }],
          rowCount: 1,
        }
      }
      if (sql.includes('RETURNING id')) return { rows: [{ id: `created-${calls.length}` }], rowCount: 1 }
      return { rows: [], rowCount: 0 }
    },
    release() {},
  }
  const pool = { connect: async () => client } as unknown as Pool
  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-open-id-both', '3')
    const recognitionNotice = calls.find(({ sql }) => sql.includes("'quote.recognition_success'"))
    assert.equal(recognitionNotice?.values?.[0], 'on-owner')
    assert.equal(calls.some(({ sql, values }) => sql.includes('INSERT INTO jobs') && values?.[1] === 'feishu.notification.quote.recognition_success'), true)
  } finally {
    restoreFetch()
  }
})

test('cancels the recognition timeout when an existing quote becomes 识别成功', async () => {
  const restoreFetch = installFeishuFetch('rec-finished', {
    业务状态: '业务确认',
    识别状态: '识别成功',
    识别开始时间: '2026-09-10T01:00:00.000Z',
    识别完成时间: '2026-09-10T01:02:00.000Z',
    业务员: [{ id: 'on-sales', id_type: 'union_id' }],
    款式: '戒指',
  })
  const calls: QueryCall[] = []
  const client = {
    async query(sql: string, values?: unknown[]) {
      calls.push({ sql, values })
      if (sql.includes('SELECT q.id, q.version')) {
        return {
          rows: [{
            id: 'quote-watching',
            version: 1,
            status: 'business_confirmation',
            sync_status: 'synced',
            payload: { fields: { 识别状态: '识别中', 识别开始时间: '2026-09-10T01:00:00.000Z' } },
            last_seen_revision: 1,
            has_return_history: false,
          }],
          rowCount: 1,
        }
      }
      if (sql.includes('RETURNING id')) return { rows: [{ id: `created-${calls.length}` }], rowCount: 1 }
      return { rows: [], rowCount: 0 }
    },
    release() {},
  }
  const pool = { connect: async () => client } as unknown as Pool

  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-finished', '2')
    assert.equal(calls.some(({ sql }) => sql.includes('DELETE FROM jobs') && sql.includes('quote.recognition.timeout')), true)
    assert.equal(calls.some(({ sql, values }) => sql.includes('INSERT INTO jobs') && values?.[1] === 'quote.recognition.timeout'), false)
    const recognitionNotice = calls.find(({ sql }) => sql.includes("'quote.recognition_success'"))
    assert.equal(recognitionNotice?.values?.[0], 'on-sales')
    assert.match(recognitionNotice?.sql ?? '', /'feishu'/)
    assert.equal(calls.some(({ sql }) => sql.includes("'feishu.notification.quote.recognition_success'")), true)
    assert.equal(calls.some(({ sql, values }) => sql.includes('INSERT INTO jobs') && values?.[1] === 'feishu.notification.quote.recognition_success'), true)
  } finally {
    restoreFetch()
  }
})

test('fills empty local 报价数量 from recognition only and keeps an edited value', async () => {
  const restoreFetch = installFeishuFetch('rec-qty-fill', {
    业务状态: '业务确认',
    材质: '铜',
    款式: '耳钉',
    产品描述: '石头：5mm 3A白锆\n数量：100对',
    识别结果: JSON.stringify({ 报价数量: '100对', 规格: '主体尺寸：10mm' }),
  })
  const calls: QueryCall[] = []
  const client = makeClient({
    id: 'quote-qty-fill',
    version: 2,
    status: 'business_confirmation',
    sync_status: 'synced',
    payload: { fields: { 材质: '铜', 款式: '耳钉' } },
    last_seen_revision: 3,
  }, calls)
  const pool = { connect: async () => client } as unknown as Pool

  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-qty-fill', '4')
    const payload = (calls.find(({ sql }) => sql.includes('UPDATE quotes SET status'))?.values?.[3] as { fields?: { 报价数量?: string } })
    assert.equal(payload?.fields?.报价数量, '100')
  } finally {
    restoreFetch()
  }

  const restoreKept = installFeishuFetch('rec-qty-keep', {
    业务状态: '业务确认',
    材质: '铜',
    款式: '耳钉',
    产品描述: '数量：100对',
    识别结果: JSON.stringify({ 报价数量: '100' }),
  })
  const keptCalls: QueryCall[] = []
  const keptClient = makeClient({
    id: 'quote-qty-keep',
    version: 2,
    status: 'business_confirmation',
    sync_status: 'synced',
    payload: { fields: { 材质: '铜', 款式: '耳钉', 报价数量: '8' } },
    last_seen_revision: 3,
  }, keptCalls)
  const keptPool = { connect: async () => keptClient } as unknown as Pool

  try {
    await syncQuoteFromFeishu(keptPool, config(), 'rec-qty-keep', '4')
    const payload = (keptCalls.find(({ sql }) => sql.includes('UPDATE quotes SET status'))?.values?.[3] as { fields?: { 报价数量?: string } })
    assert.equal(payload?.fields?.报价数量, '8')
  } finally {
    restoreKept()
  }

  const restoreDescribed = installFeishuFetch('rec-qty-desc', {
    业务状态: '业务确认',
    材质: '铜',
    款式: '耳钉',
    产品描述: '数量：100对',
  })
  const describedCalls: QueryCall[] = []
  const describedClient = makeClient({
    id: 'quote-qty-desc',
    version: 2,
    status: 'business_confirmation',
    sync_status: 'synced',
    payload: { fields: { 材质: '铜', 款式: '耳钉' } },
    last_seen_revision: 3,
  }, describedCalls)
  const describedPool = { connect: async () => describedClient } as unknown as Pool

  try {
    await syncQuoteFromFeishu(describedPool, config(), 'rec-qty-desc', '4')
    const payload = (describedCalls.find(({ sql }) => sql.includes('UPDATE quotes SET status'))?.values?.[3] as { fields?: { 报价数量?: string } })
    assert.equal(payload?.fields?.报价数量, undefined)
  } finally {
    restoreDescribed()
  }
})

test('keeps local jewelry pricing fields that Feishu quote records do not store', async () => {
  const restoreFetch = installFeishuFetch('rec-keep-gold', {
    业务状态: '报价审核',
    材质: '18K',
    款式: '戒指',
  })
  const calls: QueryCall[] = []
  const client = makeClient({
    id: 'quote-keep-gold',
    version: 4,
    status: 'quote_review',
    sync_status: 'synced',
    payload: {
      fields: {
        材质: '18K',
        款式: '戒指',
        足金金价: '780',
        报价数量: '2',
        链接: ['https://example.com'],
        半成品重量: '1.2',
      },
    },
    last_seen_revision: 8,
    has_return_history: false,
  }, calls)
  const pool = { connect: async () => client } as unknown as Pool

  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-keep-gold', '9')
    const update = calls.find(({ sql }) => sql.includes('UPDATE quotes SET status'))
    const payload = update?.values?.[3] as { fields?: { 足金金价?: string; 报价数量?: string; 链接?: string[]; 半成品重量?: string } }
    assert.equal(payload?.fields?.足金金价, '780')
    assert.equal(payload?.fields?.报价数量, '2')
    assert.deepEqual(payload?.fields?.链接, ['https://example.com'])
    assert.equal(payload?.fields?.半成品重量, '1.2')
  } finally {
    restoreFetch()
  }
})

test('keeps local product images that still lack a Feishu token after pending is cleared', async () => {
  const restoreFetch = installFeishuFetch('rec-local-asset', {
    业务状态: '业务确认',
    产品图片: [{ file_token: 'old-token', name: 'old.png' }],
  })
  const calls: QueryCall[] = []
  const client = makeClient({
    id: 'quote-local-asset',
    version: 4,
    status: 'business_confirmation',
    sync_status: 'synced',
    payload: { fields: { 产品图片: [{ asset_id: 'new-asset', name: 'new.png' }], CAD图: [{ asset_id: 'cad-asset', name: 'cad.png' }] } },
    last_seen_revision: 8,
    has_return_history: false,
  }, calls)
  const pool = { connect: async () => client } as unknown as Pool

  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-local-asset', '9')
    const update = calls.find(({ sql }) => sql.includes('UPDATE quotes SET status'))
    const payload = update?.values?.[3] as { fields?: { 产品图片?: Array<{ asset_id?: string; file_token?: string }>; CAD图?: unknown[] } }
    assert.deepEqual(payload?.fields?.产品图片, [{ asset_id: 'new-asset', name: 'new.png' }])
    assert.deepEqual(payload?.fields?.CAD图, [{ asset_id: 'cad-asset', name: 'cad.png' }])
  } finally {
    restoreFetch()
  }
})

test('merges Feishu product images when local copies already have tokens', async () => {
  const restoreFetch = installFeishuFetch('rec-merge-images', {
    业务状态: '业务确认',
    产品图片: [{ file_token: 'new-token', name: 'new.png' }],
  })
  const calls: QueryCall[] = []
  const client = makeClient({
    id: 'quote-merge-images',
    version: 4,
    status: 'business_confirmation',
    sync_status: 'synced',
    payload: { fields: { 产品图片: [{ asset_id: 'local-1', file_token: 'old-token', name: 'old.png' }] } },
    last_seen_revision: 8,
    has_return_history: false,
  }, calls)
  const pool = { connect: async () => client } as unknown as Pool

  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-merge-images', '9')
    const update = calls.find(({ sql }) => sql.includes('UPDATE quotes SET status'))
    const payload = update?.values?.[3] as { fields?: { 产品图片?: Array<{ asset_id?: string; file_token?: string; name?: string }> } }
    assert.deepEqual(payload?.fields?.产品图片, [{ asset_id: 'local-1', name: 'new.png', file_token: 'new-token' }])
  } finally {
    restoreFetch()
  }
})

test('keeps local product images while a pending image update is still syncing', async () => {
  const restoreFetch = installFeishuFetch('rec-pending-images', {
    业务状态: '业务确认',
    产品图片: [{ file_token: 'old-token', name: 'old.png' }],
  })
  const calls: QueryCall[] = []
  const client = makeClient({
    id: 'quote-pending-images',
    version: 4,
    status: 'business_confirmation',
    sync_status: 'pending',
    payload: { fields: { 产品图片: [{ asset_id: 'new-asset', name: 'new.png' }] } },
    last_seen_revision: 8,
    has_return_history: false,
  }, calls)
  const pool = { connect: async () => client } as unknown as Pool

  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-pending-images', '9')
    const update = calls.find(({ sql }) => sql.includes('UPDATE quotes SET status'))
    const payload = update?.values?.[3] as { fields?: { 产品图片?: Array<{ asset_id?: string; file_token?: string }> } }
    assert.deepEqual(payload?.fields?.产品图片, [{ asset_id: 'new-asset', name: 'new.png' }])
  } finally {
    restoreFetch()
  }
})

test('does not downgrade 识别成功 to 识别中 after a product image write', async () => {
  const restoreFetch = installFeishuFetch('rec-keep-success', {
    业务状态: '业务确认',
    识别状态: '识别中',
    产品图片: [{ file_token: 'new-token' }],
  })
  const calls: QueryCall[] = []
  const client = makeClient({
    id: 'quote-keep-success',
    version: 5,
    status: 'business_confirmation',
    sync_status: 'synced',
    payload: {
      fields: {
        识别状态: '识别成功',
        识别结果: '{"items":[]}',
        识别完成时间: '2026-09-11T01:00:00.000Z',
        产品图片: [{ asset_id: 'local-1', file_token: 'new-token' }],
      },
    },
    last_seen_revision: 10,
    has_return_history: false,
  }, calls)
  const pool = { connect: async () => client } as unknown as Pool

  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-keep-success', '11')
    const update = calls.find(({ sql }) => sql.includes('UPDATE quotes SET status'))
    const payload = update?.values?.[3] as { fields?: { 识别状态?: string; 识别结果?: string } }
    assert.equal(payload?.fields?.识别状态, '识别成功')
    assert.equal(payload?.fields?.识别结果, '{"items":[]}')
  } finally {
    restoreFetch()
  }
})

test('keeps local 旧系统ID and 旧报价明细 when inbound Feishu fields omit them', async () => {
  const restoreFetch = installFeishuFetch('rec-keep-legacy', {
    业务状态: '报价审核',
    材质: '铜',
    款式: '耳钉',
    触发识别: true,
  })
  const calls: QueryCall[] = []
  const client = makeClient({
    id: 'quote-keep-legacy',
    version: 1,
    status: 'quote_review',
    sync_status: 'synced',
    payload: {
      fields: {
        材质: '铜',
        款式: '耳钉',
        旧系统ID: 'recOld1',
        旧报价明细: '{"items":[]}',
        触发识别: false,
      },
    },
    last_seen_revision: 1,
    has_return_history: false,
  }, calls)
  const pool = { connect: async () => client } as unknown as Pool

  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-keep-legacy', '2')
    const update = calls.find(({ sql }) => sql.includes('UPDATE quotes SET status'))
    const payload = update?.values?.[3] as { fields?: Record<string, unknown> }
    assert.equal(payload?.fields?.旧系统ID, 'recOld1')
    assert.equal(payload?.fields?.旧报价明细, '{"items":[]}')
    assert.equal(payload?.fields?.触发识别, true)
  } finally {
    restoreFetch()
  }
})

test('keeps local 识别结果 when inbound Feishu fields omit it', async () => {
  const recognition = JSON.stringify({ 规格: '长×宽：41*18.5mm', 品质要求: '高品质', 倒模重量: '5.56g' })
  const restoreFetch = installFeishuFetch('rec-copy-keep-recognition', {
    业务状态: '业务确认',
    材质: '铜',
    款式: '耳钉',
  })
  const calls: QueryCall[] = []
  const client = makeClient({
    id: 'quote-copy-keep-recognition',
    version: 1,
    status: 'business_confirmation',
    sync_status: 'synced',
    payload: {
      fields: {
        材质: '铜',
        款式: '耳钉',
        识别结果: recognition,
      },
    },
    last_seen_revision: 1,
    has_return_history: false,
  }, calls)
  const pool = { connect: async () => client } as unknown as Pool

  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-copy-keep-recognition', '2')
    const update = calls.find(({ sql }) => sql.includes('UPDATE quotes SET status'))
    const payload = update?.values?.[3] as { fields?: { 识别结果?: string } }
    assert.equal(payload?.fields?.识别结果, recognition)
  } finally {
    restoreFetch()
  }
})

test('keeps local K-gold plain-chain catalog fields and does not re-enable 触发识别', async () => {
  const snapshot = {
    businessId: 'KGSL-0001',
    sku: 'FC01-G-0.7-16',
    确认工费: 30,
    电镀费: 0,
    预估金重: 0.5,
    损耗: 1.03,
    '补口费/克': 5.4,
  }
  const recognition = JSON.stringify({ 倒模重量: '0.5' })
  const restoreFetch = installFeishuFetch('rec-keep-catalog', {
    业务状态: '业务确认',
    材质: '18K',
    款式: '素链-项链',
    触发识别: true,
    识别状态: '识别中',
  })
  const calls: QueryCall[] = []
  const client = makeClient({
    id: 'quote-keep-catalog',
    version: 1,
    status: 'business_confirmation',
    sync_status: 'synced',
    payload: {
      fields: {
        材质: '18K',
        款式: '素链-项链',
        SKU: 'FC01-G-0.7-16',
        触发识别: false,
        跳过确认工费: true,
        上架款K金素链: snapshot,
        倒模重量: '0.5',
        识别结果: recognition,
      },
    },
    last_seen_revision: 1,
    has_return_history: false,
  }, calls)
  const pool = { connect: async () => client } as unknown as Pool

  try {
    await syncQuoteFromFeishu(pool, config(), 'rec-keep-catalog', '2')
    const update = calls.find(({ sql }) => sql.includes('UPDATE quotes SET status'))
    const payload = update?.values?.[3] as { fields?: Record<string, unknown> }
    assert.equal(payload?.fields?.触发识别, false)
    assert.equal(payload?.fields?.跳过确认工费, true)
    assert.deepEqual(payload?.fields?.上架款K金素链, snapshot)
    assert.equal(payload?.fields?.倒模重量, '0.5')
    assert.equal(payload?.fields?.识别结果, recognition)
    assert.equal(payload?.fields?.识别状态, undefined)
  } finally {
    restoreFetch()
  }
})

test('refreshes a prefetched Feishu record under the record lock before applying', async () => {
  const restore = installFeishuFetch('rec-prefetched', {
    识别状态: '识别成功', 识别结果: '{"style":"手链"}', 材质: 'S925', 款式: '石位链-手链',
  })
  const calls: QueryCall[] = []
  const client = makeClient({
    id: 'quote-prefetched',
    version: 1,
    status: 'business_confirmation',
    sync_status: 'synced',
    payload: { fields: { 识别状态: '识别中', 识别开始时间: '2026-10-12T08:18:00.000Z' } },
    last_seen_revision: 1,
    has_return_history: false,
  }, calls)
  const pool = { connect: async () => client } as unknown as Pool
  try {
    const result = await applyQuoteRecordFromFeishu(pool, config(), {
      record_id: 'rec-prefetched',
      fields: { 识别状态: '识别成功', 识别结果: '{"style":"手链"}', 材质: 'S925', 款式: '石位链-手链' },
    })
    assert.equal(result.applied, true)
    const update = calls.find(({ sql }) => sql.includes('UPDATE quotes SET status'))
    const payload = update?.values?.[3] as { fields?: Record<string, unknown> }
    assert.equal(payload?.fields?.识别状态, '识别成功')
    assert.equal(payload?.fields?.识别结果, '{"style":"手链"}')
  } finally {
    restore()
  }
})

test('inbound recognition remains a fallback when no current weight exists', async t => {
  t.after(installFeishuFetch('rec-weight', { 业务状态: '报价审核', 识别结果: '{"倒模重量":"23.5g"}' }))
  const calls: QueryCall[] = []
  const client = makeClient({
    id: 'quote-weight', version: 2, status: 'quote_review', sync_status: 'synced',
    payload: { fields: {} }, last_seen_revision: 1,
  }, calls)
  await applyQuoteRecordFromFeishu({ connect: async () => client } as unknown as Pool, config(), {
    record_id: 'rec-weight', fields: { 业务状态: '报价审核', 识别结果: '{"倒模重量":"23.5g"}' },
  })
  const update = calls.find(({ sql }) => sql.includes('UPDATE quotes SET status'))
  const payload = update?.values?.[3] as { fields: Record<string, unknown> }
  assert.equal(payload.fields.倒模重量, undefined)
  assert.equal(payload.fields.识别结果, '{"倒模重量":"23.5g"}')
})

test('inbound updates preserve the locally edited weight, including an explicit clearing', async t => {
  t.after(installFeishuFetch('rec-weight', { 业务状态: '报价审核', 识别结果: '{"倒模重量":"20"}' }))
  for (const weight of ['23.5', '', '0']) {
    const calls: QueryCall[] = []
    const client = makeClient({
      id: 'quote-weight', version: 2, status: 'quote_review', sync_status: 'synced',
      payload: { fields: { 倒模重量: weight, 识别结果: '{"倒模重量":"20"}' } }, last_seen_revision: 1,
    }, calls)
    await applyQuoteRecordFromFeishu({ connect: async () => client } as unknown as Pool, config(), {
      record_id: 'rec-weight', fields: { 业务状态: '报价审核', 识别结果: '{"倒模重量":"20"}' },
    })
    const payload = calls.find(({ sql }) => sql.includes('UPDATE quotes SET status'))?.values?.[3] as { fields: Record<string, unknown> }
    assert.equal(payload.fields.倒模重量, weight)
  }
})
