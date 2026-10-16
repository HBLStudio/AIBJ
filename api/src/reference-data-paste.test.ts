import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { MAX_REFERENCE_PASTE, pasteReferenceDataRecords, validateReferencePasteRequest } from './reference-data-paste.js'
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

const item = {
  id: '11111111-1111-4111-8111-111111111111',
  sourceVersion: 1,
  fields: { 商品名: '海水珠' },
}

test('rejects image, formula, empty, duplicate and oversized pastes before writing', () => {
  assert.doesNotThrow(() => validateReferencePasteRequest('珍珠费表', [{
    ...item,
    fields: { 商品名: '海水珠' },
  }]))
  assert.throws(
    () => validateReferencePasteRequest('不存在的表', [item]),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_table_unknown',
  )
  assert.throws(
    () => validateReferencePasteRequest('珍珠费表', [{ ...item, fields: { 图片: 'x' } }]),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_paste_column_invalid',
  )
  assert.throws(
    () => validateReferencePasteRequest('珍珠费表', [{ ...item, fields: { 每颗单价: '1' } }]),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_paste_column_invalid',
  )
  assert.throws(
    () => validateReferencePasteRequest('珍珠费表', [{ ...item, fields: { 创建人: '甲' } }]),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_paste_column_invalid',
  )
  assert.throws(
    () => validateReferencePasteRequest('珍珠费表', [{ ...item, fields: { 整条单价: '12' } }]),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_paste_column_invalid',
  )
  assert.throws(
    () => validateReferencePasteRequest('珍珠费表', [{ ...item, fields: { 整条粒数: '不是数字' } }]),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_fields_invalid',
  )
  assert.throws(
    () => validateReferencePasteRequest('珍珠费表', []),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_paste_empty',
  )
  assert.throws(
    () => validateReferencePasteRequest('珍珠费表', [{ ...item, fields: {} }]),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_paste_empty',
  )
  assert.throws(
    () => validateReferencePasteRequest('珍珠费表', [item, item]),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_paste_invalid',
  )
  assert.throws(
    () => validateReferencePasteRequest('珍珠费表', Array.from({ length: MAX_REFERENCE_PASTE + 1 }, (_, index) => ({
      id: `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`,
      sourceVersion: 1,
      fields: { 商品名: '1' },
    }))),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_paste_too_many',
  )
})

test('pastes writable cells and keeps version conflicts as partial failures', async () => {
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
          payload: { source: {}, fields: { 珍珠费ID: id === firstId ? 'P-1' : 'P-2', 单价: 8, 商品名: '旧名' } },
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

  const result = await pasteReferenceDataRecords(pool, {
    category: '珍珠费表',
    items: [
      { id: firstId, sourceVersion: 2, fields: { 商品名: '海水珠' } },
      { id: secondId, sourceVersion: 2, fields: { 商品名: '淡水珠' } },
    ],
    actor: { userId: 'user-1' },
  })
  assert.equal(result.records.length, 1)
  assert.equal(result.records[0]?.values.商品名, '海水珠')
  assert.equal(result.records[0]?.values.整条单价, '8')
  assert.deepEqual(result.failed, [{ id: secondId, error: 'reference_version_conflict' }])
})

test('paste route is registered before the record id PUT', () => {
  const routes = fs.readFileSync(new URL('./reference-data-routes.ts', import.meta.url), 'utf8')
  const batchIndex = routes.indexOf('/api/data/tables/:category/records/batch')
  const pasteIndex = routes.indexOf('/api/data/tables/:category/records/paste')
  const imagesIndex = routes.indexOf('/api/data/tables/:category/records/:id/images')
  assert.ok(batchIndex > 0)
  assert.ok(pasteIndex > batchIndex)
  assert.ok(imagesIndex > pasteIndex)
  assert.match(routes, /pasteReferenceDataRecords/)
})
