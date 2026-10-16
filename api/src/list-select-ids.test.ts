import assert from 'node:assert/strict'
import test from 'node:test'
import { loadListSelectionIds, MAX_LIST_SELECT_ALL_IDS, parseIdsOnly } from './list-select-ids.js'

test('parseIdsOnly accepts 1 or true', () => {
  assert.equal(parseIdsOnly(undefined), false)
  assert.equal(parseIdsOnly('0'), false)
  assert.equal(parseIdsOnly('1'), true)
  assert.equal(parseIdsOnly('true'), true)
  assert.equal(parseIdsOnly(['1']), true)
})

test('loadListSelectionIds returns ids under the cap and rejects oversized result sets', async () => {
  const queries: string[] = []
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      queries.push(sql)
      if (sql.includes('COUNT(*)')) return { rows: [{ total: '2' }] }
      assert.deepEqual(values?.at(-1), MAX_LIST_SELECT_ALL_IDS + 1)
      return { rows: [{ id: 'rec-1' }, { id: 'rec-2' }] }
    },
  }
  const result = await loadListSelectionIds(pool as never, {
    idSql: 'q.id',
    fromSql: 'quotes q',
    whereSql: 'q.deleted_at IS NULL',
    values: [],
  })
  assert.deepEqual(result, { ok: true, ids: ['rec-1', 'rec-2'], total: 2 })
  assert.match(queries[1] ?? '', /LIMIT \$1/)

  const oversized = {
    query: async (sql: string) => {
      if (sql.includes('COUNT(*)')) return { rows: [{ total: String(MAX_LIST_SELECT_ALL_IDS + 1) }] }
      throw new Error('should not list ids when over the cap')
    },
  }
  assert.deepEqual(
    await loadListSelectionIds(oversized as never, {
      idSql: 'q.id',
      fromSql: 'quotes q',
      whereSql: 'true',
      values: [],
    }),
    { ok: false, error: 'select_all_too_many', max: MAX_LIST_SELECT_ALL_IDS },
  )
})
