import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { laborListStatusSql } from './contract-void-status.js'

async function moduleUnderTest() {
  assert.ok(fs.existsSync(new URL('./labor-list-export-query.ts', import.meta.url)), '全量导出应有独立、无分页的列表读取')
  return import('./labor-list-export-query.js')
}

const rows = Array.from({ length: 205 }, (_, index) => ({
  id: `labor-${index}`, production_quote_id: `production-${index}`, business_id: `GF${index}`,
  feishu_record_id: null, legacy_labor_id: null, fields: { SKU: `SKU-${index}`, 下单数量: index === 2 ? '0' : '1' },
  labor_status: ['报价处理', '老板审核', '审核通过', '退回报价', '退回跟单'][index % 5],
  list_supplier_notes: index === 2 ? '报价备注\n工费备注' : null,
  list_material: '银', list_style: '耳钉', created_at: '2026-11-11T01:02:03Z', updated_at: '2026-11-11T04:05:06Z',
}))

const approvedRows = rows.filter(row => row.labor_status === '审核通过')

function fixture(options: { count?: number; fail?: boolean; failPeople?: boolean; sourceRows?: typeof rows } = {}) {
  const calls: string[] = []
  let released = false
  const sourceRows = options.sourceRows ?? rows
  const client = {
    async query(sql: string) {
      calls.push(sql)
      if (sql.includes('COUNT(*)')) {
        const approvedCount = sourceRows.filter(row => row.labor_status === '审核通过').length
        return { rows: [{ total: String(options.count ?? approvedCount) }] }
      }
      if (sql.includes('AS list_supplier_notes')) {
        if (options.fail) throw new Error('database unavailable')
        return { rows: sourceRows.filter(row => row.labor_status === '审核通过') }
      }
      if (sql.includes('FROM users')) {
        if (options.failPeople) throw new Error('people unavailable')
        return { rows: [] }
      }
      if (sql.includes('CURRENT_TIMESTAMP')) return { rows: [{ exported_at: new Date('2026-11-11T08:00:00Z') }] }
      return { rows: [] }
    },
    release() { released = true },
  }
  return { pool: { connect: async () => client } as never, calls, isReleased: () => released }
}

test('full list export reads every approved record with list values in one read-only snapshot', async () => {
  const { loadLaborListExportRows } = await moduleUnderTest()
  const f = fixture()
  const result = await loadLaborListExportRows(f.pool, { roles: new Set(['labor_fee_reader']), unionId: 'on-reader' })
  assert.equal(result.records.length, 41)
  assert.deepEqual(new Set(result.records.map(record => record.laborStatus)), new Set(['审核通过']))
  assert.equal(result.records[0]?.quantity, '0')
  assert.equal(result.records[0]?.supplierNotes, '报价备注\n工费备注')
  assert.ok(f.calls.includes('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'))
  assert.ok(f.calls.includes('COMMIT'))
  const sql = f.calls.find(sql => sql.includes('AS list_supplier_notes'))!
  assert.match(sql, /pq\.deleted_at IS NULL AND l\.deleted_at IS NULL/)
  assert.match(sql, /ORDER BY \(l\.urgent_at IS NULL\) ASC, l\.urgent_at DESC, l\.updated_at DESC NULLS LAST, l\.id DESC/)
  const outerScope = sql.slice(sql.lastIndexOf('\n        WHERE'))
  const statusCondition = `(${laborListStatusSql}) = '审核通过'`
  assert.ok(outerScope.includes(statusCondition))
  assert.ok(f.calls.find(sql => sql.includes('COUNT(*)'))?.includes(statusCondition))
  assert.doesNotMatch(outerScope, /LIMIT|OFFSET|ANY\(\$1::text\[\]\)/)
  assert.ok(f.isReleased())
})

test('an approved row is exported when another status has the same SKU', async () => {
  const { loadLaborListExportRows } = await moduleUnderTest()
  const approved = {
    ...rows[2]!,
    fields: { SKU: 'GZB694-P-3-20CM' },
    final_price: '106.780',
  }
  const returned = {
    ...rows[4]!,
    fields: { SKU: 'GZB694-P-3-20CM' },
    final_price: null,
    labor_status: '退回跟单',
  }
  const f = fixture({ sourceRows: [approved, returned] as never })
  const result = await loadLaborListExportRows(f.pool, { roles: new Set(['labor_fee_reader']), unionId: 'on-reader' })

  assert.equal(result.records.length, 1)
  assert.equal(result.records[0]?.sku, 'GZB694-P-3-20CM')
  assert.equal(result.records[0]?.laborStatus, '审核通过')
  assert.equal(result.records[0]?.finalAmount, 106.78)
})

test('full export query rejects non-reader roles before acquiring a connection', async () => {
  const { loadLaborListExportRows } = await moduleUnderTest()
  for (const role of ['boss', 'quoter']) {
    const f = fixture()
    await assert.rejects(loadLaborListExportRows(f.pool, { roles: new Set([role]) as never, unionId: 'on-other' }), /labor_list_export_forbidden/)
    assert.equal(f.calls.length, 0)
  }
  const adminFixture = fixture()
  await loadLaborListExportRows(adminFixture.pool, { roles: new Set(['super_admin']) as never, unionId: 'on-admin' })
  assert.ok(adminFixture.isReleased())
})

