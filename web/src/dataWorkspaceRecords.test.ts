import assert from 'node:assert/strict'
import test from 'node:test'
import {
  adjacentWritableDataColumn,
  createDraftDataRecord,
  dataWorkspaceCellKind,
  dataWorkspaceColumnWidth,
  dataWorkspaceTableMinWidth,
  DATA_WORKSPACE_ACTION_COLUMN_WIDTH,
  DATA_WORKSPACE_SYNC_COLUMN_WIDTH,
  DRAFT_RECORD_ID,
  dataWorkspaceCreateColumns,
  dataWorkspaceSchemaColumns,
  firstWritableDataColumn,
  firstWritableDraftColumn,
  isCreateReadyToPersist,
  isDataWorkspaceCellTabbable,
  isDataWorkspaceCellWritable,
  isDraftDataRecord,
  isDraftReadyToPersist,
} from './dataWorkspaceRecords'

test('inline cells skip identity, formulas and leftover import fields', () => {
  assert.equal(isDataWorkspaceCellWritable('珍珠费表', '珍珠费ID', '珍珠费ID', 'create'), false)
  assert.equal(isDataWorkspaceCellWritable('珍珠费表', '珍珠费ID', '珍珠费ID', 'update'), false)
  assert.equal(isDataWorkspaceCellWritable('珍珠费表', '商品名', '珍珠费ID', 'update'), true)
  assert.equal(isDataWorkspaceCellWritable('珍珠费表', '单价', '珍珠费ID', 'update'), false)
  assert.equal(isDataWorkspaceCellWritable('珍珠费表', '整条单价', '珍珠费ID', 'update'), false)
  assert.equal(isDataWorkspaceCellWritable('链条表', '单位工费(CNY)', '链条ID', 'update'), false)
  assert.equal(isDataWorkspaceCellWritable('珍珠费表', '图片', '珍珠费ID', 'update'), true)
  assert.equal(isDataWorkspaceCellTabbable('珍珠费表', '图片', '珍珠费ID', 'update'), false)
  assert.equal(isDataWorkspaceCellWritable('珍珠费表', '每颗单价', '珍珠费ID', 'update'), false)
  assert.equal(isDataWorkspaceCellWritable('珍珠费表', '自动编号', '珍珠费ID', 'update'), false)
  assert.equal(isDataWorkspaceCellWritable('珍珠费表', 'SourceID', '珍珠费ID', 'update'), false)
  assert.equal(isDataWorkspaceCellWritable('珍珠费表', '创建人', '珍珠费ID', 'update'), false)
  assert.equal(isDataWorkspaceCellWritable('珍珠费表', '创建时间', '珍珠费ID', 'update'), false)
  assert.equal(isDataWorkspaceCellWritable('珍珠费表', '最后修改人', '珍珠费ID', 'update'), false)
  assert.equal(isDataWorkspaceCellWritable('珍珠费表', '最后修改时间', '珍珠费ID', 'update'), false)
  assert.equal(isDataWorkspaceCellWritable('石头表', '石头材质', '石头ID', 'update'), true)
  assert.equal(isDataWorkspaceCellWritable('珍珠费表', '重复判断', '珍珠费ID', 'update'), false)
  assert.equal(isDataWorkspaceCellWritable('石头表', '重复判断', '石头ID', 'create'), false)
})

