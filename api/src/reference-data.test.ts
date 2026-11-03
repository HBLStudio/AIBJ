import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { DATA_WORKSPACE_DUPLICATE_COLUMN, DATA_WORKSPACE_DUPLICATE_MARK } from '../../shared/data-workspace-duplicate.js'
import { createReferenceDataRecord, deleteReferenceDataRecord, listReferenceDataRecords, listReferenceDuplicateIds, ReferenceDataError, updateReferenceDataRecord } from './reference-data.js'

function mockPool(queryImpl: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number }>) {
  const query = async (sql: string, params?: unknown[]) => queryImpl(sql, params)
  return {
    query,
    connect: async () => ({
      query,
      release: () => undefined,
    }),
  }
}

test('create allocates a Feishu-style id and does not write 珍珠费表 back to Feishu', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = mockPool(async (sql, params) => {
    queries.push({ sql, params })
    if (sql.includes('AS max_auto')) return { rows: [{ max_auto: 7 }] }
    if (sql.includes('SELECT 1 FROM reference_records')) return { rows: [], rowCount: 0 }
    if (sql.includes('INSERT INTO reference_records')) {
      return {
        rows: [{
          id: '11111111-1111-4111-8111-111111111111',
          category: '珍珠费表',
          business_id: params?.[1],
          feishu_record_id: null,
          source_version: 1,
          sync_status: params?.[4],
          last_sync_error: null,
          payload: params?.[2] ? JSON.parse(String(params[2])) : { source: {}, fields: {} },
        }],
      }
    }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-1' }] }
    return { rows: [], rowCount: 1 }
  }) as never

  const created = await createReferenceDataRecord(pool, {
    category: '珍珠费表',
    fields: { 珍珠费ID: 'P-1', 单价: '10' },
    actor: { userId: 'user-1', actingAsRole: 'quoter' },
  })
  assert.equal(created.businessId, 'ZZF-0008')
  assert.equal(created.values.珍珠费ID, 'ZZF-0008')
  assert.equal(created.values.自动编号, '8')
  assert.equal(created.syncStatus, 'synced')
  assert.ok(queries.some((item) => item.sql.includes('pg_advisory_xact_lock')))
  assert.equal(queries.some((item) => item.sql.includes("VALUES ('feishu.reference.write'")), false)
  assert.equal(queries.some((item) => item.sql.includes('INSERT INTO jobs')), false)
})

test('create allocates a Feishu-style id and enqueues a feishu write for other fee tables', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = mockPool(async (sql, params) => {
    queries.push({ sql, params })
    if (sql.includes('AS max_auto')) return { rows: [{ max_auto: 1 }] }
    if (sql.includes('SELECT 1 FROM reference_records')) return { rows: [], rowCount: 0 }
    if (sql.includes('INSERT INTO reference_records')) {
      return {
        rows: [{
          id: '11111111-1111-4111-8111-111111111112',
          category: '其他费表',
          business_id: params?.[1],
          feishu_record_id: null,
          source_version: 1,
          sync_status: params?.[4],
          last_sync_error: null,
          payload: params?.[2] ? JSON.parse(String(params[2])) : { source: {}, fields: {} },
        }],
      }
    }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-1' }] }
    return { rows: [], rowCount: 1 }
  }) as never

  const created = await createReferenceDataRecord(pool, {
    category: '其他费表',
    fields: { 其他费ID: 'Q-1', '单价(CNY)': '10' },
    actor: { userId: 'user-1', actingAsRole: 'quoter' },
  })
  assert.equal(created.businessId, 'QTF-0002')
  assert.equal(created.syncStatus, 'pending')
  assert.ok(queries.some((item) => item.sql.includes("VALUES ('feishu.reference.write'")))
  assert.ok(queries.some((item) => item.sql.includes('INSERT INTO jobs')))
})

test('create requires metal material before numbering chain records', async () => {
  const pool = mockPool(async () => ({ rows: [], rowCount: 1 })) as never
  await assert.rejects(
    createReferenceDataRecord(pool, { category: '链条表', fields: { 链条名称: '十字链' }, actor: { userId: 'user-1' } }),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_material_required',
  )
})

