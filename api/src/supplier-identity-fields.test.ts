import assert from 'node:assert/strict'
import test from 'node:test'
import { assertSupplierCodeUnchanged } from './supplier-identity-fields.js'
import { updateReferenceDataRecord } from './reference-data-write.js'

const roster = '供应商花名册'
test('supplier editor never allocates, clears or replaces an existing permanent code', () => {
  assert.doesNotThrow(() => assertSupplierCodeUnchanged(roster, {}))
  assert.doesNotThrow(() => assertSupplierCodeUnchanged(roster, { 供应商唯一编号: '' }))
  assert.throws(() => assertSupplierCodeUnchanged(roster, { 供应商唯一编号: 'SUP-00001' }), /reference_supplier_code_immutable/)
  const current = { 供应商唯一编号: 'SUP-00001' }
  assert.doesNotThrow(() => assertSupplierCodeUnchanged(roster, current, current))
  for (const value of ['', null, 'SUP-00002']) {
    assert.throws(() => assertSupplierCodeUnchanged(roster, { 供应商唯一编号: value }, current), /reference_supplier_code_immutable/)
  }
})

test('supplier edits preserve permanent code, root metadata and audit the actual saved record', async () => {
  const queries: Array<{ sql: string; values?: unknown[] }> = []
  const previousPayload = { source: {}, identityReview: { pending: true }, fields: {
    序号: '5', 供应商唯一编号: 'SUP-00001', 供应商名称: '旧名', 采购员: 'on_buyer', 货期: 20,
  } }
  const query = async (sql: string, values?: unknown[]) => {
    queries.push({ sql, values })
    if (sql.includes('FOR UPDATE')) return { rows: [{
      id: '11111111-1111-4111-8111-111111111111', category: roster, business_id: '5', source_version: 1,
      payload: previousPayload, sync_status: 'pending', last_sync_error: null, feishu_record_id: null,
    }] }
    if (sql.includes('UPDATE reference_records')) return { rows: [{
      id: '11111111-1111-4111-8111-111111111111', category: roster, business_id: '5', source_version: 2,
      payload: JSON.parse(String(values?.[2])), sync_status: 'pending', last_sync_error: null, feishu_record_id: null,
    }] }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-test' }] }
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) }
  const saved = await updateReferenceDataRecord(pool as never, {
    category: roster, id: '11111111-1111-4111-8111-111111111111', fields: { 供应商名称: '新名' },
    sourceVersion: 1, actor: { userId: null },
  })
  assert.equal(saved.values.供应商唯一编号, 'SUP-00001')
  const written = queries.find(item => item.sql.includes('UPDATE reference_records'))
  assert.deepEqual(JSON.parse(String(written?.values?.[2])).identityReview, { pending: true })
  assert.ok(queries.findIndex(item => item.sql.includes('pg_advisory_xact_lock')) < queries.findIndex(item => item.sql.includes('FOR UPDATE')))
  const duplicate = queries.find(item => item.sql.includes('BTRIM(COALESCE(payload'))
  assert.ok(duplicate)
  assert.doesNotMatch(duplicate.sql, /deleted_at IS NULL/)
})
