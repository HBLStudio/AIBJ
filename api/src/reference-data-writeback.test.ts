import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { writeReferenceRecordToFeishu } from './reference-data-writeback.js'

function connectedPool(pool: Pick<Pool, 'query'>): Pool {
  return { connect: async () => ({ ...pool, release: () => {} }) } as unknown as Pool
}

function testConfig() {
  return loadConfig({
    NODE_ENV: 'test',
    FEISHU_APP_ID: 'app-id',
    FEISHU_APP_SECRET: 'app-secret',
    FEISHU_QUOTE_BASE_TOKEN: 'base-token',
    FEISHU_QUOTE_TABLE_ID: 'quote-table',
  })
}

const TABLE_FIELDS: Record<string, Array<{ field_name: string; type: number }>> = {
  'tbl-pearl': [
    { field_name: '珍珠费ID', type: 1 },
    { field_name: '单价', type: 2 },
    { field_name: '每颗单价', type: 20 },
    { field_name: '图片', type: 17 },
  ],
  'tbl-stone': [
    { field_name: '石头ID', type: 1 },
    { field_name: '损耗', type: 2 },
    { field_name: '石头重量(ct)', type: 2 },
    { field_name: '单价(CNY)', type: 2 },
    { field_name: '规格', type: 1 },
    { field_name: '图片', type: 17 },
  ],
  'tbl-fee': [
    { field_name: '版费ID', type: 1 },
    { field_name: '款式', type: 1 },
    { field_name: '版费', type: 2 },
  ],
  'tbl-accessory': [
    { field_name: '配件ID', type: 1 },
    { field_name: '单位工费(CNY)', type: 2 },
    { field_name: '图片', type: 17 },
  ],
}

function fieldsResponse(url: string) {
  const tableId = Object.keys(TABLE_FIELDS).find((id) => url.includes(`/${id}/fields`))
  const items = tableId ? TABLE_FIELDS[tableId] : []
  return new Response(JSON.stringify({ code: 0, data: { items, has_more: false } }), { status: 200 })
}

test('creates a Feishu record then merges formula fields back locally', async () => {
  const originalFetch = globalThis.fetch
  const methods: string[] = []
  let createdFields: Record<string, unknown> | null = null
  globalThis.fetch = (async (input, init) => {
    const url = String(input)
    const method = typeof init?.method === 'string' ? init.method : 'GET'
    if (url.includes('/auth/v3/tenant_access_token/')) return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    if (method === 'GET' && url.includes('/fields')) return fieldsResponse(url)
    methods.push(method)
    if (method === 'POST' && url.includes('/records')) {
      createdFields = JSON.parse(String(init?.body ?? '{}')).fields as Record<string, unknown>
      return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'rec-new', fields: { 版费ID: 'BF-1', 版费: 10 } } } }), { status: 200 })
    }
    if (method === 'GET' && url.includes('/records/rec-new')) {
      return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'rec-new', fields: { 版费ID: 'BF-1', 版费: 10, 款式: '戒指' } } } }), { status: 200 })
    }
    throw new Error(`unexpected_feishu_request:${method}:${url}`)
  }) as typeof fetch

  const updates: Array<{ sql: string; params?: unknown[] }> = []
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      updates.push({ sql, params })
      if (sql.includes('SELECT id, category')) {
        return {
          rows: [{
            id: 'ref-1',
            category: '版费表',
            business_id: 'BF-1',
            feishu_record_id: null,
            source_version: 1,
            deleted_at: null,
            payload: { source: {}, fields: { 版费ID: 'BF-1', 版费: 10, 款式: '戒指' } },
          }],
        }
      }
      if (sql.includes('FROM feishu_tables')) return { rows: [{ table_id: 'tbl-fee' }] }
      return { rows: [], rowCount: 1 }
    },
  } as never

  try {
    await writeReferenceRecordToFeishu(connectedPool(pool), testConfig(), 'ref-1')
  } finally {
    globalThis.fetch = originalFetch
  }

  assert.deepEqual(methods, ['POST', 'GET'])
  assert.equal(createdFields?.['版费ID'], 'BF-1')
  assert.equal(createdFields?.['版费'], 10)
  const synced = updates.find((item) => item.sql.includes("sync_status = 'synced'"))
  assert.ok(synced)
  const payload = JSON.parse(String(synced?.params?.[3])) as { fields: Record<string, unknown> }
  assert.equal(payload.fields.版费, 10)
  assert.equal(payload.fields.款式, '戒指')
  assert.ok(updates.some((item) => item.sql.includes('feishu_record_id = COALESCE(feishu_record_id, $2)')))
})

