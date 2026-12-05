import assert from 'node:assert/strict'
import test from 'node:test'
import { getVisibleWorkspaces, getWorkspaceFromPath, managementWorkspaceSections, matchWorkspacePath, splitWorkspaceNav, workspaceCatalog, workspaceNames } from './workspaceCatalog'

test('users without business access have no visible workspaces', () => {
  for (const ids of [[], ['settings', 'workflow'], ['unknown']]) {
    assert.deepEqual(getVisibleWorkspaces(new Set(ids)).map((item) => item.id), [])
  }
})

test('authorized workspaces retain personal settings and workflow in catalog order', () => {
  assert.deepEqual(getVisibleWorkspaces(new Set(['quotation'])).map((item) => item.id), ['quotation', 'settings', 'workflow'])
  assert.deepEqual(getVisibleWorkspaces(new Set(['data'])).map((item) => item.id), ['data', 'settings', 'workflow'])
})

test('business workspaces are quotation, production, labor, then contract', () => {
  assert.deepEqual(
    workspaceCatalog.filter((item) => item.group === 'business').map((item) => item.name),
    ['报价管理', '生产管理', '工费管理', '合同管理'],
  )
})

test('admin workspaces stay out of the business group', () => {
  assert.deepEqual(
    workspaceCatalog.filter((item) => item.group === 'admin').map((item) => item.name),
    ['基础数据', '运维管理', '经营概览', '个人设置', '流程'],
  )
})

test('production workspace display name is 生产管理', () => {
  assert.equal(workspaceNames.production, '生产管理')
})

test('splitWorkspaceNav keeps catalog order inside each group', () => {
  const { business, admin } = splitWorkspaceNav(workspaceCatalog)
  assert.deepEqual(business.map((item) => item.id), ['quotation', 'production', 'labor', 'contract'])
  assert.deepEqual(admin.map((item) => item.id), ['data', 'operations', 'overview', 'settings', 'workflow'])
})

test('management navigation flattens privileged workspaces and excludes settings and workflow', () => {
  assert.deepEqual(
    managementWorkspaceSections(workspaceCatalog).map((section) => [section.label, section.items.map((item) => item.id)]),
    [['管理', ['overview', 'data', 'operations']]],
  )
})

test('workflow alone does not expose a management entry to ordinary roles', () => {
  assert.deepEqual(
    managementWorkspaceSections(workspaceCatalog.filter((item) => ['quotation', 'workflow', 'settings'].includes(item.id))),
    [],
  )
})

test('workspace paths match exact, nested and trailing-slash paths', () => {
  assert.equal(getWorkspaceFromPath('/operations/logs'), 'operations')
  assert.equal(getWorkspaceFromPath('/overview/'), 'overview')
  assert.equal(getWorkspaceFromPath('/labor-fee/12'), 'labor')
  assert.equal(getWorkspaceFromPath('/quotes'), 'quotation')
  assert.equal(getWorkspaceFromPath('/settings'), 'settings')
  assert.equal(getWorkspaceFromPath('/workflow'), 'workflow')
  assert.equal(getWorkspaceFromPath('/removed-workspace'), 'quotation')
  assert.equal(getWorkspaceFromPath('/removed-workspace/'), 'quotation')
})

test('prefix lookalikes and unknown paths do not match a workspace', () => {
  assert.equal(matchWorkspacePath('/database'), null)
  assert.equal(matchWorkspacePath('/unknown'), null)
  assert.equal(getWorkspaceFromPath('/unknown'), 'quotation')
})