test('update keeps single-select values as string arrays', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = mockPool(async (sql, params) => {
    queries.push({ sql, params })
    if (sql.includes('jsonb_typeof(field.field_value) = \'array\'')) {
      return { rows: [{ field_key: '商品名' }] }
    }
    if (sql.includes('SELECT id, category, business_id')) {
      return {
        rows: [{
          id: '11111111-1111-4111-8111-111111111111',
          category: '珍珠费表',
          business_id: 'P-1',
          feishu_record_id: 'rec-1',
          source_version: 2,
          sync_status: 'synced',
          last_sync_error: null,
          payload: { source: {}, fields: { 珍珠费ID: 'P-1', 商品名: ['测试珍珠'] } },
        }],
      }
    }
    if (sql.includes('UPDATE reference_records')) {
      return {
        rows: [{
          id: '11111111-1111-4111-8111-111111111111',
          category: '珍珠费表',
          business_id: 'P-1',
          feishu_record_id: 'rec-1',
          source_version: 3,
          sync_status: 'pending',
          last_sync_error: null,
          payload: params?.[2] ? JSON.parse(String(params[2])) : { source: {}, fields: {} },
        }],
        rowCount: 1,
      }
    }
    return { rows: [], rowCount: 1 }
  }) as never

  const updated = await updateReferenceDataRecord(pool, {
    category: '珍珠费表',
    id: '11111111-1111-4111-8111-111111111111',
    fields: { 商品名: '海水珠' },
    sourceVersion: 2,
    actor: { userId: 'user-1' },
  })
  assert.equal(updated.values.商品名, '海水珠')
  const payloadQuery = queries.find((item) => item.sql.includes('UPDATE reference_records') && item.sql.includes('payload'))
  const payload = JSON.parse(String(payloadQuery?.params?.[2])) as { fields: Record<string, unknown> }
  assert.deepEqual(payload.fields.商品名, ['海水珠'])
})

test('clears a supplier purchaser while preserving the supplier and queuing Feishu writeback', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = mockPool(async (sql, params) => {
    queries.push({ sql, params })
    if (sql.includes('SELECT id, category, business_id')) {
      return { rows: [{
        id: '11111111-1111-4111-8111-111111111119',
        category: '供应商花名册',
        business_id: '15',
        feishu_record_id: 'rec-supplier',
        source_version: 3,
        sync_status: 'synced',
        last_sync_error: null,
        payload: { source: { table_id: 'tbl-supplier' }, fields: {
          序号: '15',
          供应商名称: '银唯美',
          采购员: 'on_old_purchaser',
          供应商类型: ['现货款'],
          ID: 'legacy-id',
        } },
      }] }
    }
    if (sql.includes('UPDATE reference_records') && sql.includes('payload')) {
      return { rows: [{
        id: '11111111-1111-4111-8111-111111111119',
        category: '供应商花名册',
        business_id: '15',
        feishu_record_id: 'rec-supplier',
        source_version: 4,
        sync_status: 'pending',
        last_sync_error: null,
        payload: JSON.parse(String(params?.[2])),
      }], rowCount: 1 }
    }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-supplier-clear' }] }
    return { rows: [], rowCount: 1 }
  }) as never
  const updated = await updateReferenceDataRecord(pool, {
    category: '供应商花名册',
    id: '11111111-1111-4111-8111-111111111119',
    fields: { 采购员: '' },
    sourceVersion: 3,
    actor: { userId: 'user-1', unionId: 'on_admin' },
  })
  assert.equal(updated.values.供应商名称, '银唯美')
  assert.equal(updated.values.采购员, '')
  const payloadQuery = queries.find((item) => item.sql.includes('UPDATE reference_records') && item.sql.includes('payload'))
  const fields = (JSON.parse(String(payloadQuery?.params?.[2])) as { fields: Record<string, unknown> }).fields
    assert.deepEqual(fields, { 供应商名称: '银唯美', 采购员: null, 序号: '15', 货期: '20' })
    assert.equal(queries.some((item) => item.sql.includes("BTRIM(COALESCE(payload #>> '{fields,供应商名称}'")), false, 'buyer changes on imported duplicate names remain editable')
  assert.ok(queries.some((item) => item.sql.includes('INSERT INTO audit_logs')))
  assert.ok(queries.some((item) => item.sql.includes('INSERT INTO outbox_messages')))
  assert.ok(queries.some((item) => item.sql.includes('INSERT INTO jobs')))
})

test('public records expose image ids for Feishu tokens', async () => {
  const pool = mockPool(async (sql) => {
    if (sql.includes('count(*)')) return { rows: [{ total: 1 }] }
    if (sql.includes('ORDER BY updated_at')) return { rows: [{ payload: { fields: { 珍珠费ID: 'P-1', 图片: [] } } }] }
    return {
      rows: [{
        id: '11111111-1111-4111-8111-111111111111',
        category: '珍珠费表',
        business_id: 'P-1',
        feishu_record_id: 'rec-1',
        source_version: 1,
        sync_status: 'synced',
        last_sync_error: null,
        payload: { fields: { 珍珠费ID: 'P-1', 图片: [{ name: 'pearl.png', file_token: 'tok-1' }] } },
      }],
    }
  }) as never
  const result = await listReferenceDataRecords(pool, '珍珠费表', { page: 1, pageSize: 20 })
  assert.deepEqual(result.records[0]?.images, [{
    id: 'token:tok-1',
    label: '图片',
    name: 'pearl.png',
    url: '/api/reference-records/%E7%8F%8D%E7%8F%A0%E8%B4%B9%E8%A1%A8/P-1/images/tok-1',
  }])
})

