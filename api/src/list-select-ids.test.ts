import assert from 'node:assert/strict'
import test from 'node:test'
import { loadListSelectionIds, LIST_SELECT_IDS_PAGE_SIZE, parseIdsOnly } from './list-select-ids.js'

test('parseIdsOnly accepts 1 or true', () => {
  assert.equal(parseIdsOnly(undefined), false)
  assert.equal(parseIdsOnly('0'), false)
  assert.equal(parseIdsOnly('1'), true)
  assert.equal(parseIdsOnly('true'), true)
  assert.equal(parseIdsOnly(['1']), true)
})

test('loadListSelectionIds returns bounded pages for any result size', async () => {
  const queries: string[] = []
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      queries.push(sql)
      if (sql.includes('COUNT(*)')) return { rows: [{ total: '2' }] }
      assert.deepEqual(values?.at(-1), LIST_SELECT_IDS_PAGE_SIZE + 1)
      return { rows: [{ id: 'rec-1' }, { id: 'rec-2' }] }
    },
  }
  const result = await loadListSelectionIds(pool as never, {
    idSql: 'q.id',
    cursorIdSql: 'q.id',
    fromSql: 'quotes q',
    whereSql: 'q.deleted_at IS NULL',
    values: [],
  })
  assert.deepEqual(result, { ok: true, ids: ['rec-1', 'rec-2'], total: 2, nextAfterId: null })
  assert.match(queries[1] ?? '', /LIMIT \$1/)

  const oversized = {
    query: async (sql: string) => {
      if (sql.includes('COUNT(*)')) return { rows: [{ total: '5001' }] }
      return { rows: [{ id: 'rec-1' }, { id: 'rec-2' }] }
    },
  }
  assert.deepEqual(
    await loadListSelectionIds(oversized as never, {
      idSql: 'q.id',
      cursorIdSql: 'q.id',
      fromSql: 'quotes q',
      whereSql: 'true',
      values: [],
    }),
    { ok: true, ids: ['rec-1', 'rec-2'], total: 5001, nextAfterId: null },
  )
})

const cursorId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('over 5000 matches use internal UUID pages without losing public ids', async () => {
  const source = Array.from({ length: 6003 }, (_, n) => ({ id: `rec-${6003 - n}`, selection_cursor: cursorId(n + 1) }))
  const originalValues = ['owner']
  const pool = { query: async (sql: string, values: unknown[]) => {
    assert.match(sql, /q.owner_id = \$1 AND q.deleted_at IS NULL/)
    assert.equal(values[0], 'owner')
    if (sql.includes('COUNT(*)')) {
      assert.deepEqual(values, ['owner'])
      return { rows: [{ total: String(source.length) }] }
    }
    const after = values.length === 3 ? String(values[1]) : ''
    assert.equal(values.at(-1), LIST_SELECT_IDS_PAGE_SIZE + 1)
    assert.match(sql, /ORDER BY q.id ASC LIMIT/)
    if (after) assert.match(sql, /q.id > \$2::uuid/)
    return { rows: source.filter((row) => row.selection_cursor > after).slice(0, Number(values.at(-1))) }
  } }
  const ids: string[] = []
  let afterId: string | undefined
  do {
    const result = await loadListSelectionIds(pool as never, {
      idSql: 'q.feishu_record_id', cursorIdSql: 'q.id', fromSql: 'quotes q',
      whereSql: 'q.owner_id = $1 AND q.deleted_at IS NULL', values: originalValues, afterId,
    })
    assert.equal(result.ok, true)
    if (!result.ok) throw new Error(result.error)
    assert.equal(result.total, 6003)
    assert.ok(result.ids.length <= LIST_SELECT_IDS_PAGE_SIZE)
    ids.push(...result.ids)
    afterId = result.nextAfterId ?? undefined
  } while (afterId)
  assert.deepEqual(ids, source.map((row) => row.id))
  assert.equal(new Set(ids).size, 6003)
  assert.deepEqual(originalValues, ['owner'])
})

test('empty results return no continuation and malformed cursors are rejected', async () => {
  const input = { idSql: 'q.id::text', cursorIdSql: 'q.id', fromSql: 'quotes q', whereSql: 'true', values: [] }
  const pool = { query: async (sql: string) => {
    assert.match(sql, /COUNT/)
    return { rows: [{ total: '0' }] }
  } }
  assert.deepEqual(await loadListSelectionIds(pool as never, input), { ok: true, ids: [], total: 0, nextAfterId: null })
  const noQueryPool = { query: () => { throw new Error('unexpected query') } }
  assert.deepEqual(await loadListSelectionIds(noQueryPool as never, { ...input, afterId: 'bad cursor' }), { ok: false, error: 'invalid_list_selection_cursor' })
})
