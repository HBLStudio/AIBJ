import assert from 'node:assert/strict'
import test from 'node:test'
import { DATA_WORKSPACE_TABLE_NAMES } from '../../shared/reference-config'
import {
  applyDataWorkspaceNavOrder,
  groupDataWorkspaceTables,
  mergeDataWorkspaceNavOrder,
  reorderDataWorkspaceNav,
} from '../../shared/data-workspace-nav-order'

test('shared nav order is used by the data workspace sidebar', () => {
  const moved = reorderDataWorkspaceNav([...DATA_WORKSPACE_TABLE_NAMES], '珍珠费表', '石头表', false)
  assert.equal(moved[0], '珍珠费表')
  assert.equal(moved[1], '石头表')
  const tables = DATA_WORKSPACE_TABLE_NAMES.map((category) => ({ category, total: 1 }))
  assert.deepEqual(
    applyDataWorkspaceNavOrder(tables, moved).map((item) => item.category),
    moved,
  )
})

test('new tables not in a saved order still appear', () => {
  const withoutNew = DATA_WORKSPACE_TABLE_NAMES.filter((name) => name !== '上架款K金素链')
  assert.equal(mergeDataWorkspaceNavOrder(withoutNew).includes('上架款K金素链'), true)
  assert.equal(mergeDataWorkspaceNavOrder(withoutNew).at(-1), '上架款K金素链')
  const withoutRoster = DATA_WORKSPACE_TABLE_NAMES.filter((name) => name !== '供应商花名册')
  assert.equal(mergeDataWorkspaceNavOrder(withoutRoster).includes('供应商花名册'), true)
})

test('data tables group supplier roster and exchange rates in the Other group', () => {
  const tables = DATA_WORKSPACE_TABLE_NAMES.map((category) => ({ category, total: 1 }))
  const groups = groupDataWorkspaceTables(tables)
  assert.deepEqual(groups.map((group) => group.name), ['基础数据组', '其他组'])
  assert.deepEqual(groups[0]?.tables.map((table) => table.category), DATA_WORKSPACE_TABLE_NAMES.filter((name) => name !== '供应商花名册' && name !== '汇率维护'))
  assert.deepEqual(groups[1]?.tables.map((table) => table.category), ['供应商花名册', '汇率维护'])
})