test('update rejects stale versions before writing', async () => {
  const pool = mockPool(async (sql) => {
    if (sql.includes('SELECT id, category, business_id')) {
      return {
        rows: [{
          id: '11111111-1111-4111-8111-111111111111',
          category: '珍珠费表',
          business_id: 'P-1',
          feishu_record_id: 'rec-1',
          source_version: 3,
          sync_status: 'synced',
          last_sync_error: null,
          payload: { source: {}, fields: { 珍珠费ID: 'P-1', 单价: 10 } },
        }],
      }
    }
    return { rows: [], rowCount: 1 }
  }) as never

  await assert.rejects(
    updateReferenceDataRecord(pool, {
      category: '珍珠费表',
      id: '11111111-1111-4111-8111-111111111111',
      fields: { 单价: '12' },
      sourceVersion: 2,
      actor: { userId: 'user-1' },
    }),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_version_conflict',
  )
})

test('delete soft-deletes, writes an audit record and queues Feishu synchronization atomically', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = mockPool(async (sql, params) => {
    queries.push({ sql, params })
    if (sql.includes('SELECT id, payload')) {
      return {
        rows: [{
          id: '11111111-1111-4111-8111-111111111113',
          payload: { source: { table_id: 'tbl-reference' }, fields: { 其他费ID: 'QTF-0001' } },
        }],
      }
    }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-delete-1' }] }
    return { rows: [], rowCount: 1 }
  }) as never

  const result = await deleteReferenceDataRecord(pool, {
    category: '其他费表',
    id: '11111111-1111-4111-8111-111111111113',
    actor: { userId: 'user-1', unionId: 'union-1', actingAsRole: 'quoter' },
  })

  assert.deepEqual(result, { id: '11111111-1111-4111-8111-111111111113', deleted: true })
  assert.ok(queries.some((item) => item.sql === 'BEGIN'))
  assert.ok(queries.some((item) => item.sql.includes('UPDATE reference_records') && item.sql.includes('deleted_at = now()')))
  assert.ok(queries.some((item) => item.sql.includes('INSERT INTO audit_logs')))
  assert.ok(queries.some((item) => item.sql.includes('INSERT INTO outbox_messages')))
  assert.ok(queries.some((item) => item.sql.includes('INSERT INTO jobs')))
  assert.ok(queries.some((item) => item.sql === 'COMMIT'))
  assert.equal(queries.some((item) => /DELETE FROM reference_records/i.test(item.sql)), false)
})

test('list applies field filter, numeric sort and pending sync status', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = mockPool(async (sql, params) => {
    queries.push({ sql, params })
    if (sql.includes('count(*)')) return { rows: [{ total: 1 }] }
    if (sql.includes('ORDER BY updated_at')) return { rows: [{ payload: { fields: { 珍珠费ID: 'P-1', 商品名: '测试珍珠', 单价: 10 } } }] }
    return {
      rows: [{
        id: '11111111-1111-4111-8111-111111111111',
        category: '珍珠费表',
        business_id: 'P-1',
        feishu_record_id: 'rec-1',
        source_version: 1,
        sync_status: 'pending',
        last_sync_error: null,
        payload: { fields: { 珍珠费ID: 'P-1', 商品名: '测试珍珠', 单价: 10 } },
      }],
    }
  }) as never

  const result = await listReferenceDataRecords(pool, '珍珠费表', {
    page: 1,
    pageSize: 20,
    search: 'P-1',
    filterField: '商品名',
    filterValue: '珍珠',
    columnFilters: [{ field: '商品名', values: ['测试珍珠'] }],
    sortField: '单价',
    sortDirection: 'desc',
    syncStatus: 'pending',
  })
  assert.equal(result.total, 1)
  assert.equal(result.hasMore, false)
  assert.equal(result.records[0]?.businessId, 'P-1')
  assert.ok(result.columns.includes('珍珠费ID'))
  assert.ok(result.columns.includes('图片'))
  const listQuery = queries.find((item) => item.sql.includes('LIMIT') && item.sql.includes('OFFSET'))
  assert.ok(listQuery)
  assert.match(listQuery.sql, /sync_status = 'pending'/)
  assert.match(listQuery.sql, /DESC/)
  const listParams = (listQuery.params ?? []).flatMap((item) => Array.isArray(item) ? item : [item])
  assert.ok(listParams.includes('商品名'))
  assert.ok(listParams.includes('%珍珠%'))
  assert.ok(listParams.includes('单价'))
  assert.ok(listParams.includes('%P-1%'))
  const optionQuery = queries.find((item) => item.sql.includes('ANY($2::text[])') && item.sql.includes('ILIKE'))
  assert.ok(optionQuery)
  assert.match(optionQuery.sql, /ILIKE \$3\b/)
  assert.doesNotMatch(optionQuery.sql, /ILIKE \$2\b/)
  assert.equal(optionQuery.params?.[2], '%P-1%')
})

