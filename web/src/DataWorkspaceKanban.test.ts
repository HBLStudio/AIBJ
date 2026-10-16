import assert from 'node:assert/strict'
import test from 'node:test'
import { dataWorkspaceKanbanCardFields } from './DataWorkspaceKanban'

test('kanban cards skip the id and image columns and keep three fields', () => {
  assert.deepEqual(
    dataWorkspaceKanbanCardFields(['珍珠费ID', '重复判断', '图片', '商品名', '整条单价', '规格', '备注'], '珍珠费ID'),
    ['商品名', '整条单价', '规格'],
  )
})
