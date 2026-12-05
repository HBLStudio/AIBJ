import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import type { QuoteScope } from './quote-access.js'
import { TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'
import { createQuoteSseVisibility, loadQuoteSseVisibility } from './quote-sse-visibility.js'

const base: QuoteScope = {
  userId: 'user-1', unionId: 'on_sales', isSuperAdmin: false, hasSalesRole: false, hasQuoterRole: false,
}

for (const [role, permissions] of [
  ['sales', { hasSalesRole: true }],
  ['quoter', { hasQuoterRole: true }],
  ['super_admin', { isSuperAdmin: true }],
  ['workspace_reader', { hasWorkspaceReader: true }],
  ['none', {}],
] as const) {
  test(`visibility snapshot uses the actual ${role} record scope and only reads aliases`, async () => {
    let sqlRead = ''
    let valuesRead: unknown[] = []
    const pool = { query: async (sql: string, values: unknown[]) => {
      sqlRead = sql
      valuesRead = values
      return { rows: [{ id: 'local-1', feishu_record_id: 'rec-1' }, { id: 'local-only', feishu_record_id: null }] }
    } } as unknown as Pool
    const visible = await loadQuoteSseVisibility(pool, { ...base, ...permissions })
    assert.match(sqlRead, /^SELECT q\.id, q\.feishu_record_id FROM quotes q/)
    assert.match(sqlRead, /q\.deleted_at IS NULL/)
    assert.match(sqlRead, /NOT \(COALESCE\(q\.payload->>'testRecordOwnerUnionId'/)
    assert.doesNotMatch(sqlRead, /LIMIT|OFFSET|SELECT \*/)
    if (role === 'sales') {
      assert.match(sqlRead, /q\.owner_id = \$1/)
      assert.match(sqlRead, /业务员/)
      assert.deepEqual(valuesRead, ['user-1', 'on_sales'])
    } else if (role === 'quoter') {
      assert.match(sqlRead, /quote_quoter_access/)
      assert.match(sqlRead, /报价员/)
      assert.deepEqual(valuesRead, ['on_sales', 'on_sales'])
    } else {
      assert.deepEqual(valuesRead, [])
      if (role === 'none') assert.match(sqlRead, /AND false/)
    }
    assert.equal(visible.forget({ recordId: 'rec-1' }), true)
    assert.equal(visible.forget({ localId: 'local-1' }), false)
    assert.equal(visible.forget({ localId: 'local-only' }), true)
  })
}

for (const scope of ['', 'regular', 'test']) {
  test(`owner snapshot explicitly selects only the ${scope || 'default'} range`, async () => {
    let sqlRead = ''
    await loadQuoteSseVisibility({ query: async (sql: string) => { sqlRead = sql; return { rows: [] } } } as unknown as Pool,
      { ...base, unionId: TEST_RECORD_OWNER_UNION_ID, isSuperAdmin: true }, scope)
    assert.equal(sqlRead.includes('NOT (COALESCE'), scope !== 'test')
    assert.match(sqlRead, /COALESCE\(q\.payload->>'testRecordOwnerUnionId'/)
  })
}

test('non-owner direct call with test recordScope retains defense-in-depth exclusion fence', async () => {
  let sqlRead = ''
  await loadQuoteSseVisibility(
    { query: async (sql: string) => { sqlRead = sql; return { rows: [] } } } as unknown as Pool,
    { ...base, isSuperAdmin: true },
    'test',
  )
  assert.match(sqlRead, /NOT \(COALESCE\(q\.payload->>'testRecordOwnerUnionId'/)
})

test('visibility read failures propagate rather than becoming an empty snapshot', async () => {
  await assert.rejects(loadQuoteSseVisibility({ query: async () => { throw new Error('snapshot_failed') } } as unknown as Pool, base),
    /snapshot_failed/)
})

test('visibility forget removes all learned aliases and can remember re-entry', () => {
  const visible = createQuoteSseVisibility()
  visible.remember({ localId: 'local-1', recordId: 'rec-1' })
  visible.remember({ localId: 'local-1', recordId: 'rec-new' })
  assert.equal(visible.forget({ recordId: 'hidden' }), false)
  assert.equal(visible.forget({ recordId: 'rec-new' }), true)
  assert.equal(visible.forget({ recordId: 'rec-1' }), false)
  assert.equal(visible.forget({ localId: 'local-1' }), false)
  visible.remember({ localId: 'local-1', recordId: 'rec-new' })
  assert.equal(visible.forget({ recordId: 'rec-new' }), true)
  assert.equal(visible.forget({ recordId: '', localId: '' }), false)
})
