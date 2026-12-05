import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { LABOR_LIST_EXPORT_FIELDS, LABOR_LIST_EXPORT_PATH } from './labor-list-export.js'

test('full labor export covers every list field and keeps workflow and order status separate', () => {
  const source = readFileSync(new URL('../web/src/laborTypes.ts', import.meta.url), 'utf8')
  const list = [...source.matchAll(/laborField\('([^']+)', '([^']+)'/g)].map((match) => [match[1], match[2]])
  const exported = LABOR_LIST_EXPORT_FIELDS.map(({ id, label }) => [id, label])
  assert.equal(list.length, 23)
  assert.equal(exported.length, list.length + 1)
  assert.deepEqual(exported[0], ['sequence', '序号'])
  assert.deepEqual(exported.filter(([id]) => id === 'laborStatus' || id === 'orderStatus'), [
    ['laborStatus', '流程状态'],
    ['orderStatus', '关联进度'],
  ])
  assert.deepEqual(
    exported.filter(([id]) => id !== 'sequence').map(([id]) => id).sort(),
    list.map(([id]) => id).sort(),
  )
  assert.deepEqual(
    exported.filter(([id]) => id !== 'sequence' && id !== 'laborStatus' && id !== 'orderStatus'),
    list.filter(([id]) => id !== 'laborStatus' && id !== 'orderStatus'),
  )
  assert.equal(LABOR_LIST_EXPORT_PATH, '/api/labor-fee-confirmations/list-export-all')
  assert.ok(LABOR_LIST_EXPORT_FIELDS.every(({ width }) => Number.isFinite(width) && width >= 8))
})
