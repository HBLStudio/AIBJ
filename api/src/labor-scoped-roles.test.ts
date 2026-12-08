import assert from 'node:assert/strict'
import test from 'node:test'
import { testRecordListSql } from './test-record-scope.js'
import { applyLaborVisibility, getWorkspaceRoles, getContractWorkspaceRoles, hasLaborWorkspaceAccess, hasContractWorkspaceAccess, laborCanReaderExport, type WorkspaceRole } from './labor-workspace-access.js'
import { applyContractVisibility, contractCanExport } from './contract-access.js'
import { exportSupplierContracts } from './contract-export.js'
import { laborCanSync } from './labor-sync-utils.js'

for (const role of ['workspace_reader', 'workspace_editor']) {
  test(`${role} reads all records of the selected labor or contract workspace`, () => {
    const roles = new Set([role]) as Set<WorkspaceRole>
    assert.equal(hasLaborWorkspaceAccess(roles), true)
    assert.equal(hasContractWorkspaceAccess(roles), true)
    assert.equal(laborCanReaderExport(roles), true)
    assert.equal(contractCanExport(roles), false)
    for (const apply of [applyLaborVisibility, applyContractVisibility]) {
      const conditions: string[] = []
      const values: Array<string | number | string[]> = []
      apply(conditions, values, new Set([...roles, 'quoter', 'purchaser']) as Set<WorkspaceRole>, 'me')
      assert.deepEqual(conditions, [testRecordListSql('pq')])
      assert.deepEqual(values, [])
    }
  })
}

test('each workspace requests scoped roles from only its own policy entry', async () => {
  const calls: unknown[][] = []
  const pool = { query: async (sql: string, values: unknown[]) => {
    if (sql.includes('FROM personnel_workspace_scopes')) return { rows: ['labor', 'contract'].map(workspace => ({ role_code: 'workspace_editor', workspace })) }
    calls.push(values)
    // Reproduce policy role filtering rather than returning an impossible role.
    const allowed = values[3] as string[]
    return { rows: allowed.includes('workspace_editor') ? [{ code: 'workspace_editor', workspace: (values[1] as string[])[0] }] : [] }
  } } as never
  const session = { userId: 'user', unionId: 'me' }
  assert.equal((await getWorkspaceRoles(pool, session)).has('workspace_editor' as WorkspaceRole), true)
  assert.equal((await getContractWorkspaceRoles(pool, session)).has('workspace_editor' as WorkspaceRole), true)
  assert.deepEqual(calls.map(values => values[1]), [['labor'], ['contract']])
})

test('expanded reading/editing never increases the original quoter sync scope', () => {
  for (const scope of ['workspace_reader', 'workspace_editor']) {
    assert.equal(laborCanSync(['quoter', scope], '报价处理', { actorUnionId: 'me', assignedQuoterUnionId: 'other' }), false)
  }
})

test('contract creation/issue rejects pure scoped roles and uses original purchaser visibility', async () => {
  for (const scope of ['workspace_reader', 'workspace_editor']) {
    const calls: string[] = []
    const pool = { query: async (sql: string) => { calls.push(sql); return { rows: [] } } } as never
    await assert.rejects(exportSupplierContracts(pool, {} as never, {
      recordIds: ['contract'], roles: new Set([scope]), unionId: 'me', userId: 'user',
    }), /contract_export_forbidden/)
    assert.deepEqual(calls, [])
    await assert.rejects(exportSupplierContracts(pool, {} as never, {
      recordIds: ['contract'], roles: new Set(['purchaser', scope]), unionId: 'me', userId: 'user',
    }), /contract_export_record_forbidden/)
    assert.match(calls[0], /NOT \(NULLIF\(BTRIM\(pq.purchaser_union_id/)
    assert.match(calls[0], /pq.purchaser_union_id = /)
  }
})

test('contract issue rejects an order follower without loading contract rows', async () => {
  const calls: string[] = []
  const pool = { query: async (sql: string) => { calls.push(sql); return { rows: [] } } } as never
  await assert.rejects(exportSupplierContracts(pool, {} as never, {
    recordIds: ['contract'], roles: new Set(['order_follower']), unionId: 'me', userId: 'user',
  }), /contract_export_forbidden/)
  assert.deepEqual(calls, [])
})
