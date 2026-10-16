import assert from 'node:assert/strict'
import test from 'node:test'
import { splitWorkspaceNav, workspaceCatalog, workspaceNames } from './workspaceCatalog'

test('business workspaces are jewelry quote, production data, labor, then contract', () => {
  assert.deepEqual(
    workspaceCatalog.filter((item) => item.group === 'business').map((item) => item.name),
    ['珠宝报价', '生产数据', '工费确认', '合同下单'],
  )
})

test('admin workspaces stay out of the business group', () => {
  assert.deepEqual(
    workspaceCatalog.filter((item) => item.group === 'admin').map((item) => item.name),
    ['数据管理', '运维管理', '仪表盘'],
  )
})

test('production workspace display name is 生产数据', () => {
  assert.equal(workspaceNames.production, '生产数据')
})

test('splitWorkspaceNav keeps catalog order inside each group', () => {
  const { business, admin } = splitWorkspaceNav(workspaceCatalog)
  assert.deepEqual(business.map((item) => item.id), ['quotation', 'production', 'labor', 'contract'])
  assert.deepEqual(admin.map((item) => item.id), ['data', 'operations', 'overview'])
})