test('failed list snapshot and mismatched count roll back and release, never return a partial export', async () => {
  const { loadLaborListExportRows } = await moduleUnderTest()
  for (const options of [{ fail: true }, { count: 206 }]) {
    const f = fixture(options)
    await assert.rejects(loadLaborListExportRows(f.pool, { roles: new Set(['labor_fee_reader']), unionId: 'on-reader' }))
    assert.ok(f.calls.includes('ROLLBACK'))
    assert.ok(!f.calls.includes('COMMIT'))
    assert.ok(f.isReleased())
  }
})

test('list export checks Excel row capacity before loading and returns explicit empty error', async () => {
  const { loadLaborListExportRows } = await moduleUnderTest()
  for (const [count, error] of [[0, /labor_list_export_empty/], [1_048_576, /labor_list_export_too_large/]] as const) {
    const f = fixture({ count })
    await assert.rejects(loadLaborListExportRows(f.pool, { roles: new Set(['labor_fee_reader']), unionId: 'on-reader' }), error)
    assert.ok(!f.calls.some(sql => sql.includes('AS list_supplier_notes')))
    assert.ok(f.isReleased())
  }
})

test('list-selected first image keeps exact local identity and Feishu context, with packaging fallback', async () => {
  const { loadLaborListExportRows } = await moduleUnderTest()
  const assetId = '11111111-1111-4111-8111-111111111111'
  const f = fixture({ sourceRows: [
    { ...approvedRows[0]!, fields: { SKU: 'local', 产品图: [{ asset_id: assetId, file_token: 'remote-old' }, { file_token: 'not-selected' }] } } as never,
    { ...approvedRows[1]!, fields: { 包装图: JSON.stringify([{ file_token: 'remote/escaped', extra: 'exact-context' }]) } } as never,
    { ...approvedRows[2]! },
  ] })
  const result = await loadLaborListExportRows(f.pool, { roles: new Set(['labor_fee_reader']), unionId: 'on-reader' })
  assert.deepEqual(result.imageRefs, [
    { assetId, fileToken: 'remote-old' },
    { fileToken: 'remote/escaped', extra: 'exact-context' },
    null,
  ])
  assert.ok(result.records[0]?.image?.endsWith(assetId))
  assert.ok(result.records[1]?.image?.endsWith('remote%2Fescaped'))
})

test('failing name resolution fails the export rather than substituting an identity as a business name', async () => {
  const { loadLaborListExportRows } = await moduleUnderTest()
  const f = fixture({ failPeople: true, sourceRows: [
    { ...approvedRows[0]!, quoter_union_id: 'on-reader', quoter_name: '只读用户' } as never,
  ] })
  await assert.rejects(loadLaborListExportRows(f.pool, { roles: new Set(['labor_fee_reader']), unionId: 'on-reader' }), /people unavailable/)
  assert.ok(f.calls.includes('ROLLBACK'))
  assert.ok(f.isReleased())
})

test('an inherited image uses its recorded sample only when the sample still has the selected image in the same field', async () => {
  const { loadLaborListExportRows } = await moduleUnderTest()
  const inherited = { file_token: 'sample-product', extra: 'copied-context' }
  const sample = {
    feishu_record_id: 'rec-sample', source_base_token: 'base-sample', source_table_id: 'tbl-sample',
    fields: { 产品图: [{ ...inherited, extra: 'sample-context' }] },
  }
  const target = { fields: { 产品图: [inherited] }, sample_image_source: sample }
  const f = fixture({ sourceRows: [
    { ...approvedRows[0]!, ...target },
    { ...approvedRows[1]!, ...target, sample_image_source: { ...sample, fields: { 包装图: [inherited] } } },
    { ...approvedRows[2]!, ...target, feishu_record_id: 'rec-own' },
    { ...approvedRows[3]!, ...target, sample_image_source: null },
  ] as never })
  const result = await loadLaborListExportRows(f.pool, { roles: new Set(['labor_fee_reader']), unionId: 'on-reader' })
  assert.deepEqual(result.imageRefs, [
    { fileToken: 'sample-product', extra: 'sample-context', source: {
      recordId: 'rec-sample', baseToken: 'base-sample', tableId: 'tbl-sample', fieldName: '产品图',
    } },
    { fileToken: 'sample-product', extra: 'copied-context' },
    { fileToken: 'sample-product', extra: 'copied-context', source: {
      recordId: 'rec-own', baseToken: undefined, tableId: undefined, fieldName: '产品图',
    } },
    { fileToken: 'sample-product', extra: 'copied-context' },
  ])
  const sql = f.calls.find(call => call.includes('AS sample_image_source'))!
  assert.match(sql, /sample\.id = aibj_sample_provenance_source_id\(pq\.payload\)/)
  assert.match(sql, /sample_labor\.id::text = pq\.payload #>> '\{source,design_sample_match,labor_id\}'/)
  assert.match(sql, /NOT \(COALESCE\(sample\.payload->>'testRecordOwnerUnionId'/)
})
