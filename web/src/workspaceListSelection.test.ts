import assert from 'node:assert/strict'
import test from 'node:test'
import {
  selectWorkspacePageIds,
  workspaceHeaderCheckboxClass,
  workspaceHeaderCheckboxName,
  workspaceHeaderSelectAction,
  workspaceHeaderSelectLabel,
  workspaceHeaderSelectSnapshot,
  workspaceSelectionCountText,
} from './workspaceListSelection'

const page = ['a', 'b']

test('header starts empty, then selects and clears only the current page', () => {
  const none = workspaceHeaderSelectSnapshot({ pageIds: page, selectedIds: [] })
  assert.equal(none.state, 'none')
  assert.equal(workspaceHeaderSelectAction(none), 'select-page')
  assert.equal(workspaceHeaderSelectLabel('报价', none), '全选当前页报价')

  const currentPage = workspaceHeaderSelectSnapshot({ pageIds: page, selectedIds: page })
  assert.equal(currentPage.state, 'page')
  assert.equal(workspaceHeaderSelectAction(currentPage), 'clear-page')
  assert.equal(workspaceHeaderSelectLabel('报价', currentPage), '取消选择当前页报价')
  assert.equal(workspaceSelectionCountText(currentPage), '已选择 2 条（当前页）')
  assert.equal(workspaceHeaderCheckboxName('选择当前页报价', currentPage), '选择当前页报价，已选当前页')
})

test('a single page of results still uses current-page selection semantics', () => {
  const selected = workspaceHeaderSelectSnapshot({ pageIds: page, selectedIds: page })
  assert.equal(selected.state, 'page')
  assert.equal(workspaceHeaderSelectAction(selected), 'clear-page')
  assert.equal(workspaceHeaderSelectLabel('报价', selected), '取消选择当前页报价')
})

test('off-page leftovers stay visually empty and current-page clearing keeps them', () => {
  const offPage = workspaceHeaderSelectSnapshot({ pageIds: page, selectedIds: ['z'] })
  assert.equal(offPage.state, 'none')
  assert.equal(offPage.offPageCount, 1)
  assert.equal(offPage.pageSelected, false)
  assert.equal(workspaceHeaderSelectAction(offPage), 'select-page')
  assert.equal(workspaceSelectionCountText(offPage), '已选择 1 条（含其他页）')
  assert.equal(workspaceHeaderCheckboxName('选择当前页报价', offPage), '选择当前页报价，已选其他页')
  assert.equal(workspaceHeaderSelectLabel('报价', offPage), '全选当前页报价（已选其他页）')

  const pagePlusExtra = workspaceHeaderSelectSnapshot({ pageIds: page, selectedIds: ['a', 'b', 'z'] })
  assert.equal(pagePlusExtra.state, 'mixed')
  assert.equal(pagePlusExtra.pageSelected, true)
  assert.equal(workspaceHeaderSelectAction(pagePlusExtra), 'clear-page')
  assert.equal(workspaceHeaderSelectLabel('报价', pagePlusExtra), '取消选择当前页报价')
  assert.equal(workspaceSelectionCountText(pagePlusExtra), '已选择 3 条（含其他页）')
})

test('partial current-page selection does not claim other pages', () => {
  const partial = workspaceHeaderSelectSnapshot({ pageIds: page, selectedIds: ['a'] })
  assert.equal(partial.state, 'mixed')
  assert.equal(partial.offPageCount, 0)
  assert.equal(workspaceSelectionCountText(partial), '已选择 1 条')
})

test('current-page header never advertises all matching rows', () => {
  const page = workspaceHeaderCheckboxClass('page')
  assert.match(page, /bg-white/)
  assert.equal(/(^|\s)bg-brand(\s|$)/.test(page), false)

  const none = workspaceHeaderCheckboxClass('none')
  assert.match(none, /bg-white/)
  assert.equal(/(^|\s)bg-brand(\s|$)/.test(none), false)
})

test('selectWorkspacePageIds keeps already selected ids from other pages', () => {
  assert.deepEqual([...selectWorkspacePageIds(['z'], page)], ['z', 'a', 'b'])
})
