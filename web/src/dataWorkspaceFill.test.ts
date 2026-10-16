import assert from 'node:assert/strict'
import test from 'node:test'
import { createDraftDataRecord, type DataWorkspaceRow } from './dataWorkspaceRecords'
import {
  dataWorkspaceFillIndexes,
  dataWorkspaceFillRange,
  dataWorkspaceFillTargets,
  dataWorkspaceRowIndexAt,
  isDataWorkspaceFillable,
  MAX_DATA_WORKSPACE_FILL,
} from './dataWorkspaceFill'

function row(id: string, values: Record<string, string>): DataWorkspaceRow {
  return {
    id,
    businessId: id,
    feishuRecordId: null,
    sourceVersion: 1,
    syncStatus: 'synced',
    lastSyncError: null,
    values,
    images: [],
  }
}

test('fill handle is only for saved writable non-image cells', () => {
  assert.equal(isDataWorkspaceFillable(row('1', {}), '珍珠费表', '商品名', '珍珠费ID'), true)
  assert.equal(isDataWorkspaceFillable(row('1', {}), '珍珠费表', '单价', '珍珠费ID'), false)
  assert.equal(isDataWorkspaceFillable(row('1', {}), '珍珠费表', '整条单价', '珍珠费ID'), false)
  assert.equal(isDataWorkspaceFillable(row('1', {}), '珍珠费表', '图片', '珍珠费ID'), false)
  assert.equal(isDataWorkspaceFillable(row('1', {}), '珍珠费表', '珍珠费ID', '珍珠费ID'), false)
  assert.equal(isDataWorkspaceFillable(createDraftDataRecord(), '珍珠费表', '商品名', '珍珠费ID'), false)
})

test('maps pointer position to a loaded row index', () => {
  assert.equal(dataWorkspaceRowIndexAt(100, 0, 64, 10, 36, 40), 0)
  assert.equal(dataWorkspaceRowIndexAt(140, 0, 64, 10, 36, 40), 1)
  assert.equal(dataWorkspaceRowIndexAt(10, 0, 64, 10, 36, 40), 0)
  assert.equal(dataWorkspaceRowIndexAt(900, 0, 64, 3, 36, 40), 2)
})

test('builds a vertical fill range from the origin toward the pointer', () => {
  assert.deepEqual(dataWorkspaceFillIndexes(2, 5, 8), [3, 4, 5])
  assert.deepEqual(dataWorkspaceFillIndexes(5, 2, 8), [4, 3, 2])
  assert.deepEqual(dataWorkspaceFillIndexes(2, 2, 8), [])
  assert.deepEqual(dataWorkspaceFillRange(2, 5, 8), { start: 2, end: 5 })
})

test('fill targets skip drafts, identical values and image columns', () => {
  const draft = createDraftDataRecord()
  const records = [
    row('a', { 商品名: '锆石' }),
    draft,
    row('b', { 商品名: '锆石' }),
    row('c', { 商品名: '珍珠' }),
    row('d', { 商品名: '玛瑙' }),
  ]
  assert.deepEqual(
    dataWorkspaceFillTargets(records, 0, 4, '商品名', '珍珠费表', '珍珠费ID', '锆石').map((item) => item.id),
    ['c', 'd'],
  )
  assert.deepEqual(dataWorkspaceFillTargets(records, 0, 4, '图片', '珍珠费表', '珍珠费ID', '锆石'), [])
})

test('caps a fill at 200 changed rows', () => {
  const records = Array.from({ length: 220 }, (_, index) => row(String(index), { 商品名: `v${index}` }))
  assert.equal(
    dataWorkspaceFillTargets(records, 0, 219, '商品名', '珍珠费表', '珍珠费ID', '锆石').length,
    MAX_DATA_WORKSPACE_FILL,
  )
})