test('marks 珍珠费表 rows synced without calling Feishu', async () => {
  const originalFetch = globalThis.fetch
  let fetchCalled = false
  globalThis.fetch = (async () => {
    fetchCalled = true
    throw new Error('unexpected_feishu_request')
  }) as typeof fetch

  const updates: Array<{ sql: string }> = []
  const pool = {
    query: async (sql: string) => {
      updates.push({ sql })
      if (sql.includes('SELECT id, category')) {
        return {
          rows: [{
            id: 'ref-pearl',
            category: '珍珠费表',
            business_id: 'ZZF-0156',
            feishu_record_id: 'recvuGHFGUqknY',
            source_version: 22,
            deleted_at: null,
            payload: { source: { table_id: 'tbl-pearl' }, fields: { 珍珠费ID: 'ZZF-0156', 单价: 46.8 } },
          }],
        }
      }
      return { rows: [], rowCount: 1 }
    },
  } as never

  try {
    await writeReferenceRecordToFeishu(connectedPool(pool), testConfig(), 'ref-pearl')
  } finally {
    globalThis.fetch = originalFetch
  }

  assert.equal(fetchCalled, false)
  assert.ok(updates.some((item) => item.sql.includes("sync_status = 'synced'")))
  assert.equal(updates.some((item) => item.sql.includes('FROM feishu_tables')), false)
})

test('updates Feishu with numeric JSON numbers when local leftovers are strings', async () => {
  const originalFetch = globalThis.fetch
  let updatedFields: Record<string, unknown> | null = null
  globalThis.fetch = (async (input, init) => {
    const url = String(input)
    const method = typeof init?.method === 'string' ? init.method : 'GET'
    if (url.includes('/auth/v3/tenant_access_token/')) return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    if (method === 'GET' && url.includes('/fields')) return fieldsResponse(url)
    if (method === 'PUT' && url.includes('/records/recvsCYPxudQwV')) {
      updatedFields = JSON.parse(String(init?.body ?? '{}')).fields as Record<string, unknown>
      return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'recvsCYPxudQwV', fields: updatedFields } } }), { status: 200 })
    }
    if (method === 'GET' && url.includes('/records/recvsCYPxudQwV')) {
      return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'recvsCYPxudQwV', fields: { 石头ID: 'ST-00657', 损耗: 1.1 } } } }), { status: 200 })
    }
    throw new Error(`unexpected_feishu_request:${method}:${url}`)
  }) as typeof fetch

  const pool = {
    query: async (sql: string) => {
      if (sql.includes('SELECT id, category')) {
        return {
          rows: [{
            id: 'e1d9792d-8ad4-4c9e-9b0b-0fec51d60f18',
            category: '石头表',
            business_id: 'ST-00657',
            feishu_record_id: 'recvsCYPxudQwV',
            source_version: 88,
            deleted_at: null,
            payload: {
              source: { table_id: 'tbl-stone' },
              fields: {
                石头ID: [{ text: 'ST-00657', type: 'text' }],
                损耗: '1.1',
                '石头重量(ct)': '0.46',
                '单价(CNY)': 4.5,
                规格: '5',
                图片: [{ asset_id: 'local-stone' }],
              },
            },
          }],
        }
      }
      return { rows: [], rowCount: 1 }
    },
  } as never

  try {
    await writeReferenceRecordToFeishu(connectedPool(pool), testConfig(), 'e1d9792d-8ad4-4c9e-9b0b-0fec51d60f18')
  } finally {
    globalThis.fetch = originalFetch
  }

  assert.equal(updatedFields?.['损耗'], 1.1)
  assert.equal(typeof updatedFields?.['损耗'], 'number')
  assert.equal(updatedFields?.['石头重量(ct)'], 0.46)
  assert.equal(typeof updatedFields?.['石头重量(ct)'], 'number')
  assert.equal(updatedFields?.['单价(CNY)'], 4.5)
  assert.equal(updatedFields?.['规格'], '5')
  assert.equal(updatedFields?.['石头ID'], 'ST-00657')
  assert.equal(updatedFields?.['图片'], undefined)
})

