import assert from 'node:assert/strict'
import test from 'node:test'
import { creationGridDisplayColumns, fillGridDown, gridAttachmentColumns, gridColumns, newGridRow, parseGridClipboard, pasteGridCells, requiredGridFields, updateGridCell, validateGridAttachments } from './productionOrderGridModel'

test('shows business SKU as optional while keeping material and style required', () => {
  assert.equal(gridColumns.find((column) => column.key === 'sku')?.label, '业务SKU')
  assert.equal(gridColumns.find((column) => column.key === 'needsMold')?.label, '是否需要确认模具')
  assert.equal(requiredGridFields.has('sku'), false)
  assert.equal(requiredGridFields.has('needsMold'), true)
  assert.equal(requiredGridFields.has('style'), true)
  assert.equal(requiredGridFields.has('material'), true)
})

test('allows any file type in the DXF grid while keeping image checks', () => {
  assert.equal(gridAttachmentColumns.find((column) => column.slot === 'dxfFiles')?.accept, undefined)
  assert.doesNotThrow(() => validateGridAttachments([{ slot: 'dxfFiles', file: new File(['drawing'], 'drawing.pdf', { type: 'application/pdf' }) }]))
  assert.throws(() => validateGridAttachments([{ slot: 'customerLogos', file: new File(['logo'], 'logo.pdf', { type: 'application/pdf' }) }]), /仅支持图片文件/)
})

test('parses Excel TSV cells with quoted tabs and newlines', () => {
  assert.deepEqual(parseGridClipboard('SKU-1\t"样品"\t"需要\n激光"\nSKU-2\t大货\t正常'), [
    ['SKU-1', '样品', '需要\n激光'], ['SKU-2', '大货', '正常'],
  ])
})

test('pastes a grid into rows and preserves the full order type value', () => {
  const rows = pasteGridCells([newGridRow()], 0, 0, [
    ['SKU', '订单类型', '是否需要确认模具', '紧急程度', '下单数量', '生产要求'],
    ['A-1', '样品', '是', '正常交期', '2', '打样'],
    ['A-2', '大货', '否', '紧急', '10', '量产'],
  ])
  assert.equal(rows.length, 2)
  assert.deepEqual(rows.map((row) => row.orderType[0]), ['样品', '大货'])
  assert.deepEqual(rows.map((row) => row.needsMold), [null, false])
  assert.equal(rows[1].productionRequirements, '量产')
})

test('accepts both legacy SKU and business SKU clipboard headers', () => {
  const legacy = pasteGridCells([newGridRow()], 0, 0, [['SKU', '订单类型'], ['OLD-1', '样品']])
  const current = pasteGridCells([newGridRow()], 0, 0, [['业务SKU', '订单类型'], ['NEW-1', '大货']])
  assert.equal(legacy[0]!.sku, 'OLD-1')
  assert.equal(current[0]!.sku, 'NEW-1')
})

test('fills a selected column down without changing other fields', () => {
  const rows = pasteGridCells([newGridRow(), newGridRow(), newGridRow()], 0, 0, [['SKU-1']])
  const filled = fillGridDown(rows, 0, 2, 0)
  assert.deepEqual(filled.map((row) => row.sku), ['SKU-1', 'SKU-1', 'SKU-1'])
  assert.deepEqual(filled.map((row) => row.orderType), [[], [], []])
})

test('pastes and fills fixed material and style choices, rejecting unknown options', () => {
  const rows = pasteGridCells([newGridRow(), newGridRow()], 0, 0, [
    ['SKU', '款式', '材质'], ['A-1', '戒指', 'S925'],
  ])
  assert.equal(rows[0].style, '戒指')
  assert.equal(rows[0].material, 'S925')
  for (const key of ['style', 'material'] as const) {
    const column = gridColumns.findIndex((item) => item.key === key)
    assert.ok(column > 0)
    assert.equal(fillGridDown(rows, 0, 1, column)[1][key], rows[0][key])
  }
  assert.throws(() => pasteGridCells(rows, 0, 0, [['SKU', '材质'], ['A-1', '未知材质']]), /材质须为/)
  assert.throws(() => pasteGridCells(rows, 0, 0, [['SKU', '款式'], ['A-1', '未知款式']]), /款式须为/)
})