test('list orders by group field then user sort so pages stay contiguous', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = mockPool(async (sql, params) => {
    queries.push({ sql, params })
    if (sql.includes('count(*)')) return { rows: [{ total: 1 }] }
    if (sql.includes('ORDER BY updated_at')) return { rows: [{ payload: { fields: { 珍珠费ID: 'P-1', 商品名: '测试珍珠', 单价: 10 } } }] }
    return {
      rows: [{
        id: '11111111-1111-4111-8111-111111111111',
        category: '珍珠费表',
        business_id: 'P-1',
        feishu_record_id: 'rec-1',
        source_version: 1,
        sync_status: 'synced',
        last_sync_error: null,
        payload: { fields: { 珍珠费ID: 'P-1', 商品名: '测试珍珠', 单价: 10 } },
      }],
    }
  }) as never

  await listReferenceDataRecords(pool, '珍珠费表', {
    page: 1,
    pageSize: 20,
    groupField: '商品名',
    sortField: '单价',
    sortDirection: 'desc',
  })
  const grouped = queries.find((item) => item.sql.includes('LIMIT') && item.sql.includes('OFFSET'))
  assert.match(grouped?.sql ?? '', /ORDER BY NULLIF\(payload->'fields'->>\$\d+, ''\) ASC NULLS LAST, CASE WHEN/)
  assert.ok(grouped?.params?.includes('商品名'))
  assert.ok(grouped?.params?.includes('单价'))

  queries.length = 0
  await listReferenceDataRecords(pool, '珍珠费表', {
    page: 1,
    pageSize: 20,
    groupField: '图片',
    sortField: '单价',
    sortDirection: 'desc',
  })
  const imageGroup = queries.find((item) => item.sql.includes('LIMIT') && item.sql.includes('OFFSET'))
  assert.match(imageGroup?.sql ?? '', /ORDER BY CASE WHEN/)
  assert.equal(imageGroup?.params?.includes('图片'), false)

  queries.length = 0
  await listReferenceDataRecords(pool, '珍珠费表', {
    page: 1,
    pageSize: 20,
    groupField: '商品名',
    sortField: '商品名',
    sortDirection: 'desc',
  })
  const sameField = queries.find((item) => item.sql.includes('LIMIT') && item.sql.includes('OFFSET'))
  assert.match(sameField?.sql ?? '', /ORDER BY NULLIF\(payload->'fields'->>\$\d+, ''\) DESC NULLS LAST, business_id/)
  assert.equal(sameField?.params?.filter((item) => item === '商品名').length, 1)
})

test('list orders duplicate key fields ahead of user sort and skips the manual group field', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = mockPool(async (sql, params) => {
    queries.push({ sql, params })
    if (sql.includes('count(*)')) return { rows: [{ total: 1 }] }
    return { rows: [] }
  }) as never

  await listReferenceDataRecords(pool, '珍珠费表', {
    page: 1,
    pageSize: 20,
    groupField: '整条单价',
    duplicateKeyFields: ['商品名', '颜色'],
    sortField: '单价',
    sortDirection: 'desc',
  })
  const listed = queries.find((item) => item.sql.includes('LIMIT') && item.sql.includes('OFFSET'))
  const order = listed?.sql.slice(listed.sql.indexOf('ORDER BY')) ?? ''
  assert.match(order, /ORDER BY NULLIF\(payload->'fields'->>\$2, ''\) ASC NULLS LAST, NULLIF\(payload->'fields'->>\$3, ''\) ASC NULLS LAST,/)
  assert.doesNotMatch(order, /整条单价/)
  assert.deepEqual(
    (listed?.params ?? []).filter((item) => item === '商品名' || item === '颜色' || item === '单价' || item === '整条单价'),
    ['商品名', '颜色', '单价'],
  )

  queries.length = 0
  await listReferenceDataRecords(pool, '珍珠费表', {
    page: 1,
    pageSize: 20,
    groupField: '整条单价',
    duplicateKeyFields: ['商品名', '颜色'],
    sortField: '商品名',
    sortDirection: 'desc',
  })
  const sortedKey = queries.find((item) => item.sql.includes('LIMIT') && item.sql.includes('OFFSET'))
  const sortedOrder = sortedKey?.sql.slice(sortedKey.sql.indexOf('ORDER BY')) ?? ''
  assert.match(sortedOrder, /ORDER BY NULLIF\(payload->'fields'->>\$2, ''\) ASC NULLS LAST, NULLIF\(payload->'fields'->>\$3, ''\) DESC NULLS LAST, business_id/)
  assert.deepEqual(
    (sortedKey?.params ?? []).filter((item) => item === '商品名' || item === '颜色' || item === '整条单价'),
    ['颜色', '商品名'],
  )
})