test('writeback never uploads reference images to Feishu', () => {
  const source = fs.readFileSync(new URL('./reference-data-writeback.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /uploadBitableImage/)
  assert.doesNotMatch(source, /referenceImageWriteFields/)
  assert.match(source, /writesReferenceToFeishu/)
  assert.match(source, /enqueueJob/)
  assert.match(source, /sameWriteSnapshot/)
  assert.doesNotMatch(source, /updated_at\s*=/)
  assert.doesNotMatch(source, /created_by_union_id/)
  assert.doesNotMatch(source, /updated_by_union_id/)
})

test('deletes the Feishu record for a locally soft-deleted row', async () => {
  const originalFetch = globalThis.fetch
  const methods: string[] = []
  globalThis.fetch = (async (input, init) => {
    const url = String(input)
    const method = typeof init?.method === 'string' ? init.method : 'GET'
    if (url.includes('/auth/v3/tenant_access_token/')) return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    methods.push(method)
    if (method === 'DELETE' && url.includes('/records/rec-old')) {
      assert.match(url, /[?&]user_id_type=union_id(?:&|$)/)
      return new Response(JSON.stringify({ code: 0, data: {} }), { status: 200 })
    }
    throw new Error(`unexpected_feishu_request:${method}:${url}`)
  }) as typeof fetch

  const pool = {
    query: async (sql: string) => {
      if (sql.includes('SELECT id, category')) {
        return {
          rows: [{
            id: 'ref-2',
            category: '版费表',
            business_id: 'BF-2',
            feishu_record_id: 'rec-old',
            source_version: 4,
            deleted_at: new Date(),
            payload: { source: { table_id: 'tbl-fee' }, fields: { 版费ID: 'BF-2' } },
          }],
        }
      }
      return { rows: [], rowCount: 1 }
    },
  } as never

  try {
    await writeReferenceRecordToFeishu(connectedPool(pool), testConfig(), 'ref-2')
  } finally {
    globalThis.fetch = originalFetch
  }
  assert.deepEqual(methods, ['DELETE'])
})

test('retries writing the business ID when Feishu GET returns an empty ID column', async () => {
  const originalFetch = globalThis.fetch
  const methods: string[] = []
  let idOnlyPut: Record<string, unknown> | null = null
  globalThis.fetch = (async (input, init) => {
    const url = String(input)
    const method = typeof init?.method === 'string' ? init.method : 'GET'
    if (url.includes('/auth/v3/tenant_access_token/')) return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    if (method === 'GET' && url.includes('/fields')) return fieldsResponse(url)
    methods.push(method)
    if (method === 'PUT' && url.includes('/records/rec-fee')) {
      const fields = JSON.parse(String(init?.body ?? '{}')).fields as Record<string, unknown>
      if (Object.keys(fields).length === 1 && fields.版费ID) {
        idOnlyPut = fields
        return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'rec-fee', fields } } }), { status: 200 })
      }
      return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'rec-fee', fields } } }), { status: 200 })
    }
    if (method === 'GET' && url.includes('/records/rec-fee')) {
      const fields = idOnlyPut ? { 版费ID: 'BF-0017', 款式: '发夹' } : { 款式: '发夹', 版费: 200 }
      return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'rec-fee', fields } } }), { status: 200 })
    }
    throw new Error(`unexpected_feishu_request:${method}:${url}`)
  }) as typeof fetch

  const updates: Array<{ sql: string; params?: unknown[] }> = []
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      updates.push({ sql, params })
      if (sql.includes('SELECT id, category')) {
        return {
          rows: [{
            id: 'ref-fee',
            category: '版费表',
            business_id: 'BF-0017',
            feishu_record_id: 'rec-fee',
            source_version: 2,
            deleted_at: null,
            payload: { source: { table_id: 'tbl-fee' }, fields: { 款式: '发夹', 版费: 200 } },
          }],
        }
      }
      return { rows: [], rowCount: 1 }
    },
  } as never

  try {
    await writeReferenceRecordToFeishu(connectedPool(pool), testConfig(), 'ref-fee')
  } finally {
    globalThis.fetch = originalFetch
  }

  assert.deepEqual(methods, ['PUT', 'GET', 'PUT', 'GET'])
  assert.equal(idOnlyPut?.['版费ID'], 'BF-0017')
  assert.ok(updates.some((item) => item.sql.includes("sync_status = 'synced'")))
})

