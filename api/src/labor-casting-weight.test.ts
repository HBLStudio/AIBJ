import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import type { LaborQueryRow } from './labor-workspace-access.js'
import { mapLaborDetail } from './labor-workspace-map.js'
import { laborSpecFields, loadLaborFeeDetailRows } from './labor-quote-details.js'

const related = {
  payload: { fields: { 材质: 'S925', 款式: '吊坠', 倒模重量: '3', 识别结果: '{"倒模重量":"2"}' } },
  final_amount: null,
}

for (const weight of ['5', '0', 0, '', null]) {
  test(`labor detail and calculation retain the saved casting weight ${JSON.stringify(weight)} over the related quote`, async () => {
    const fields = { 材质: 'S925', 款式: '吊坠', 银价: '16', 倒模重量: weight }
    const row = { id: 'labor-weight', fields } as LaborQueryRow
    assert.equal(mapLaborDetail(row, related).castingWeight, weight == null ? '' : String(weight))
    const result = await loadLaborFeeDetailRows({ query: async () => ({ rows: [], rowCount: 0 }) } as unknown as Pool, {
      relatedQuoteId: 'related-weight',
      laborFields: laborSpecFields(fields, related.payload),
      storedRows: [{ id: 'other', groupKey: '其他费', sourceType: 'custom', unitPrice: '1', quantity: '1', subtotal: '1' }],
    })
    assert.equal(Number(result.calculation.inputs.fields.倒模重量 || 0), Number(weight || 0))
    assert.equal(result.calculation.breakdown.银值, Number(weight || 0) * 16)
  })
}

test('unsaved labor casting weight consistently falls back to the current related quote then recognition', () => {
  const row = { id: 'labor-weight', fields: {} } as LaborQueryRow
  assert.equal(mapLaborDetail(row, related).castingWeight, '3')
  assert.equal(laborSpecFields({}, related.payload).倒模重量, '3')
  const recognized = { payload: { fields: { 识别结果: '{"倒模重量":"2"}' } }, final_amount: null }
  assert.equal(mapLaborDetail(row, recognized).castingWeight, '2')
  assert.equal(laborSpecFields({}, recognized.payload).倒模重量, '2')
  assert.equal(mapLaborDetail(row, { ...related, payload: { fields: { 倒模重量: '' } } }).castingWeight, '')
  assert.equal(mapLaborDetail(row, { ...related, payload: { fields: { 倒模重量: null } } }).castingWeight, '')
})

test('labor detail can still use a legacy calculation weight when neither record has one', () => {
  const row = { id: 'labor-weight', fields: {} } as LaborQueryRow
  assert.equal(mapLaborDetail(row, { payload: {}, final_amount: null, calculation_inputs: { inputs: { fields: { 倒模重量: '4' } } } }).castingWeight, '4')
  assert.equal(laborSpecFields({}, {}, { 倒模重量: '4' }).倒模重量, '4')
})

test('initial labor calculation uses its saved weight without changing the linked quote', async () => {
  const quote = { id: 'quote-weight', version: 1, payload: related.payload }
  const pool = { query: async (sql: string) => sql.includes('FROM quotes q')
    ? { rows: [quote], rowCount: 1 } : { rows: [], rowCount: 0 } } as unknown as Pool
  for (const weight of ['5', '0', '', null]) {
    const result = await loadLaborFeeDetailRows(pool, {
      relatedQuoteId: 'related-weight', laborFields: { 材质: 'S925', 款式: '吊坠', 银价: '16', 倒模重量: weight }, storedRows: null,
    })
    assert.equal(Number(result.calculation.inputs.fields.倒模重量 || 0), Number(weight || 0))
    assert.equal(result.calculation.breakdown.银值, Number(weight || 0) * 16)
  }
  assert.equal(quote.payload.fields.倒模重量, '3')
})
