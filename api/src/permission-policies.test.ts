import assert from 'node:assert/strict'
import test from 'node:test'
import { getPolicyActionKeys, hasPolicyAction } from './permission-policies.js'

test('published policy actions are used for action availability and include deny precedence', async () => {
  const queries: string[] = []
  const pool = {
    query: async (sql: string) => {
      queries.push(sql)
      return { rows: [{ action_key: 'production.confirm_cad' }] }
    },
  } as never
  const actions = await getPolicyActionKeys(pool, { userId: 'user-1' }, 'production')
  assert.deepEqual([...actions], ['production.confirm_cad'])
  assert.match(queries[0]!, /p\.is_published = true/)
  assert.match(queries[0]!, /deny\.effect = 'deny'/)
  assert.match(queries[0]!, /deny\.record_status IS NOT DISTINCT FROM p\.record_status/)
})

test('hasPolicyAction fails closed when the action policy is absent', async () => {
  const pool = { query: async () => ({ rows: [] }) } as never
  assert.equal(await hasPolicyAction(pool, { userId: 'admin-1' }, 'production', 'production.void'), false)
})
