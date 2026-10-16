import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { fillReferenceDataRecords, MAX_REFERENCE_FILL, validateReferenceFillRequest } from './reference-data-fill.js'
import { ReferenceDataError } from './reference-data.js'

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

test('rejects image, formula, empty, duplicate and oversized fills before writing', () => {
  const item = { id: '11111111-1111-4111-8111-111111111111', sourceVersion: 1 }
  assert.throws(
    () => validateReferenceFillRequest('珍珠费表', '图片', [item]),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_fill_column_invalid',
  )
  assert.throws(
    () => validateReferenceFillRequest('珍珠费表', '每颗单价', [item]),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_fill_column_invalid',
  )
  assert.throws(
    () => validateReferenceFillRequest('珍珠费表', '创建人', [item]),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_fill_column_invalid',
  )
  assert.throws(
    () => validateReferenceFillRequest('珍珠费表', '整条单价', [item]),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_fill_column_invalid',
  )
  assert.throws(
    () => validateReferenceFillRequest('珍珠费表', '商品名', []),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_fill_empty',
  )
  assert.throws(
    () => validateReferenceFillRequest('珍珠费表', '商品名', [item, item]),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_fill_invalid',
  )
  assert.throws(
    () => validateReferenceFillRequest('珍珠费表', '商品名', Array.from({ length: MAX_REFERENCE_FILL + 1 }, (_, index) => ({
      id: `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`,
      sourceVersion: 1,
    }))),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_fill_too_many',
  )
})

test('fills writable cells and keeps version conflicts as partial failures', async () => {
  const firstId = '11111111-1111-4111-8111-111111111111'
  const secondId = '22222222-2222-4222-8222-222222222222'
  const pool = mockPool(async (sql, params) => {
    if (sql.includes("jsonb_typeof(field.field_value) = 'array'")) return { rows: [] }
    if (sql.includes('SELECT id, category, business_id')) {
      const id = String(params?.[0])
      return {
        rows: [{
          id,
          category: '珍珠费表',
          business_id: id === firstId ? 'P-1' : 'P-2',
          feishu_record_id: null,
          source_version: id === firstId ? 2 : 4,
          sync_status: 'synced',
          last_sync_error: null,
          payload: { source: {}, fields: { 珍珠费ID: id === firstId ? 'P-1' : 'P-2', 单价: 8 } },
        }],
      }
    }
    if (sql.includes('UPDATE reference_records')) {
      return {
        rows: [{
          id: firstId,
          category: '珍珠费表',
          business_id: 'P-1',
          feishu_record_id: null,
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

  const result = await fillReferenceDataRecords(pool, {
    category: '珍珠费表',
    column: '商品名',
    value: '海水珠',
    items: [
      { id: firstId, sourceVersion: 2 },
      { id: secondId, sourceVersion: 2 },
    ],
    actor: { userId: 'user-1' },
  })
  assert.equal(result.records.length, 1)
  assert.equal(result.records[0]?.values.商品名, '海水珠')
  assert.deepEqual(result.failed, [{ id: secondId, error: 'reference_version_conflict' }])
})

test('batch fill route is registered before the record id PUT', () => {
  const routes = fs.readFileSync(new URL('./reference-data-routes.ts', import.meta.url), 'utf8')
  const batchIndex = routes.indexOf('/api/data/tables/:category/records/batch')
  const imagesIndex = routes.indexOf('/api/data/tables/:category/records/:id/images')
  assert.ok(batchIndex > 0)
  assert.ok(imagesIndex > batchIndex)
  assert.match(routes, /fillReferenceDataRecords/)
})