test('list marks duplicate rows from whole-table key combinations', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = mockPool(async (sql, params) => {
    queries.push({ sql, params })
    if (sql.includes('count(*)::int AS total')) return { rows: [{ total: 2 }] }
    if (sql.includes('ORDER BY updated_at')) return { rows: [{ payload: { fields: { 珍珠费ID: 'P-1', 商品名: '同名' } } }] }
    return {
      rows: [{
        id: '11111111-1111-4111-8111-111111111111',
        category: '珍珠费表',
        business_id: 'P-1',
        feishu_record_id: 'rec-1',
        source_version: 1,
        sync_status: 'synced',
        last_sync_error: null,
        payload: { fields: { 珍珠费ID: 'P-1', 商品名: '同名' } },
        duplicate_mark: sql.includes('duplicate_keys') ? DATA_WORKSPACE_DUPLICATE_MARK : '',
      }, {
        id: '22222222-2222-4222-8222-222222222222',
        category: '珍珠费表',
        business_id: 'P-2',
        feishu_record_id: 'rec-2',
        source_version: 1,
        sync_status: 'synced',
        last_sync_error: null,
        payload: { fields: { 珍珠费ID: 'P-2', 商品名: '其他' } },
        duplicate_mark: '',
      }],
    }
  }) as never

  const result = await listReferenceDataRecords(pool, '珍珠费表', {
    page: 1,
    pageSize: 20,
    duplicateKeyFields: ['商品名'],
  })
  const listQuery = queries.find((item) => item.sql.includes('LIMIT') && item.sql.includes('OFFSET'))
  assert.match(listQuery?.sql ?? '', /WITH duplicate_keys AS/)
  assert.match(listQuery?.sql ?? '', /duplicate_mark/)
  assert.equal(result.records[0]?.values[DATA_WORKSPACE_DUPLICATE_COLUMN], DATA_WORKSPACE_DUPLICATE_MARK)
  assert.equal(result.records[1]?.values[DATA_WORKSPACE_DUPLICATE_COLUMN], '')
  assert.ok(result.columns.includes(DATA_WORKSPACE_DUPLICATE_COLUMN))
  assert.equal(result.columns.indexOf(DATA_WORKSPACE_DUPLICATE_COLUMN), result.columns.indexOf('珍珠费ID') + 1)

  queries.length = 0
  const unmarked = await listReferenceDataRecords(pool, '珍珠费表', { page: 1, pageSize: 20 })
  const plainList = queries.find((item) => item.sql.includes('LIMIT') && item.sql.includes('OFFSET'))
  assert.doesNotMatch(plainList?.sql ?? '', /WITH duplicate_keys/)
  assert.equal(unmarked.records[0]?.values[DATA_WORKSPACE_DUPLICATE_COLUMN], '')

  queries.length = 0
  await listReferenceDataRecords(pool, '珍珠费表', {
    page: 1,
    pageSize: 20,
    sortField: DATA_WORKSPACE_DUPLICATE_COLUMN,
    sortDirection: 'desc',
    duplicateKeyFields: ['商品名'],
  })
  const markedSort = queries.find((item) => item.sql.includes('LIMIT') && item.sql.includes('OFFSET'))
  assert.match(markedSort?.sql ?? '', /ORDER BY NULLIF\(payload->'fields'->>\$2, ''\) ASC NULLS LAST, dk\.dup_key IS NOT NULL DESC NULLS LAST/)

  queries.length = 0
  await listReferenceDataRecords(pool, '珍珠费表', {
    page: 1,
    pageSize: 20,
    sortField: DATA_WORKSPACE_DUPLICATE_COLUMN,
    sortDirection: 'desc',
  })
  const unmarkedSort = queries.find((item) => item.sql.includes('LIMIT') && item.sql.includes('OFFSET'))
  assert.match(unmarkedSort?.sql ?? '', /ORDER BY FALSE DESC NULLS LAST/)
})

