import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { syncReferenceFromEvent } from './reference-sync.js'

function config() {
  return loadConfig({
    NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791',
    FEISHU_APP_ID: 'app-id', FEISHU_APP_SECRET: 'app-secret',
    FEISHU_QUOTE_BASE_TOKEN: 'base-token', FEISHU_QUOTE_TABLE_ID: 'quote-table',
  })
}

test('loads and upserts only the changed reference record', async () => {
  const originalFetch = globalThis.fetch
  const requests: string[] = []
  globalThis.fetch = (async (input) => {
    const url = String(input)
    requests.push(url)
    if (url.includes('/auth/v3/tenant_access_token/')) return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    return new Response(JSON.stringify({
      code: 0,
      data: { record: { record_id: 'rec-chain', fields: { 链条ID: 'chain-1', 链条名称: 'O字链' } } },
    }), { status: 200 })
  }) as typeof fetch

  const poolQueries: Array<{ sql: string; params?: unknown[] }> = []
  const clientQueries: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      clientQueries.push({ sql, params })
      return { rowCount: 1, rows: [] }
    },
    release: () => undefined,
  }
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      poolQueries.push({ sql, params })
      return { rows: [{ table_name: '链条表' }] }
    },
    connect: async () => client,
  } as never

  try {
    const result = await syncReferenceFromEvent(pool, config(), {
      tableId: 'reference-table', recordId: 'rec-chain', revision: '201', action: 'changed',
    })
    assert.deepEqual(result, { category: '链条表', businessId: 'chain-1', deleted: false })
    assert.equal(requests.length, 2)
    assert.match(requests[1]!, /\/bitable\/v1\/apps\/base-token\/tables\/reference-table\/records\/rec-chain/)
    assert.match(requests[1]!, /[?&]user_id_type=union_id(?:&|$)/)
    assert.equal(requests.some((url) => url.includes('/records/search') || /\/records(?:\?|$)/.test(url)), false)
    const upsert = clientQueries.find((query) => query.sql.includes('INSERT INTO reference_records'))
    assert.deepEqual(upsert?.params, ['链条表', 'chain-1', 'rec-chain', 201, {
      source: { table_id: 'reference-table', revision: 201 }, fields: { 链条ID: 'chain-1', 链条名称: 'O字链' },
    }])
    assert.equal(poolQueries.length, 1)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('uses a locally monotonic revision when a changed event omits the Feishu revision', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input) => {
    const url = String(input)
    if (url.includes('/auth/v3/tenant_access_token/')) return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    return new Response(JSON.stringify({
      code: 0,
      data: { record: { record_id: 'rec-chain', fields: { 链条ID: 'chain-1', 链条名称: 'O字链' } } },
    }), { status: 200 })
  }) as typeof fetch

  const clientQueries: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      clientQueries.push({ sql, params })
      if (sql.includes('SELECT source_revision FROM feishu_tables')) return { rows: [{ source_revision: 200 }] }
      if (sql.includes('SELECT source_version FROM reference_records')) return { rows: [{ source_version: 199 }] }
      return { rowCount: 1, rows: [] }
    },
    release: () => undefined,
  }
  const pool = {
    query: async () => ({ rows: [{ table_name: '链条表' }] }),
    connect: async () => client,
  } as never

  try {
    const result = await syncReferenceFromEvent(pool, config(), {
      tableId: 'reference-table', recordId: 'rec-chain', action: 'changed',
    })
    assert.deepEqual(result, { category: '链条表', businessId: 'chain-1', deleted: false })
    const upsert = clientQueries.find((query) => query.sql.includes('INSERT INTO reference_records'))
    assert.equal(upsert?.params?.[3], 201)
    assert.ok(clientQueries.some((query) => query.sql.includes('SELECT source_revision FROM feishu_tables') && query.sql.includes('FOR UPDATE')))
    assert.ok(clientQueries.some((query) => query.sql.includes('SELECT source_version FROM reference_records') && query.sql.includes('FOR UPDATE')))
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('marks a deleted reference record locally without reading the table', async () => {
  const originalFetch = globalThis.fetch
  let fetchCalls = 0
  globalThis.fetch = (async () => {
    fetchCalls += 1
    throw new Error('deleted_reference_must_not_fetch')
  }) as typeof fetch
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params })
      if (sql.includes('SELECT table_name')) return { rows: [{ table_name: '链条表' }] }
      return { rowCount: 1, rows: [] }
    },
  } as never

  try {
    const result = await syncReferenceFromEvent(pool, config(), {
      tableId: 'reference-table', recordId: 'rec-chain', revision: '202', action: 'deleted',
    })
    assert.deepEqual(result, { category: '链条表', deleted: true })
    assert.equal(fetchCalls, 0)
    const deleted = queries.find((query) => /UPDATE reference_records\s+SET deleted_at/.test(query.sql))
    assert.ok(deleted)
    assert.match(deleted.sql, /sync_status IS DISTINCT FROM 'pending'/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('pending local edits keep writable fields when inbound sync arrives', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input) => {
    const url = String(input)
    if (url.includes('/auth/v3/tenant_access_token/')) return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    return new Response(JSON.stringify({
      code: 0,
      data: { record: { record_id: 'rec-chain', fields: { 链条ID: 'chain-1', 链条名称: '飞书名', 汇总: 9 } } },
    }), { status: 200 })
  }) as typeof fetch

  const clientQueries: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      clientQueries.push({ sql, params })
      if (sql.includes('SELECT business_id, payload, sync_status, deleted_at')) {
        return {
          rows: [{
            business_id: 'chain-1',
            payload: { fields: { 链条ID: 'chain-1', 链条名称: '本地改名' } },
            sync_status: 'pending',
            deleted_at: null,
            source_version: 209,
          }],
        }
      }
      return { rowCount: 1, rows: [] }
    },
    release: () => undefined,
  }
  const pool = {
    query: async () => ({ rows: [{ table_name: '链条表' }] }),
    connect: async () => client,
  } as never

  try {
    await syncReferenceFromEvent(pool, config(), {
      tableId: 'reference-table', recordId: 'rec-chain', revision: '210', action: 'changed',
    })
  } finally {
    globalThis.fetch = originalFetch
  }

  const upsert = clientQueries.find((query) => query.sql.includes('INSERT INTO reference_records'))
  assert.deepEqual(upsert?.params?.[4], {
    source: { table_id: 'reference-table', revision: 210 },
    fields: { 链条ID: 'chain-1', 链条名称: '本地改名', 汇总: 9 },
  })
})

