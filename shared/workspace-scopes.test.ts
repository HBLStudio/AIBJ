import assert from 'node:assert/strict'
import test from 'node:test'
import { PERSONNEL_ROLES, personnelRoleByName, parsePersonnelRoleCodes } from './roles.js'
import { normalizePersonnelWorkspaceScopes, parsePersonnelWorkspaceScopes, workspaceScopeAllowsRole, workspaceScopesForRoles } from './workspace-scopes.js'

test('personnel role selection consolidates the former readers and exposes the scoped editor', () => {
  assert.deepEqual(PERSONNEL_ROLES.filter((role) => /只读|仅阅读|可编辑|编辑/.test(role.name)), [
    { code: 'workspace_reader', name: '工作台只读' },
    { code: 'workspace_editor', name: '工作台编辑' },
  ])
  assert.equal(personnelRoleByName('工费审核只读')?.code, 'workspace_reader')
  assert.equal(personnelRoleByName('生产数据只读')?.code, 'workspace_reader')
  assert.equal(personnelRoleByName('确认工费只读')?.code, 'workspace_reader')
  assert.equal(personnelRoleByName('仅阅读')?.code, 'workspace_reader')
  assert.equal(personnelRoleByName('可编辑')?.code, 'workspace_editor')
  assert.deepEqual(parsePersonnelRoleCodes(['workspace_reader', 'workspace_editor']), ['workspace_reader', 'workspace_editor'])
})

test('scope input rejects unknown workspaces and preserves an explicit empty range', () => {
  assert.deepEqual(parsePersonnelWorkspaceScopes({ read: [], edit: [] }), { read: [], edit: [] })
  assert.equal(parsePersonnelWorkspaceScopes({ read: ['operations'], edit: [] }), null)
  assert.equal(parsePersonnelWorkspaceScopes({ read: ['production'], edit: 'all' }), null)
  assert.equal(parsePersonnelWorkspaceScopes({ read: ['production'] }), null)
  assert.equal(parsePersonnelWorkspaceScopes({ read: [], edit: [], all: true }), null)
  assert.deepEqual(normalizePersonnelWorkspaceScopes({ read: ['labor', 'production', 'labor'], edit: ['contract'] }),
    { read: ['production', 'labor'], edit: ['contract'] })
  assert.equal(workspaceScopeAllowsRole({ read: ['production'], edit: ['contract'] }, 'workspace_reader', 'contract'), false)
  assert.equal(workspaceScopeAllowsRole({ read: [], edit: ['contract'] }, 'workspace_editor', 'contract'), true)
  assert.deepEqual(workspaceScopesForRoles({ read: ['labor'], edit: ['contract'] }, ['workspace_reader']),
    { read: ['labor'], edit: [] })
})