test('lists duplicate record ids for the selected key fields', async () => {
  const queries: Array<{ sql: string }> = []
  const pool = mockPool(async (sql) => {
    queries.push({ sql })
    return { rows: [{ id: '11111111-1111-4111-8111-111111111111' }] }
  }) as never
  const marked = await listReferenceDuplicateIds(pool, '珍珠费表', ['商品名'])
  assert.deepEqual(marked.ids, ['11111111-1111-4111-8111-111111111111'])
  assert.match(queries[0]?.sql ?? '', /WITH duplicate_keys AS/)
  const empty = await listReferenceDuplicateIds(pool, '珍珠费表', [])
  assert.deepEqual(empty.ids, [])
})

test('list rejects unknown tables before querying', async () => {
  const pool = mockPool(async () => ({ rows: [] })) as never
  await assert.rejects(
    listReferenceDataRecords(pool, '不存在的表'),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_table_unknown',
  )
})

test('create and update record local audit fields without writing them into payload', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = mockPool(async (sql, params) => {
    queries.push({ sql, params })
    if (sql.includes('AS max_auto')) return { rows: [{ max_auto: 0 }] }
    if (sql.includes('SELECT 1 FROM reference_records')) return { rows: [], rowCount: 0 }
    if (sql.includes('INSERT INTO reference_records')) {
      return {
        rows: [{
          id: '11111111-1111-4111-8111-111111111111',
          category: '版费表',
          business_id: params?.[1],
          feishu_record_id: null,
          source_version: 1,
          sync_status: 'pending',
          last_sync_error: null,
          payload: params?.[2] ? JSON.parse(String(params[2])) : { source: {}, fields: {} },
          created_at: '2026-09-15T04:00:00.000Z',
          created_by_union_id: params?.[3],
          updated_at: '2026-09-15T04:00:00.000Z',
          updated_by_union_id: params?.[3],
        }],
      }
    }
    if (sql.includes('FROM users')) {
      return { rows: [{ feishu_union_id: 'on_quoter', name: '报价员甲' }] }
    }
    if (sql.includes('UPDATE reference_records') && sql.includes('payload')) {
      return {
        rows: [{
          id: '11111111-1111-4111-8111-111111111111',
          category: '版费表',
          business_id: 'BF-0001',
          feishu_record_id: null,
          source_version: 2,
          sync_status: 'pending',
          last_sync_error: null,
          payload: params?.[2] ? JSON.parse(String(params[2])) : { source: {}, fields: {} },
          created_at: '2026-09-15T04:00:00.000Z',
          created_by_union_id: 'on_quoter',
          updated_at: '2026-09-15T05:00:00.000Z',
          updated_by_union_id: params?.[3],
        }],
        rowCount: 1,
      }
    }
    if (sql.includes('SELECT') && sql.includes('FROM reference_records') && sql.includes('FOR UPDATE')) {
      return {
        rows: [{
          id: '11111111-1111-4111-8111-111111111111',
          category: '版费表',
          business_id: 'BF-0001',
          feishu_record_id: null,
          source_version: 1,
          sync_status: 'pending',
          last_sync_error: null,
          payload: { source: {}, fields: { 版费ID: 'BF-0001', 款式: '发夹' } },
          created_at: '2026-09-15T04:00:00.000Z',
          created_by_union_id: 'on_quoter',
          updated_at: '2026-09-15T04:00:00.000Z',
          updated_by_union_id: 'on_quoter',
        }],
      }
    }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-1' }] }
    return { rows: [], rowCount: 1 }
  }) as never

  const created = await createReferenceDataRecord(pool, {
    category: '版费表',
    fields: { 款式: '发夹' },
    actor: { userId: 'user-1', unionId: 'on_quoter' },
  })
  assert.equal(created.values.创建人, '报价员甲')
  assert.equal(created.values.最后修改人, '报价员甲')
  assert.match(created.values.创建时间, /^2026-09-15 /)
  const insert = queries.find((item) => item.sql.includes('INSERT INTO reference_records'))
  assert.equal(insert?.params?.[3], 'on_quoter')
  const createdPayload = JSON.parse(String(insert?.params?.[2])) as { fields: Record<string, unknown> }
  assert.equal(createdPayload.fields.创建人, undefined)

  const updated = await updateReferenceDataRecord(pool, {
    category: '版费表',
    id: '11111111-1111-4111-8111-111111111111',
    fields: { 规格: '测试' },
    sourceVersion: 1,
    actor: { userId: 'user-2', unionId: 'on_admin' },
  })
  const updateQuery = queries.find((item) => item.sql.includes('UPDATE reference_records') && item.sql.includes('updated_by_union_id'))
  assert.equal(updateQuery?.params?.[3], 'on_admin')
  assert.match(updateQuery?.sql ?? '', /updated_at = now\(\)/)
  assert.doesNotMatch(updateQuery?.sql ?? '', /created_by_union_id =/)
  assert.equal(updated.values.创建人, '报价员甲')
  const updatedPayload = JSON.parse(String(updateQuery?.params?.[2])) as { fields: Record<string, unknown> }
  assert.equal(updatedPayload.fields.最后修改人, undefined)
})