test('classifies text, number, select and image cells from field metadata', () => {
  const fields = [
    { label: '商品名', type: 'select' as const },
    { label: '整条单价', type: 'number' as const },
    { label: '图片', type: 'image' as const },
  ]
  assert.equal(dataWorkspaceCellKind('珍珠费表', '规格', '珍珠费ID', 'update'), 'text')
  assert.equal(dataWorkspaceCellKind('石头材质形状表', '石头材质', '材质形状ID', 'create'), 'select')
  assert.equal(dataWorkspaceCellKind('石头材质形状表', '石头形状', '材质形状ID', 'update'), 'select')
  assert.equal(dataWorkspaceCellKind('珍珠费表', '商品名', '珍珠费ID', 'update', fields), 'select')
  assert.equal(dataWorkspaceCellKind('珍珠费表', '整条单价', '珍珠费ID', 'update', fields), 'readonly')
  assert.equal(dataWorkspaceCellKind('珍珠费表', '图片', '珍珠费ID', 'update', fields), 'image')
  assert.equal(dataWorkspaceCellKind('珍珠费表', '珍珠费ID', '珍珠费ID', 'update', fields), 'readonly')
  assert.equal(dataWorkspaceCellKind('珍珠费表', '重复判断', '珍珠费ID', 'update', fields), 'readonly')
  assert.equal(dataWorkspaceCellKind('上架款K金素链', '材质', '素链ID', 'create'), 'select')
  assert.equal(dataWorkspaceCellKind('上架款K金素链', '颜色', '素链ID', 'update'), 'select')
  assert.equal(dataWorkspaceCellKind('上架款K金素链', '图样', '素链ID', 'update'), 'image')
  assert.equal(dataWorkspaceCellKind('上架款K金素链', '图片', '素链ID', 'update'), 'image')
  assert.equal(dataWorkspaceCellKind('上架款K金素链', '确认工费', '素链ID', 'update'), 'number')
  assert.equal(dataWorkspaceCellKind('上架款K金素链', '电镀费', '素链ID', 'update'), 'number')
  assert.equal(dataWorkspaceCellKind('上架款K金素链', 'SKU', '素链ID', 'update'), 'text')
  assert.equal(dataWorkspaceCellKind('供应商花名册', '供应商名称', '序号', 'create'), 'text')
  assert.equal(dataWorkspaceCellKind('供应商花名册', '采购员', '序号', 'update'), 'person')
  assert.equal(dataWorkspaceCellKind('供应商花名册', '货期', '序号', 'update'), 'number')
  assert.equal(dataWorkspaceCellKind('供应商花名册', '序号', '序号', 'update'), 'readonly')
  assert.equal(isDataWorkspaceCellWritable('上架款K金素链', '图样', '素链ID', 'update'), true)
  assert.equal(isDataWorkspaceCellTabbable('上架款K金素链', '图样', '素链ID', 'update'), false)
})

test('finds the next writable column for tabbing and skips images', () => {
  const columns = ['珍珠费ID', '商品名', '整条单价', '图片', '自动编号']
  assert.equal(firstWritableDataColumn('珍珠费表', columns, '珍珠费ID', 'update'), '商品名')
  assert.equal(adjacentWritableDataColumn('珍珠费表', columns, '珍珠费ID', '商品名', 'update', 1), null)
  assert.equal(adjacentWritableDataColumn('珍珠费表', columns, '珍珠费ID', '整条单价', 'update', 1), null)
  assert.equal(adjacentWritableDataColumn('珍珠费表', columns, '珍珠费ID', '整条单价', 'update', -1), '商品名')
})

