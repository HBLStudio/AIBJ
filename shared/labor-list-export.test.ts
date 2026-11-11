import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { LABOR_LIST_EXPORT_FIELDS, LABOR_LIST_EXPORT_PATH } from './labor-list-export.js'

test('full labor export covers the complete list in the same order plus sequence', () => {
  const source = readFileSync(new URL('../web/src/laborTypes.ts', import.meta.url), 'utf8')
  const list = [...source.matchAll(/laborField\('([^']+)', '([^']+)'/g)].map((match) => [match[1], match[2]])
  assert.equal(list.length, 23)
  assert.deepEqual(LABOR_LIST_EXPORT_FIELDS.map(({ id, label }) => [id, label]), [
    ['sequence', '序号'], ...list,
  ])
  assert.equal(LABOR_LIST_EXPORT_PATH, '/api/labor-fee-confirmations/list-export-all')
  assert.ok(LABOR_LIST_EXPORT_FIELDS.every(({ width }) => Number.isFinite(width) && width >= 8))
})
