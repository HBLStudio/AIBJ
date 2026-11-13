import assert from 'node:assert/strict'
import test from 'node:test'
import { getPolicyActionKeys, getPolicyRoles } from './permission-policies.js'

test('scoped policy roles never grant an unconfigured workspace', async () => {
  const pool = { query: async () => ({ rows: [{ code: 'workspace_editor', workspace: 'quotation' }] }) } as never
  assert.deepEqual([...await getPolicyRoles(pool, { userId: 'user-1' }, ['quotation'])], [])
})

test('acting scoped identities without a person cannot inherit a global policy', async () => {
  const pool = { query: async () => ({ rows: [{ role_code: 'workspace_reader', workspace: 'production' }] }) } as never
  assert.deepEqual([...await getPolicyRoles(pool, { userId: null, actingAsRole: 'workspace_reader' }, ['production'])], [])
})

test('scoped action keys are empty when no matching personnel scope is configured', async () => {
  const pool = { query: async () => ({ rows: [{ role_code: 'workspace_editor', action_key: 'labor.save' }] }) } as never
  assert.deepEqual([...await getPolicyActionKeys(pool, { userId: 'user-1' }, 'labor')], [])
})
