import assert from 'node:assert/strict'
import test from 'node:test'
import { getDataWorkspaceRoles, hasDataWorkspaceAccess } from './data-workspace-access.js'

test('data workspace is limited to super_admin and quoter', () => {
  assert.equal(hasDataWorkspaceAccess(new Set(['super_admin'])), true)
  assert.equal(hasDataWorkspaceAccess(new Set(['quoter'])), true)
  assert.equal(hasDataWorkspaceAccess(new Set(['sales'])), false)
  assert.equal(hasDataWorkspaceAccess(new Set(['boss', 'purchaser'])), false)
})

test('acting role uses the simulated role only', async () => {
  const pool = { query: async (_sql: string, values: unknown[] = []) => {
    const role = String(values[1] ?? '')
    return role === 'quoter' || role === 'super_admin' ? { rows: [{ role_code: role }] } : { rows: [] }
  } } as never
  const sales = await getDataWorkspaceRoles(pool, { unionId: 'on_admin', name: '超管', userId: 'user-1', avatarUrl: null, actingAsRole: 'sales' })
  assert.equal(hasDataWorkspaceAccess(sales), false)
  const quoter = await getDataWorkspaceRoles(pool, { unionId: 'on_admin', name: '超管', userId: 'user-1', avatarUrl: null, actingAsRole: 'quoter' })
  assert.equal(hasDataWorkspaceAccess(quoter), true)
  const admin = await getDataWorkspaceRoles(pool, { unionId: 'on_admin', name: '超管', userId: 'user-1', avatarUrl: null, actingAsRole: 'super_admin' })
  assert.equal(hasDataWorkspaceAccess(admin), true)
})