test('does not resurrect a pending local delete from an inbound change', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input) => {
    const url = String(input)
    if (url.includes('/auth/v3/tenant_access_token/')) return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    return new Response(JSON.stringify({
      code: 0,
      data: { record: { record_id: 'rec-chain', fields: { 链条ID: 'chain-1' } } },
    }), { status: 200 })
  }) as typeof fetch

  const clientQueries: Array<{ sql: string }> = []
  const client = {
    query: async (sql: string) => {
      clientQueries.push({ sql })
      if (sql.includes('SELECT business_id, payload, sync_status, deleted_at')) {
        return { rows: [{ business_id: 'chain-1', payload: {}, sync_status: 'pending', deleted_at: new Date('2026-09-14T00:00:00.000Z'), source_version: 210 }] }
      }
      return { rowCount: 1, rows: [] }
    },
    release: () => undefined,
  }
  const pool = {
    query: async () => ({ rows: [{ table_name: '链条表' }] }),
    connect: async () => client,
  } as never

  try {
    const result = await syncReferenceFromEvent(pool, config(), {
      tableId: 'reference-table', recordId: 'rec-chain', revision: '211', action: 'changed',
    })
    assert.deepEqual(result, { category: '链条表', businessId: 'chain-1', deleted: false })
  } finally {
    globalThis.fetch = originalFetch
  }
  assert.equal(clientQueries.some((query) => query.sql.includes('INSERT INTO reference_records')), false)
})

test('rejects a revisionless deletion rather than applying a potentially stale event', async () => {
  const pool = {
    query: async () => ({ rows: [{ table_name: '链条表' }] }),
  } as never

  await assert.rejects(
    syncReferenceFromEvent(pool, config(), {
      tableId: 'reference-table', recordId: 'rec-chain', action: 'deleted',
    }),
    /reference_sync_revision_missing_for_delete/,
  )
})