test('list always appends audit columns and sorts by created time without touching payload', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = mockPool(async (sql, params) => {
    queries.push({ sql, params })
    if (sql.includes('count(*)')) return { rows: [{ total: 1 }] }
    if (sql.includes('ORDER BY updated_at')) return { rows: [{ payload: { fields: { 版费ID: 'BF-0001', 款式: '发夹' } } }] }
    if (sql.includes('FROM users')) return { rows: [{ feishu_union_id: 'on_quoter', name: '报价员甲' }] }
    return {
      rows: [{
        id: '11111111-1111-4111-8111-111111111111',
        category: '版费表',
        business_id: 'BF-0001',
        feishu_record_id: null,
        source_version: 1,
        sync_status: 'synced',
        last_sync_error: null,
        payload: { fields: { 版费ID: 'BF-0001', 款式: '发夹' } },
        created_at: '2026-09-15T04:00:00.000Z',
        created_by_union_id: 'on_quoter',
        updated_at: '2026-09-15T05:00:00.000Z',
        updated_by_union_id: 'on_quoter',
      }],
    }
  }) as never

  const result = await listReferenceDataRecords(pool, '版费表', { page: 1, pageSize: 20, sortField: '创建时间', sortDirection: 'desc' })
  assert.deepEqual(result.columns.slice(-4), ['创建人', '创建时间', '最后修改人', '最后修改时间'])
  assert.equal(result.columns.includes('图片'), false)
  assert.equal(result.records[0]?.values.创建人, '报价员甲')
  assert.equal(result.records[0]?.values.款式, '发夹')
  const listQuery = queries.find((item) => item.sql.includes('LIMIT') && item.sql.includes('OFFSET'))
  assert.match(listQuery?.sql ?? '', /ORDER BY created_at DESC/)
})

test('chain workspace columns use 实物图片 and do not invent 图片', async () => {
  const pool = mockPool(async (sql) => {
    if (sql.includes('count(*)')) return { rows: [{ total: 1 }] }
    if (sql.includes('ORDER BY updated_at')) return { rows: [{ payload: { fields: { 链条ID: 'LT-S925-0001', 金属材质: 'S925', 链条名称: '车花子母链' } } }] }
    return {
      rows: [{
        id: '11111111-1111-4111-8111-111111111111',
        category: '链条表',
        business_id: 'LT-S925-0001',
        feishu_record_id: 'rec-1',
        source_version: 1,
        sync_status: 'synced',
        last_sync_error: null,
        payload: { fields: { 链条ID: 'LT-S925-0001', 金属材质: 'S925', 链条名称: '车花子母链' } },
      }],
    }
  }) as never
  const result = await listReferenceDataRecords(pool, '链条表', { page: 1, pageSize: 20 })
  assert.equal(result.columns.includes('图片'), false)
  assert.equal(result.columns.includes('实物图片'), true)
  assert.ok(result.columns.includes('金属材质'))
})

test('data workspace routes register CRUD under /api/data', () => {
  const routes = fs.readFileSync(new URL('./reference-data-routes.ts', import.meta.url), 'utf8')
  const app = fs.readFileSync(new URL('./app.ts', import.meta.url), 'utf8')
  const worker = fs.readFileSync(new URL('../../worker/src/job-handlers.ts', import.meta.url), 'utf8')
  assert.match(app, /registerReferenceDataRoutes/)
  assert.match(routes, /\/api\/data\/tables/)
  assert.match(routes, /\/images/)
  assert.match(routes, /columnFilters/)
  assert.match(routes, /groupField/)
  assert.match(routes, /duplicateKeyFields/)
  assert.match(routes, /duplicate-marks/)
  assert.match(routes, /requireDataTableAccess/)
  assert.match(worker, /feishu\.reference\.write/)
  assert.match(worker, /writeReferenceRecordToFeishu/)
})

