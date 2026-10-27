import assert from 'node:assert/strict'
import test from 'node:test'
import { getVisibleWorkspaces, getWorkspaceFromPath, managementWorkspaceSections, matchWorkspacePath, splitWorkspaceNav, workspaceCatalog, workspaceNames } from './workspaceCatalog'

test('personal settings and workflow do not grant workspace access on their own', () => {
  assert.deepEqual(getVisibleWorkspaces(new Set()), [])
  assert.deepEqual(getVisibleWorkspaces(new Set(['settings', 'workflow'])), [])
  assert.deepEqual(getVisibleWorkspaces(new Set(['unknown'])), [])
})

test('authorized workspaces retain personal settings and workflow in catalog order', () => {
  assert.deepEqual(getVisibleWorkspaces(new Set(['quotation'])).map((item) => item.id), ['quotation', 'settings', 'workflow'])
  assert.deepEqual(getVisibleWorkspaces(new Set(['data'])).map((item) => item.id), ['data', 'settings', 'workflow'])
})

test('business workspaces are jewelry quote, production data, labor, then contract', () => {
  assert.deepEqual(
    workspaceCatalog.filter((item) => item.group === 'business').map((item) => item.name),
    ['珠宝报价', '生产数据', '工费审核', '合同下单'],
  )
})

test('admin workspaces stay out of the business group', () => {
  assert.deepEqual(
    workspaceCatalog.filter((item) => item.group === 'admin').map((item) => item.name),
    ['数据管理', '运维管理', '仪表盘', '操作设置', '流程'],
  )
})

test('production workspace display name is 生产数据', () => {
  assert.equal(workspaceNames.production, '生产数据')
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
})

test('prefix lookalikes and unknown paths do not match a workspace', () => {
  assert.equal(matchWorkspacePath('/database'), null)
  assert.equal(matchWorkspacePath('/unknown'), null)
  assert.equal(getWorkspaceFromPath('/unknown'), 'quotation')
})