test('keeps the mold requirement only for bulk orders and accepts the old clipboard header', () => {
  const rows = pasteGridCells([newGridRow()], 0, 0, [['SKU', '订单类型', '是否需要确认模具', '紧急程度'], ['A-1', '大货', '是', '正常交期']])
  assert.equal(rows[0]!.needsMold, true)
  assert.equal(rows[0]!.urgency, '正常交期')
  const reversed = pasteGridCells([newGridRow()], 0, 0, [['是否需要确认模具', '订单类型'], ['否', '大货']])
  assert.equal(reversed[0]!.needsMold, false)
  const sample = pasteGridCells(rows, 0, 0, [['SKU', '订单类型', '是否需要模具'], ['A-1', '样品', '否']])
  assert.equal(sample[0]!.needsMold, null)
})

test('changing order type clears the mold choice so bulk must be confirmed explicitly', () => {
  const bulk = updateGridCell(newGridRow(), 'orderType', '大货')
  assert.equal(bulk.needsMold, null)
  const confirmed = updateGridCell(bulk, 'needsMold', '否')
  assert.equal(confirmed.needsMold, false)
  assert.equal(updateGridCell(confirmed, 'orderType', '样品').needsMold, null)
  assert.equal(updateGridCell(confirmed, 'orderType', '大货').needsMold, null)
})

test('keeps the canonical field order for paste and fill operations', () => {
  assert.deepEqual(gridColumns.slice(0, 6).map((column) => column.key), ['sku', 'orderType', 'needsCadConfirmation', 'needsMold', 'urgency', 'orderQuantity'])
  const rows = pasteGridCells([newGridRow()], 0, 0, [['SKU-1']])
  const pasted = pasteGridCells(rows, 0, 1, [['样品', '是', '否', '紧急']])
  assert.deepEqual(pasted[0]!.orderType, ['样品'])
  assert.equal(pasted[0]!.urgency, '紧急')
})

test('custom order includes attachments and normalizes stale or invalid preferences', () => {
  const columns = creationGridDisplayColumns('design_dev', ['productImages', 'supplierUnitPrice', 'productImages', 'salePrice', null, 'sku'])
  const ids = columns.map((column) => 'key' in column ? column.key : column.slot)
  assert.deepEqual(ids.slice(0, 3), ['productImages', 'supplierUnitPrice', 'sku'])
  assert.equal(ids.includes('salePrice' as never), false)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(ids.length, creationGridDisplayColumns('design_dev').length)
  assert.deepEqual(creationGridDisplayColumns('sales', { bad: true }), creationGridDisplayColumns('sales'))
})

test('headerless paste and fill follow the displayed order without moving existing values', () => {
  const order = ['supplierUnitPrice', 'sku', 'productImages', 'gramWeight']
  const rows = pasteGridCells([newGridRow(), newGridRow()], 0, 0, [['3.5', 'DESIGN-1', '', '2.1']], 'design_dev', order)
  assert.equal(rows[0]!.supplierUnitPrice, '3.5')
  assert.equal(rows[0]!.sku, 'DESIGN-1')
  assert.equal(rows[0]!.gramWeight, '2.1')
  const filled = fillGridDown(rows, 0, 1, 0, 'design_dev', order)
  assert.equal(filled[1]!.supplierUnitPrice, '3.5')
  assert.equal(filled[1]!.sku, '')
  assert.equal(rows[0]!.sku, 'DESIGN-1')
})

test('headers still map by field name after display order changes', () => {
  const rows = pasteGridCells([newGridRow()], 0, 1, [['SKU', '单价'], ['HEADER-1', '0']], 'design_dev', ['productImages', 'supplierUnitPrice', 'sku'])
  assert.equal(rows[0]!.sku, 'HEADER-1')
  assert.equal(rows[0]!.supplierUnitPrice, '0')
})

test('attachment fill follows its displayed column and preserves unrelated files', () => {
  const image = { slot: 'productImages' as const, file: new File(['product'], 'product.png', { type: 'image/png' }) }
  const packaging = { slot: 'packagingImages' as const, file: new File(['packaging'], 'packaging.png', { type: 'image/png' }) }
  const source = { ...newGridRow(), attachments: [image] }
  const target = { ...newGridRow(), attachments: [packaging] }
  const rows = fillGridDown([source, target], 0, 1, 0, 'design_dev', ['productImages', 'sku'])
  assert.deepEqual(rows[1]!.attachments, [packaging, image])
})