test('does not mark synced when the Feishu ID column stays empty', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input, init) => {
    const url = String(input)
    const method = typeof init?.method === 'string' ? init.method : 'GET'
    if (url.includes('/auth/v3/tenant_access_token/')) return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    if (method === 'GET' && url.includes('/fields')) return fieldsResponse(url)
    if (method === 'PUT' || method === 'GET') {
      return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'rec-fee', fields: { 款式: '发夹' } } } }), { status: 200 })
    }
    throw new Error(`unexpected_feishu_request:${method}:${url}`)
  }) as typeof fetch

  const updates: Array<{ sql: string }> = []
  const pool = {
    query: async (sql: string) => {
      updates.push({ sql })
      if (sql.includes('SELECT id, category')) {
        return {
          rows: [{
            id: 'ref-fee',
            category: '版费表',
            business_id: 'BF-0017',
            feishu_record_id: 'rec-fee',
            source_version: 2,
            deleted_at: null,
            payload: { source: { table_id: 'tbl-fee' }, fields: { 版费ID: 'BF-0017', 款式: '发夹' } },
          }],
        }
      }
      return { rows: [], rowCount: 1 }
    },
  } as never

  try {
    await assert.rejects(
      () => writeReferenceRecordToFeishu(connectedPool(pool), testConfig(), 'ref-fee'),
      /feishu_reference_id_missing/,
    )
  } finally {
    globalThis.fetch = originalFetch
  }
  assert.equal(updates.some((item) => item.sql.includes("sync_status = 'synced'")), false)
  assert.ok(updates.some((item) => item.sql.includes('last_sync_error')))
})

test('marks local-only catalog rows synced without calling Feishu', async () => {
  const originalFetch = globalThis.fetch
  let fetchCalled = false
  globalThis.fetch = (async () => {
    fetchCalled = true
    throw new Error('unexpected_feishu_request')
  }) as typeof fetch

  const updates: Array<{ sql: string }> = []
  const pool = {
    query: async (sql: string) => {
      updates.push({ sql })
      if (sql.includes('SELECT id, category')) {
        return {
          rows: [{
            id: 'ref-catalog',
            category: '石头材质形状表',
            business_id: 'XZ-0001',
            feishu_record_id: null,
            source_version: 1,
            deleted_at: null,
            payload: { source: {}, fields: { 材质形状ID: 'XZ-0001', 石头材质: ['锆石'], 石头形状: ['圆形'] } },
          }],
        }
      }
      return { rows: [], rowCount: 1 }
    },
  } as never

  try {
    await writeReferenceRecordToFeishu(connectedPool(pool), testConfig(), 'ref-catalog')
  } finally {
    globalThis.fetch = originalFetch
  }

  assert.equal(fetchCalled, false)
  assert.ok(updates.some((item) => item.sql.includes("sync_status = 'synced'")))
  assert.equal(updates.some((item) => item.sql.includes('FROM feishu_tables')), false)
})