test('catalog create stays local-only and requires a unique material-shape pair', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = mockPool(async (sql, params) => {
    queries.push({ sql, params })
    if (sql.includes('AS max_auto')) return { rows: [{ max_auto: 0 }] }
    if (sql.includes('SELECT 1 FROM reference_records')) return { rows: [], rowCount: 0 }
    if (sql.includes('石头材质,0')) return { rows: [] }
    if (sql.includes('INSERT INTO reference_records')) {
      return {
        rows: [{
          id: '22222222-2222-4222-8222-222222222222',
          category: '石头材质形状表',
          business_id: params?.[1],
          feishu_record_id: null,
          source_version: 1,
          sync_status: params?.[4],
          last_sync_error: null,
          payload: params?.[2] ? JSON.parse(String(params[2])) : { source: {}, fields: {} },
        }],
      }
    }
    return { rows: [], rowCount: 1 }
  }) as never

  const created = await createReferenceDataRecord(pool, {
    category: '石头材质形状表',
    fields: { 石头材质: '锆石', 石头形状: '圆形' },
    actor: { userId: 'user-1' },
  })
  assert.equal(created.businessId, 'XZ-0001')
  assert.equal(created.values.材质形状ID, 'XZ-0001')
  assert.equal(created.syncStatus, 'synced')
  assert.equal(queries.some((item) => item.sql.includes("VALUES ('feishu.reference.write'")), false)
  assert.equal(queries.some((item) => item.sql.includes('INSERT INTO jobs')), false)

  await assert.rejects(
    createReferenceDataRecord(pool, {
      category: '石头材质形状表',
      fields: { 石头材质: '锆石' },
      actor: { userId: 'user-1' },
    }),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_shape_pair_required',
  )
})

test('catalog create rejects a duplicate material-shape pair', async () => {
  const pool = mockPool(async (sql) => {
    if (sql.includes('AS max_auto')) return { rows: [{ max_auto: 3 }] }
    if (sql.includes('SELECT 1 FROM reference_records')) return { rows: [], rowCount: 0 }
    if (sql.includes('石头材质,0')) {
      return { rows: [{ business_id: 'XZ-0001', payload: { fields: { 石头材质: ['锆石'], 石头形状: ['圆形'] } } }] }
    }
    return { rows: [], rowCount: 1 }
  }) as never
  await assert.rejects(
    createReferenceDataRecord(pool, {
      category: '石头材质形状表',
      fields: { 石头材质: '锆石', 石头形状: '圆形' },
      actor: { userId: 'user-1' },
    }),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_shape_pair_duplicate',
  )
})

test('lists stones with catalog images when the row has no custom images', async () => {
  const pool = mockPool(async (sql, params) => {
    if (params?.[0] === '石头材质形状表') {
      return {
        rows: [{
          business_id: 'XZ-0001',
          payload: { fields: { 石头材质: ['锆石'], 石头形状: ['圆形'], 图片: [{ asset_id: 'generic-1', name: 'round.png' }] } },
        }],
      }
    }
    if (sql.includes('count(*)')) return { rows: [{ total: 1 }] }
    if (sql.includes('ORDER BY updated_at')) {
      return { rows: [{ payload: { fields: { 石头ID: 'ST-00001', 石头材质: ['锆石'], 石头形状: ['圆形'], 图片: [] } } }] }
    }
    return {
      rows: [{
        id: '11111111-1111-4111-8111-111111111111',
        category: '石头表',
        business_id: 'ST-00001',
        feishu_record_id: 'rec-1',
        source_version: 1,
        sync_status: 'synced',
        last_sync_error: null,
        payload: { fields: { 石头ID: 'ST-00001', 石头材质: ['锆石'], 石头形状: ['圆形'], 图片: [] } },
      }],
    }
  }) as never
  const result = await listReferenceDataRecords(pool, '石头表', { page: 1, pageSize: 20 })
  assert.deepEqual(result.records[0]?.images, [{
    id: 'asset:generic-1',
    label: '图片',
    name: 'round.png',
    url: '/api/reference-records/%E7%9F%B3%E5%A4%B4%E6%9D%90%E8%B4%A8%E5%BD%A2%E7%8A%B6%E8%A1%A8/XZ-0001/images/generic-1',
  }])
})

test('lists stone specification dimensions as derived numeric columns', async () => {
  const pool = mockPool(async (sql) => {
    if (sql.includes('count(*)')) return { rows: [{ total: 1 }] }
    if (sql.includes('ORDER BY updated_at')) return { rows: [{ payload: { fields: { 石头ID: 'ST-1', 石头规格: '1.5*3' } } }] }
    return { rows: [{ id: '11111111-1111-4111-8111-111111111111', category: '石头表', business_id: 'ST-1', feishu_record_id: null, source_version: 1, sync_status: 'synced', last_sync_error: null, payload: { fields: { 石头ID: 'ST-1', 石头规格: '1.5*3' } } }] }
  }) as never
  const result = await listReferenceDataRecords(pool, '石头表', { page: 1, pageSize: 20 })
  assert.equal(result.records[0]?.values.石头规格长, '1.5')
  assert.equal(result.records[0]?.values.石头规格宽, '3')
  assert.equal(result.records[0]?.values.石头规格高, '')
  assert.deepEqual(result.columns.slice(0, 8), ['石头ID', '重复判断', '石头材质', '石头形状', '石头规格', '石头规格长', '石头规格宽', '石头规格高'])
})
