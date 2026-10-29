import assert from 'node:assert/strict'
import test from 'node:test'
import { REFERENCE_COMPONENTS } from '../../shared/reference-config.js'
import { chainMaterialsForQuote } from '../../shared/detail-row-match.js'
import { listReferenceTable, resolveRecognitionReferenceTable } from './quote-reference.js'
import { referenceMaterialFilter } from './quote-reference-filters.js'

test('legacy S925 silver uses only the S925 chain and accessory catalogs', () => {
  for (const group of ['链条明细', '配件明细']) {
    for (const material of ['S925银', ' S925银 ']) {
      const filter = referenceMaterialFilter(REFERENCE_COMPONENTS[group]!, material, 2)
      assert.deepEqual(filter.values, [['S925']])
    }
  }
})

for (const group of ['链条明细', '配件明细']) {
  test(`${group} candidates use the confirmed legacy material mapping`, () => {
    for (const material of ['S925', '银', '不锈钢', '合金', '铜', '9K', '10K', '14K', '18K', '24K', 'PT950', 'PT900', '金', ' 铜 ']) {
      const filter = referenceMaterialFilter(REFERENCE_COMPONENTS[group]!, material, 5)
      assert.match(filter.sql, /金属材质/)
      assert.ok(filter.sql.includes('ANY($5::text[])'))
      assert.deepEqual(filter.values, [chainMaterialsForQuote(material)])
    }
    for (const material of [null, undefined, '', '  ']) {
      assert.deepEqual(referenceMaterialFilter(REFERENCE_COMPONENTS[group]!, material, 2), { sql: '', values: [] })
    }
  })

  test(`${group} material scope applies to count, pages and filter options`, async () => {
    let countCalls = 0
    let pageCalls = 0
    let optionCalls = 0
    const pool = { query: async (sql: string, params: unknown[]) => {
      assert.match(sql, /金属材质/)
      const optionQuery = sql.includes('jsonb_each')
      assert.deepEqual(params[optionQuery ? 2 : 1], ['S925'])
      if (sql.includes('count(*)')) {
        countCalls += 1
        return { rows: [{ total: 31 }] }
      }
      if (sql.includes('SELECT DISTINCT field.field_key')) return { rows: [{ field_key: '金属材质' }] }
      if (sql.includes('array_agg(DISTINCT option.value')) {
        optionCalls += 1
        assert.ok(sql.includes('ANY($3::text[])'))
        return { rows: [{ options: ['S925'] }] }
      }
      pageCalls += 1
      assert.deepEqual(params.slice(-2), [10, 10])
      return { rows: [{ business_id: 'reference-S925', payload: { fields: { 金属材质: ['S925'], 单位: 'PCS' } } }] }
    } } as never
    const table = await listReferenceTable(pool, group, 2, 10, '不锈钢', undefined, '戒指')
    assert.equal(table?.total, 31)
    assert.equal(table?.page, 2)
    assert.equal(table?.records.length, 1)
    assert.deepEqual(table?.filterFields.find((field) => field.label === '金属材质')?.options, ['S925'])
    assert.equal(countCalls, 1)
    assert.equal(pageCalls, 1)
    assert.equal(optionCalls, 1)
  })

  test(`${group} direct recognition references keep the same material scope`, async () => {
    let calls = 0
    const pool = { query: async (sql: string, params: unknown[]) => {
      calls += 1
      assert.match(sql, /金属材质/)
      assert.ok(sql.includes('ANY($3::text[])'))
      assert.deepEqual(params[2], ['铜'])
      return { rows: [] }
    } } as never
    const table = await resolveRecognitionReferenceTable(pool, JSON.stringify({ [group]: ['wrong-material-id'] }), group, '铜')
    assert.equal(calls, 1)
    assert.deepEqual(table?.records, [])
    assert.deepEqual(table?.missingIds, ['wrong-material-id'])
  })
}