test('creates accessory records with 单位工费 as a JSON number', async () => {
  const originalFetch = globalThis.fetch
  let createdFields: Record<string, unknown> | null = null
  globalThis.fetch = (async (input, init) => {
    const url = String(input)
    const method = typeof init?.method === 'string' ? init.method : 'GET'
    if (url.includes('/auth/v3/tenant_access_token/')) return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    if (method === 'GET' && url.includes('/fields')) return fieldsResponse(url)
    if (method === 'POST' && url.includes('/records')) {
      createdFields = JSON.parse(String(init?.body ?? '{}')).fields as Record<string, unknown>
      return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'rec-acc', fields: createdFields } } }), { status: 200 })
    }
    if (method === 'GET' && url.includes('/records/rec-acc')) {
      return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'rec-acc', fields: createdFields } } }), { status: 200 })
    }
    throw new Error(`unexpected_feishu_request:${method}:${url}`)
  }) as typeof fetch

  const pool = {
    query: async (sql: string) => {
      if (sql.includes('SELECT id, category')) {
        return {
          rows: [{
            id: '2732ad91-3ea4-43c4-b39e-8c20e264603c',
            category: '配件表',
            business_id: 'PJ-S925-1953',
            feishu_record_id: null,
            source_version: 1,
            deleted_at: null,
            payload: {
              source: { table_id: 'tbl-accessory' },
              fields: { 配件ID: 'PJ-S925-1953', '单位工费(CNY)': 5.5 },
            },
          }],
        }
      }
      return { rows: [], rowCount: 1 }
    },
  } as never

  try {
    await writeReferenceRecordToFeishu(connectedPool(pool), testConfig(), '2732ad91-3ea4-43c4-b39e-8c20e264603c')
  } finally {
    globalThis.fetch = originalFetch
  }

  assert.equal(createdFields?.['单位工费(CNY)'], 5.5)
  assert.equal(typeof createdFields?.['单位工费(CNY)'], 'number')
  assert.equal(createdFields?.['配件ID'], 'PJ-S925-1953')
})

test('fails when Feishu field schema cannot be loaded', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input, init) => {
    const url = String(input)
    const method = typeof init?.method === 'string' ? init.method : 'GET'
    if (url.includes('/auth/v3/tenant_access_token/')) return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    if (method === 'GET' && url.includes('/fields')) {
      return new Response(JSON.stringify({ code: 0, data: { items: [], has_more: false } }), { status: 200 })
    }
    throw new Error(`unexpected_feishu_request:${method}:${url}`)
  }) as typeof fetch

  const updates: Array<{ sql: string; params?: unknown[] }> = []
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      updates.push({ sql, params })
      if (sql.includes('SELECT id, category')) {
        return {
          rows: [{
            id: 'ref-1',
            category: '版费表',
            business_id: 'BF-1',
            feishu_record_id: null,
            source_version: 1,
            deleted_at: null,
            payload: { source: { table_id: 'tbl-fee' }, fields: { 版费ID: 'BF-1', 版费: 10 } },
          }],
        }
      }
      return { rows: [], rowCount: 1 }
    },
  } as never

  try {
    await assert.rejects(
      () => writeReferenceRecordToFeishu(connectedPool(pool), testConfig(), 'ref-1'),
      /reference_field_schema_missing/,
    )
  } finally {
    globalThis.fetch = originalFetch
  }
  assert.equal(updates.some((item) => item.sql.includes("sync_status = 'synced'")), false)
  assert.ok(updates.some((item) => item.sql.includes('last_sync_error')))
  const errorUpdate = updates.find((item) => item.sql.includes('last_sync_error'))
  assert.equal(errorUpdate?.params?.length, 2)
})

function accessoryRow(sourceVersion: number, fields: Record<string, unknown>) {
  return {
    id: 'bb781c2b-ec6c-4fc5-8883-0001e9c4b51d',
    category: '配件表',
    business_id: 'PJ-S925-1964',
    feishu_record_id: sourceVersion === 1 ? null : 'recvvyhyJoYu1d',
    source_version: sourceVersion,
    deleted_at: null,
    payload: { source: { table_id: 'tbl-accessory' }, fields },
  }
}

