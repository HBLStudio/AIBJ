import assert from 'node:assert/strict'
import test from 'node:test'
import type { DataWorkspaceRow } from './dataWorkspaceRecords'
import type { DataWorkspaceDisplayRow } from './dataWorkspaceGroup'
import {
  formatSelectionTsv,
  parseSelectionTsv,
  planSelectionPaste,
  selectionBounds,
  selectionCellCount,
  selectionGrid,
  selectionIsGrid,
  selectionPasteMessage,
} from './dataWorkspaceSelection'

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

function records(items: DataWorkspaceRow[]): DataWorkspaceDisplayRow[] {
  return items.map((record, recordIndex) => ({ kind: 'record', record, recordIndex }))
}

const columns = ['珍珠费ID', '商品名', '整条单价', '图片']
const filters = [
  { label: '商品名', type: 'select' as const },
  { label: '整条单价', type: 'number' as const },
]

test('round-trips quoted tabs, quotes and newlines, and drops one trailing newline', () => {
  const grid = [['测试珍珠', 'a\tb'], ['含"引号"', '第二行\n仍在格内']]
  const text = formatSelectionTsv(grid)
  assert.equal(text, '测试珍珠\t"a\tb"\n"含""引号"""\t"第二行\n仍在格内"')
  assert.deepEqual(parseSelectionTsv(`${text}\n`), grid)
  assert.deepEqual(parseSelectionTsv('3A\r\n特级\r\n'), [['3A'], ['特级']])
  assert.deepEqual(parseSelectionTsv(''), [])
  assert.equal(selectionIsGrid([['3A']]), false)
  assert.equal(selectionIsGrid([['3A', '白色']]), true)
  assert.equal(selectionIsGrid([['3A'], ['特级']]), true)
})

test('copies a rectangle in visual order and skips group headers', () => {
  const pearl = row('a', { 珍珠费ID: 'P-1', 商品名: '测试珍珠', 整条单价: '10', 图片: 'pearl.png' })
  const fresh = row('b', { 珍珠费ID: 'P-2', 商品名: '淡水珠', 整条单价: '8.50' })
  const rows: DataWorkspaceDisplayRow[] = [
    { kind: 'group', key: '珍珠', parts: ['珍珠'], count: 2 },
    { kind: 'record', record: pearl, recordIndex: 0 },
    { kind: 'record', record: fresh, recordIndex: 1 },
  ]
  const range = { anchor: { recordId: 'b', column: '图片' }, focus: { recordId: 'a', column: '商品名' } }
  assert.deepEqual(selectionBounds(rows, columns, range), {
    rowStart: 1,
    rowEnd: 2,
    colStart: 1,
    colEnd: 3,
    anchorRow: 2,
    anchorCol: 3,
  })
  assert.deepEqual(selectionGrid(rows, columns, range), [
    ['测试珍珠', '10', ''],
    ['淡水珠', '8.5', ''],
  ])
  assert.equal(selectionCellCount(rows, columns, range), 6)
})

test('pastes from the top-left onto writable cells and skips id, image and invalid numbers', () => {
  const rows = records([
    row('a', { 珍珠费ID: 'P-1', 商品名: '测试珍珠', 整条单价: '10' }),
    row('b', { 珍珠费ID: 'P-2', 商品名: '淡水珠', 整条单价: '8' }),
  ])
  const range = { anchor: { recordId: 'a', column: '珍珠费ID' }, focus: { recordId: 'a', column: '珍珠费ID' } }
  const plan = planSelectionPaste(rows, columns, range, [
    ['P-9', '海水珠', '12', 'ignored.png'],
    ['P-8', '淡水珠', '不是数字', ''],
  ], '珍珠费表', '珍珠费ID', filters)
  assert.deepEqual(plan?.updates, [
    { id: 'a', fields: { 商品名: '海水珠' } },
  ])
  assert.equal(plan?.skippedCells, 6)
  assert.equal(plan?.invalidCells, 0)
  assert.equal(plan?.changedCells, 1)
  assert.equal(plan?.truncated, null)
  assert.equal(selectionPasteMessage(plan!), null)
})

test('does not write an unchanged number and reports unloaded rows', () => {
  const rows = records([row('a', { 商品名: '测试珍珠', 整条单价: '10' })])
  const range = { anchor: { recordId: 'a', column: '商品名' }, focus: { recordId: 'a', column: '商品名' } }
  const same = planSelectionPaste(rows, columns, range, [['测试珍珠']], '珍珠费表', '珍珠费ID', filters)
  assert.deepEqual(same?.updates, [])
  assert.equal(same?.changedCells, 0)
  const truncated = planSelectionPaste(rows, columns, range, [['海水珠'], ['淡水珠']], '珍珠费表', '珍珠费ID', filters)
  assert.deepEqual(truncated?.updates, [{ id: 'a', fields: { 商品名: '海水珠' } }])
  assert.equal(truncated?.truncated, 'rows')
  const truncatedMessage = selectionPasteMessage(truncated!)
  assert.ok(truncatedMessage)
  assert.match(truncatedMessage, /还没加载/)
})

test('caps a paste at 200 loaded rows', () => {
  const rows = records(Array.from({ length: 201 }, (_, index) => row(`id-${index}`, { 商品名: '旧名' })))
  const grid = Array.from({ length: 201 }, () => ['新名'])
  const plan = planSelectionPaste(
    rows,
    ['商品名'],
    { anchor: { recordId: 'id-0', column: '商品名' }, focus: { recordId: 'id-0', column: '商品名' } },
    grid,
    '珍珠费表',
    '珍珠费ID',
    [],
  )
  assert.equal(plan?.updates.length, 200)
  assert.equal(plan?.truncated, 'limit')
  const limitMessage = selectionPasteMessage(plan!)
  assert.ok(limitMessage)
  assert.match(limitMessage, /一次最多粘贴 200 行/)
})

test('refuses to plan a paste when nothing is selected', () => {
  const rows = records([row('a', { 商品名: '测试珍珠' })])
  assert.equal(planSelectionPaste(rows, columns, null, [['海水珠']], '珍珠费表', '珍珠费ID', filters), null)
  const readonly = planSelectionPaste(
    rows,
    columns,
    { anchor: { recordId: 'a', column: '图片' }, focus: { recordId: 'a', column: '图片' } },
    [['x']],
    '珍珠费表',
    '珍珠费ID',
    filters,
  )
  assert.equal(readonly?.changedCells, 0)
  assert.equal(readonly?.skippedCells, 1)
  assert.equal(selectionPasteMessage(readonly!), '这些单元格不能粘贴。')
})
