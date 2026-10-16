import assert from 'node:assert/strict'
import test from 'node:test'
import {
  selectWorkspacePageIds,
  workspaceHeaderCheckboxClass,
  workspaceHeaderCheckboxName,
  workspaceHeaderSelectAction,
  workspaceHeaderSelectLabel,
  workspaceHeaderSelectSnapshot,
  workspaceListIdsUrl,
  workspaceSelectionCountText,
} from './workspaceListSelection'

const page = ['a', 'b']

test('header starts empty, then current page, then all matching rows, then none', () => {
  const none = workspaceHeaderSelectSnapshot({ pageIds: page, selectedIds: [], total: 5 })
  assert.equal(none.state, 'none')
  assert.equal(workspaceHeaderSelectAction(none, { pageCount: 2, total: 5 }), 'select-page')
  assert.equal(workspaceHeaderSelectLabel('报价', none, 5), '全选当前页报价')

  const currentPage = workspaceHeaderSelectSnapshot({ pageIds: page, selectedIds: page, total: 5 })
  assert.equal(currentPage.state, 'page')
  assert.equal(workspaceHeaderSelectAction(currentPage, { pageCount: 2, total: 5 }), 'select-all')
  assert.equal(workspaceHeaderSelectLabel('报价', currentPage, 5), '选择全部 5 条报价')
  assert.equal(workspaceSelectionCountText(currentPage), '已选择 2 条（当前页）')
  assert.equal(workspaceHeaderCheckboxName('选择当前页报价', currentPage), '选择当前页报价，已选当前页')

  const all = workspaceHeaderSelectSnapshot({ pageIds: page, selectedIds: ['a', 'b', 'c', 'd', 'e'], total: 5 })
  assert.equal(all.state, 'all')
  assert.equal(workspaceHeaderSelectAction(all, { pageCount: 2, total: 5 }), 'clear')
  assert.equal(workspaceHeaderSelectLabel('报价', all, 5), '取消全部选择')
  assert.equal(workspaceSelectionCountText(all), '已选择 5 条（全部）')
  assert.equal(workspaceHeaderCheckboxName('选择当前页报价', all), '选择当前页报价，已选全部')
})

test('a single page of results treats page select as all matching rows', () => {
  const selected = workspaceHeaderSelectSnapshot({ pageIds: page, selectedIds: page, total: 2 })
  assert.equal(selected.state, 'all')
  assert.equal(workspaceHeaderSelectAction(selected, { pageCount: 2, total: 2 }), 'clear')
})

test('off-page leftovers stay visually empty and expose a one-click clear path', () => {
  const offPage = workspaceHeaderSelectSnapshot({ pageIds: page, selectedIds: ['z'], total: 5 })
  assert.equal(offPage.state, 'none')
  assert.equal(offPage.offPageCount, 1)
  assert.equal(offPage.pageSelected, false)
  assert.equal(workspaceHeaderSelectAction(offPage, { pageCount: 2, total: 5 }), 'select-page')
  assert.equal(workspaceSelectionCountText(offPage), '已选择 1 条（含其他页）')
  assert.equal(workspaceHeaderCheckboxName('选择当前页报价', offPage), '选择当前页报价，已选其他页')
  assert.equal(workspaceHeaderSelectLabel('报价', offPage, 5), '全选当前页报价（已选其他页）')

  const pagePlusExtra = workspaceHeaderSelectSnapshot({ pageIds: page, selectedIds: ['a', 'b', 'z'], total: 5 })
  assert.equal(pagePlusExtra.state, 'mixed')
  assert.equal(pagePlusExtra.pageSelected, true)
  assert.equal(workspaceHeaderSelectAction(pagePlusExtra, { pageCount: 2, total: 5 }), 'select-all')
  assert.equal(workspaceHeaderSelectLabel('报价', pagePlusExtra, 5), '选择全部 5 条报价')
})

test('partial current-page selection does not claim other pages', () => {
  const partial = workspaceHeaderSelectSnapshot({ pageIds: page, selectedIds: ['a'], total: 5 })
  assert.equal(partial.state, 'mixed')
  assert.equal(partial.offPageCount, 0)
  assert.equal(workspaceSelectionCountText(partial), '已选择 1 条')
})

test('all-matching header uses a filled green check and never keeps a white background', () => {
  const all = workspaceHeaderCheckboxClass('all')
  assert.match(all, /bg-\[#087f68\]/)
  assert.match(all, /text-white/)
  assert.equal(all.includes('bg-white'), false)

  const page = workspaceHeaderCheckboxClass('page')
  assert.match(page, /bg-white/)
  assert.equal(page.includes('bg-[#087f68]'), false)

  const none = workspaceHeaderCheckboxClass('none')
  assert.match(none, /bg-white/)
  assert.equal(none.includes('bg-[#087f68]'), false)
})

test('selectWorkspacePageIds keeps already selected ids from other pages', () => {
  assert.deepEqual([...selectWorkspacePageIds(['z'], page)], ['z', 'a', 'b'])
})

test('workspaceListIdsUrl asks the current list filter for ids only', () => {
  assert.equal(
    workspaceListIdsUrl('/api/quotes?page=10&pageSize=50&status=all&query=ring'),
    '/api/quotes?status=all&query=ring&idsOnly=1',
  )
})