test('marks the current version synced when only images change during writeback', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input, init) => {
    const url = String(input)
    const method = typeof init?.method === 'string' ? init.method : 'GET'
    if (url.includes('/auth/v3/tenant_access_token/')) return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    if (method === 'GET' && url.includes('/fields')) return fieldsResponse(url)
    if (method === 'POST' && url.includes('/records')) {
      return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'recvvyhyJoYu1d', fields: { 配件ID: 'PJ-S925-1964', '单位工费(CNY)': 0.5 } } } }), { status: 200 })
    }
    if (method === 'GET' && url.includes('/records/recvvyhyJoYu1d')) {
      return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'recvvyhyJoYu1d', fields: { 配件ID: 'PJ-S925-1964', '单位工费(CNY)': 0.5 } } } }), { status: 200 })
    }
    throw new Error(`unexpected_feishu_request:${method}:${url}`)
  }) as typeof fetch

  const v1Fields = { 配件ID: 'PJ-S925-1964', '单位工费(CNY)': 0.5 }
  const v2Fields = { ...v1Fields, 图片: [{ asset_id: 'img-1', name: 'a.png' }] }
  let selects = 0
  const updates: Array<{ sql: string; params?: unknown[] }> = []
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      updates.push({ sql, params })
      if (sql.includes('SELECT id, category')) {
        selects += 1
        return { rows: [selects === 1 ? accessoryRow(1, v1Fields) : accessoryRow(2, v2Fields)] }
      }
      return { rows: [], rowCount: 1 }
    },
  } as never

  try {
    await writeReferenceRecordToFeishu(connectedPool(pool), testConfig(), 'bb781c2b-ec6c-4fc5-8883-0001e9c4b51d')
  } finally {
    globalThis.fetch = originalFetch
  }

  const synced = updates.find((item) => item.sql.includes("sync_status = 'synced'"))
  assert.ok(synced)
  assert.equal(synced?.params?.[1], 2)
  const payload = JSON.parse(String(synced?.params?.[3])) as { source: { table_id: string }; fields: Record<string, unknown> }
  assert.deepEqual(payload.fields.图片, [{ asset_id: 'img-1', name: 'a.png' }])
  assert.equal(payload.source.table_id, 'tbl-accessory')
  assert.equal(updates.some((item) => item.sql.includes('INSERT INTO jobs')), false)
})

test('requeues writeback when writable fields change during Feishu write', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input, init) => {
    const url = String(input)
    const method = typeof init?.method === 'string' ? init.method : 'GET'
    if (url.includes('/auth/v3/tenant_access_token/')) return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    if (method === 'GET' && url.includes('/fields')) return fieldsResponse(url)
    if (method === 'POST' && url.includes('/records')) {
      return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'recvvyhyJoYu1d', fields: { 配件ID: 'PJ-S925-1964', '单位工费(CNY)': 0.5 } } } }), { status: 200 })
    }
    if (method === 'GET' && url.includes('/records/recvvyhyJoYu1d')) {
      return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'recvvyhyJoYu1d', fields: { 配件ID: 'PJ-S925-1964', '单位工费(CNY)': 0.5 } } } }), { status: 200 })
    }
    throw new Error(`unexpected_feishu_request:${method}:${url}`)
  }) as typeof fetch

  const v1Fields = { 配件ID: 'PJ-S925-1964', '单位工费(CNY)': 0.5 }
  const v2Fields = { 配件ID: 'PJ-S925-1964', '单位工费(CNY)': 0.6 }
  let selects = 0
  const updates: Array<{ sql: string; params?: unknown[] }> = []
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      updates.push({ sql, params })
      if (sql.includes('SELECT id, category')) {
        selects += 1
        return { rows: [selects === 1 ? accessoryRow(1, v1Fields) : accessoryRow(2, v2Fields)] }
      }
      return { rows: [], rowCount: 1 }
    },
  } as never

  try {
    await writeReferenceRecordToFeishu(connectedPool(pool), testConfig(), 'bb781c2b-ec6c-4fc5-8883-0001e9c4b51d')
  } finally {
    globalThis.fetch = originalFetch
  }

  assert.equal(updates.some((item) => item.sql.includes("sync_status = 'synced'")), false)
  const followUp = updates.find((item) => item.sql.includes('INSERT INTO jobs'))
  assert.equal(followUp?.params?.[1], 'feishu.reference.write')
  assert.equal((followUp?.params?.[0] as { referenceId?: string })?.referenceId, 'bb781c2b-ec6c-4fc5-8883-0001e9c4b51d')
})