test('chain and accessory drafts wait for 金属材质 before saving', () => {
  assert.equal(isDraftReadyToPersist('版费表', { 款式: '发夹' }), true)
  assert.equal(isDraftReadyToPersist('版费表', {}), false)
  assert.equal(isDraftReadyToPersist('链条表', { 链条名称: '测试链' }), false)
  assert.equal(isDraftReadyToPersist('配件表', { 金属材质: 'S925' }), true)
  assert.equal(isDraftReadyToPersist('配件表', { 金属材质: '  ' }), false)
  assert.equal(isCreateReadyToPersist('版费表', {}, true), true)
  assert.equal(isCreateReadyToPersist('链条表', {}, true), false)
  assert.equal(isCreateReadyToPersist('链条表', { 金属材质: 'S925' }, true), true)
  const chainColumns = ['链条ID', '单位', '金属材质', '链条名称']
  assert.equal(firstWritableDraftColumn('链条表', chainColumns, '链条ID'), '金属材质')
  assert.equal(firstWritableDraftColumn('版费表', ['版费ID', '款式', '规格'], '版费ID'), '款式')
  assert.deepEqual(
    dataWorkspaceCreateColumns('链条表', ['链条ID', '单位', '金属材质', '链条名称', '创建人'], '链条ID'),
    ['金属材质', '单位', '链条名称'],
  )
  assert.deepEqual(
    dataWorkspaceSchemaColumns('链条表', ['链条ID', '图片', '金属材质', '实物图片', '链条名称', '创建人']),
    ['链条ID', '重复判断', '金属材质', '实物图片', '链条名称', '创建人'],
  )
  assert.deepEqual(
    dataWorkspaceCreateColumns('链条表', ['链条ID', '图片', '金属材质', '实物图片', '链条名称'], '链条ID'),
    ['金属材质', '实物图片', '链条名称'],
  )
  assert.deepEqual(
    dataWorkspaceSchemaColumns('版费表', ['版费ID', '款式', '图片']),
    ['版费ID', '重复判断', '款式'],
  )
  assert.deepEqual(
    dataWorkspaceCreateColumns('珍珠费表', ['珍珠费ID', '商品名', '单价', '图片', 'SourceID'], '珍珠费ID'),
    ['商品名', '图片'],
  )
  assert.equal(isDraftReadyToPersist('石头材质形状表', { 石头材质: '锆石' }), false)
  assert.equal(isDraftReadyToPersist('石头材质形状表', { 石头材质: '锆石', 石头形状: '圆形' }), true)
  assert.equal(isCreateReadyToPersist('石头材质形状表', { 石头材质: '锆石' }, true), false)
  assert.equal(firstWritableDraftColumn('石头材质形状表', ['材质形状ID', '石头材质', '石头形状', '图片'], '材质形状ID'), '石头材质')
  assert.deepEqual(
    dataWorkspaceCreateColumns('石头材质形状表', ['材质形状ID', '图片', '石头形状', '石头材质'], '材质形状ID'),
    ['石头材质', '石头形状', '图片'],
  )
  assert.deepEqual(
    dataWorkspaceCreateColumns('供应商花名册', ['序号', '供应商名称', '采购员', '货期'], '序号'),
    ['供应商名称', '采购员', '货期'],
  )
  assert.equal(isDraftReadyToPersist('供应商花名册', { 供应商名称: '军盛纯银' }), false)
  assert.equal(isDraftReadyToPersist('供应商花名册', { 供应商名称: '军盛纯银', 采购员: 'on_buy' }), true)
  assert.deepEqual(
    dataWorkspaceSchemaColumns('石头表', ['石头ID', '规格', '石头规格', '石头等级', '等级', '颜色', '石头颜色', '单价(CNY)', '单价', 'SourceID']),
    ['石头ID', '重复判断', '石头规格', '石头等级', '石头颜色', '单价(CNY)'],
  )
  assert.deepEqual(
    dataWorkspaceSchemaColumns('石头表', ['石头ID', '石头规格', '等级', '石头颜色', '单价', 'SourceID']),
    ['石头ID', '重复判断', '石头规格', '石头等级', '石头颜色', '单价(CNY)'],
  )
  assert.deepEqual(
    dataWorkspaceCreateColumns('石头表', ['石头ID', '规格', '石头规格', '颜色', '石头颜色', '单价(CNY)', '单价', '创建人'], '石头ID'),
    ['石头规格', '石头颜色', '单价(CNY)'],
  )
  assert.deepEqual(
    dataWorkspaceCreateColumns('石头表', ['石头ID', '石头规格', '石头等级', '等级', '石头颜色', '颜色', '单价', '创建人'], '石头ID'),
    ['石头规格', '石头等级', '石头颜色', '单价(CNY)'],
  )
})

test('draft records use a local id until the first save', () => {
  const draft = createDraftDataRecord()
  assert.equal(draft.id, DRAFT_RECORD_ID)
  assert.equal(isDraftDataRecord(draft), true)
  assert.equal(isDraftDataRecord({ id: '11111111-1111-4111-8111-111111111111' }), false)
})

test('sizes data workspace columns from headers so editing cannot reflow the table', () => {
  const headerChrome = 20 + 5 + 28
  assert.equal(dataWorkspaceColumnWidth('单价'), Math.max(headerChrome + 13 * 2, 112))
  assert.equal(dataWorkspaceColumnWidth('一米单价'), Math.max(headerChrome + 13 * 4, 112))
  assert.equal(dataWorkspaceColumnWidth('链条名称'), 220)
  assert.equal(dataWorkspaceColumnWidth('链条规格(mm)'), Math.max(headerChrome + 13 * 4 + 8 * 4, 160))
  assert.equal(dataWorkspaceColumnWidth('图片'), 128)
  assert.equal(dataWorkspaceColumnWidth('图样'), 128)
  assert.equal(dataWorkspaceColumnWidth('创建时间'), 176)
  assert.equal(dataWorkspaceColumnWidth('最后修改时间'), 176)
  assert.equal(DATA_WORKSPACE_SYNC_COLUMN_WIDTH, 88)
  assert.equal(DATA_WORKSPACE_ACTION_COLUMN_WIDTH, 80)
  const columns = ['链条ID', '链条名称', '一米单价', '现货标识']
  assert.equal(
    dataWorkspaceTableMinWidth(columns),
    columns.reduce((sum, column) => sum + dataWorkspaceColumnWidth(column), 0) + 88 + 80,
  )
})
