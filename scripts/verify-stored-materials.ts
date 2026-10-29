import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { Client } from 'pg'
import { MATERIAL_OPTIONS, normalizeStoredMaterial } from '../shared/quote-product-options.js'
import { laborListMaterialSql, laborListStyleSql, payloadFieldTextSql } from '../api/src/labor-list-query.js'
import { listReferenceTable } from '../api/src/quote-reference.js'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required')
const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000 })
try {
  await client.connect()
  await client.query('BEGIN READ ONLY')
  await client.query("SET LOCAL statement_timeout = '15s'")
  const materials = [...MATERIAL_OPTIONS, 'S925银', '14K金', 'PT950金', '不锈钢304', '304不锈钢', 'SUS304不锈钢', ' sus304 不锈钢 ', ' 合金 ', '未知材质', '不锈钢未知', '', '  ']
  const fixtureSql = 'SELECT ' + laborListMaterialSql + ' AS material FROM (SELECT $1::jsonb AS payload) pq CROSS JOIN (SELECT $2::jsonb AS payload, $3::jsonb AS calculation_inputs) related_quote'
  let fixtures = 0
  for (const material of materials) {
    const input = JSON.stringify({ fields: { 材质: material } })
    const result = await client.query<{ material: string }>(fixtureSql, [input, '{}', '{}'])
    assert.equal(result.rows[0]?.material, normalizeStoredMaterial(material), material)
    fixtures += 1
  }
  for (const [payload, related, calculation, expected] of [
    [{ fields: { 材质: 'S925银' } }, { fields: { 材质: '14K' } }, {}, 'S925'],
    [{ fields: { 材质: '未知材质' } }, { fields: { 材质: 'S925' } }, {}, '未知材质'],
    [{ fields: { 材质: '  ' } }, { fields: { 材质: 'S925银' } }, {}, 'S925'],
    [{}, {}, { inputs: { fields: { 材质: '14K金' } } }, '14K'],
    [{ fields: { 材质: [{ text: 'S925银' }] } }, {}, {}, 'S925'],
    [{ fields: { 材质: [] } }, { fields: { 材质: ['不锈钢304'] } }, {}, '不锈钢'],
    [{}, { fields: { 材质: [{ text: 'S925银' }] } }, {}, 'S925'],
    [{}, {}, { inputs: { fields: { 材质: ['14K金'] } } }, '14K'],
  ] as const) {
    const result = await client.query<{ material: string }>(fixtureSql, [JSON.stringify(payload), JSON.stringify(related), JSON.stringify(calculation)])
    assert.equal(result.rows[0]?.material, expected)
    fixtures += 1
  }
  const actual = await client.query<{ raw: string | null; material: string }>(
    'SELECT DISTINCT ' + payloadFieldTextSql('pq.payload', '材质') + ' AS raw, ' + laborListMaterialSql
    + " AS material FROM production_quotes pq CROSS JOIN (SELECT '{}'::jsonb AS payload, '{}'::jsonb AS calculation_inputs) related_quote WHERE pq.deleted_at IS NULL",
  )
  for (const row of actual.rows) assert.equal(row.material, normalizeStoredMaterial(row.raw), String(row.raw))
  const styleFixtureSql = 'SELECT ' + laborListStyleSql + ' AS style FROM (SELECT $1::jsonb AS payload) pq CROSS JOIN (SELECT $2::jsonb AS payload, $3::jsonb AS calculation_inputs) related_quote'
  for (const [payload, related, calculation, expected] of [
    [{ fields: { 款式: '套链（链条+吊坠）' } }, { fields: { 款式: '吊坠' } }, {}, '套链（链条+吊坠）'],
    [{ fields: { 款式: [{ text: '套链（链条+吊坠）' }] } }, {}, {}, '套链（链条+吊坠）'],
    [{ fields: { 款式: [] } }, { fields: { 款式: ['吊坠'] } }, {}, '吊坠'],
    [{}, { fields: { 款式: [{ text: '戒指' }] } }, {}, '戒指'],
    [{}, {}, { inputs: { fields: { 款式: ['耳钉'] } } }, '耳钉'],
  ] as const) {
    const result = await client.query<{ style: string }>(styleFixtureSql, [JSON.stringify(payload), JSON.stringify(related), JSON.stringify(calculation)])
    assert.equal(result.rows[0]?.style, expected)
    fixtures += 1
  }
  let catalogPairs = 0
  for (const [material, canonical] of [['S925银', 'S925'], ['不锈钢304', '不锈钢'], ['304不锈钢', '不锈钢'], ['SUS304不锈钢', '不锈钢'], ['14K金', '14K']]) {
    for (const group of ['链条明细', '配件明细', '镶工费', '其他费', '胚底费']) {
      const legacy = await listReferenceTable(client, group, 1, 10, material, undefined, '套链（链条+吊坠）')
      const current = await listReferenceTable(client, group, 1, 10, canonical, undefined, '套链（链条+吊坠）')
      assert.deepEqual(legacy?.records.map(row => row.businessId), current?.records.map(row => row.businessId), material + ' ' + group)
      assert.equal(legacy?.total, current?.total)
      if (group === '链条明细' || group === '配件明细') assert.ok((legacy?.total ?? 0) > 0)
      catalogPairs += 1
    }
  }
  await client.query('ROLLBACK')
  console.log(JSON.stringify({ readOnly: true, fixtures, actualDistinctMaterials: actual.rows.length, catalogPairs, result: 'passed' }))
} finally {
  await client.end()
}