test('syncs supplier roster union IDs and refreshes dependent quotes without writing back', async () => {
  const originalFetch = globalThis.fetch
  const requests: string[] = []
  globalThis.fetch = (async (input) => {
    const url = String(input)
    requests.push(url)
    if (url.includes('/auth/v3/tenant_access_token/')) return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    return new Response(JSON.stringify({
      code: 0,
      data: { record: { record_id: 'rec-supplier', fields: { 供应商名称: '供应商甲', 采购员: [{ id: 'on_purchaser', name: '采购员甲' }] } } },
    }), { status: 200 })
  }) as typeof fetch

  const poolQueries: Array<{ sql: string; params?: unknown[] }> = []
  const clientQueries: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      clientQueries.push({ sql, params })
      if (sql.includes('SELECT business_id, payload, sync_status, deleted_at')) {
        return { rows: [{ business_id: '15', payload: { fields: { 序号: '15', 供应商名称: '供应商甲', 采购员: 'on_purchaser' } }, sync_status: 'synced', deleted_at: null, source_version: 7 }] }
      }
      return { rowCount: 1, rows: [] }
    },
    release: () => undefined,
  }
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      poolQueries.push({ sql, params })
      return { rows: [{ table_name: '供应商花名册' }], rowCount: 1 }
    },
    connect: async () => client,
  } as never

  try {
    const result = await syncReferenceFromEvent(pool, loadConfig({
      NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791',
      FEISHU_APP_ID: 'app-id', FEISHU_APP_SECRET: 'app-secret',
      FEISHU_SUPPLIER_ROSTER_BASE_TOKEN: 'supplier-base', FEISHU_SUPPLIER_ROSTER_TABLE_ID: 'supplier-table',
      FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'supplier-base', FEISHU_NEW_QUOTE_TABLE_ID: 'new-quote-table',
    }), { tableId: 'supplier-table', recordId: 'rec-supplier', revision: '208', action: 'changed' })
    assert.deepEqual(result, { category: '供应商花名册', businessId: '15', deleted: false })
    assert.match(requests[1]!, /\/bitable\/v1\/apps\/supplier-base\/tables\/supplier-table\/records\/rec-supplier/)
    assert.match(requests[1]!, /[?&]user_id_type=union_id(?:&|$)/)
    const upsert = clientQueries.find((query) => query.sql.includes('INSERT INTO reference_records'))
    assert.deepEqual(upsert?.params?.[4], {
      source: { table_id: 'supplier-table', revision: 208 },
      fields: { 供应商名称: '供应商甲', 采购员: 'on_purchaser', 序号: '15' },
    })
    assert.equal(poolQueries[0]?.params?.[0], 'supplier-base')
    const refreshes = clientQueries.filter((query) => query.sql.includes('INSERT INTO jobs'))
    assert.equal(refreshes.length, 2, 'roster changes must refresh dependent formulas after recomputation')
    assert.ok(refreshes.every((query) => query.sql.includes('production_quotes')))
    assert.equal(clientQueries.some((query) => query.sql.includes('outbox_messages')), false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('a Feishu supplier deletion removes a pending local row as requested', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params })
      if (sql.includes('SELECT table_name')) return { rows: [{ table_name: '供应商花名册' }] }
      return { rows: [{ payload: { fields: { 供应商名称: '供应商甲' } } }], rowCount: 1 }
    },
    connect: async () => ({
      query: async (sql: string, params?: unknown[]) => {
        queries.push({ sql, params })
        return { rows: [{ payload: { fields: { 供应商名称: '供应商甲' } } }], rowCount: 1 }
      }, release: () => undefined,
    }),
  } as never
  const config = loadConfig({
    NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791',
    FEISHU_SUPPLIER_ROSTER_BASE_TOKEN: 'supplier-base', FEISHU_SUPPLIER_ROSTER_TABLE_ID: 'supplier-table',
    FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'supplier-base', FEISHU_NEW_QUOTE_TABLE_ID: 'new-quote-table',
  })
  const result = await syncReferenceFromEvent(pool, config, {
    tableId: 'supplier-table', recordId: 'rec-deleted', revision: '209', action: 'deleted',
  })
  assert.deepEqual(result, { category: '供应商花名册', deleted: true })
  const deletion = queries.find((query) => /UPDATE reference_records\s+SET deleted_at/.test(query.sql))
  assert.ok(deletion)
  assert.doesNotMatch(deletion.sql, /sync_status IS DISTINCT FROM 'pending'/)
  assert.equal(queries.filter((query) => query.sql.includes('INSERT INTO jobs')).length, 2)
  assert.equal(queries.at(-1)?.sql, 'COMMIT')
})

test('full roster reads clear old purchasers while preserving a pending local assignment', async () => {
  const originalFetch = globalThis.fetch
  let remoteFields: Record<string, unknown> = {}
  let pending = false
  let stored: unknown
  globalThis.fetch = (async (input) => {
    if (String(input).includes('/auth/v3/tenant_access_token/')) {
      return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }))
    }
    return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'rec-supplier', fields: remoteFields } } }))
  }) as typeof fetch
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      if (sql.includes('SELECT business_id, payload, sync_status, deleted_at')) {
        return { rows: [{ business_id: '15', payload: { fields: {
          序号: '15', 供应商名称: '测试', 采购员: 'on_old', 货期: 18,
        } }, sync_status: pending ? 'pending' : 'synced', deleted_at: null, source_version: 1 }] }
      }
      if (sql.includes('INSERT INTO reference_records')) stored = params?.[4]
      return { rows: [], rowCount: 1 }
    },
    release: () => undefined,
  }
  const pool = {
    query: async () => ({ rows: [{ table_name: '供应商花名册' }] }),
    connect: async () => client,
  } as never
  const supplierConfig = loadConfig({
    NODE_ENV: 'test', FEISHU_APP_ID: 'app-id', FEISHU_APP_SECRET: 'app-secret',
    FEISHU_SUPPLIER_ROSTER_BASE_TOKEN: 'supplier-base', FEISHU_SUPPLIER_ROSTER_TABLE_ID: 'supplier-table',
  })
  try {
    for (pending of [false, true]) {
      for (const value of [undefined, null, '', []]) {
        remoteFields = { 供应商名称: '测试', ...(value === undefined ? {} : { 采购员: value }) }
        await syncReferenceFromEvent(pool, supplierConfig, {
          tableId: 'supplier-table', recordId: 'rec-supplier', revision: '2', action: 'changed',
        })
        assert.deepEqual(stored, {
          source: { table_id: 'supplier-table', revision: 2 },
          fields: { 序号: '15', 供应商名称: '测试', 采购员: pending ? 'on_old' : '', 货期: 18 },
        })
      }
    }
  } finally {
    globalThis.fetch = originalFetch
  }
})
