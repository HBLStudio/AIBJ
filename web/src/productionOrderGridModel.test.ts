import assert from 'node:assert/strict'
import test from 'node:test'
import { creationGridColumns, creationGridDisplayColumns, fillGridDown, gridAttachmentColumns, gridColumns, newGridRow, parseGridClipboard, pasteGridCells, requiredGridFields, updateGridCell, validateGridAttachments } from './productionOrderGridModel'

test('the shared default still rejects large product images for labor entry', () => {
  const large = new File([new Uint8Array(17 * 1024 * 1024)], 'large.png', { type: 'image/png' })
  assert.throws(() => validateGridAttachments([{ slot: 'productImages', file: large }]), /16MB/)
  const source = { ...newGridRow(), attachments: [{ slot: 'productImages' as const, file: large }] }
  const rows = fillGridDown([source, newGridRow()], 0, 1, 0, 'sales', ['productImages'])
  assert.equal(rows[1].attachments![0].file, large)
  assert.throws(() => fillGridDown([source, newGridRow()], 0, 1, 0, 'quoter', ['productImages']), /16MB/)
})

test('product images have no byte limit while other attachments retain their existing limit', () => {
  const bytes = new Uint8Array(17 * 1024 * 1024)
  const large = new File([bytes], 'large.png', { type: 'image/png' })
  assert.doesNotThrow(() => validateGridAttachments([{ slot: 'productImages', file: large }], { unlimitedProductImages: true }))
  assert.doesNotThrow(() => validateGridAttachments([{ slot: 'productImages', file: large }, { slot: 'customerLogos', file: new File(['logo'], 'logo.png', { type: 'image/png' }) }], { unlimitedProductImages: true }))
  assert.throws(() => validateGridAttachments([{ slot: 'customerLogos', file: large }]), /16MB/)
  assert.throws(() => validateGridAttachments(Array.from({ length: 11 }, () => ({ slot: 'productImages' as const, file: large }))), /最多 10/)
})

test('boolean clipboard headers accept both new labels and historical question prefixes', () => {
  for (const [cad, mold] of [['需要确认CAD', '需要确认版种'], ['是否需要确认CAD', '是否需要确认版种'], ['是否需要确认 CAD', '是否需要版种']]) {
    const [row] = pasteGridCells([newGridRow()], 0, 0, [['订单类型', cad, mold], ['大货', '否', '是']])
    assert.equal(row.needsCadConfirmation, false)
    assert.equal(row.needsMold, true)
  }
})

test('old and new business remark clipboard headers use the unchanged remark key', () => {
  for (const label of ['备注', '业务备注', '生产单业务备注']) {
    const [row] = pasteGridCells([newGridRow()], 0, 0, [['业务SKU', label], ['REMARK-01', '业务说明']])
    assert.equal(row.remark, '业务说明')
    assert.equal(row.sku, 'REMARK-01')
  }
  assert.equal(creationGridDisplayColumns('sales').find((column) => 'key' in column && column.key === 'remark')?.label, '生产单业务备注')
  assert.equal(creationGridColumns('design_dev').find((column) => column.key === 'supplierNote')?.label, '供应商备注')
})

test('sales creation follows the requested field order with optional handler assignment', () => {
  const defaultColumns = creationGridDisplayColumns('sales')
  assert.deepEqual(defaultColumns.map((column) => 'key' in column ? column.key : column.slot), [
    'sku', 'productionRequirements', 'mabangOrder', 'quoteDetails', 'productImages', 'customerLogos', 'dxfFiles', 'handlerId',
    'style', 'material', 'orderType', 'urgency', 'needsMold', 'needsCadConfirmation', 'needsProductImages', 'orderQuantity', 'expectedQuantity',
    'salePrice', 'saleCurrency', 'customerVersionFee', 'remark',
  ])
  assert.equal(defaultColumns[1]?.label, '业务生产要求')
  const savedColumns = creationGridDisplayColumns('sales', ['productImages', 'sku'])
  assert.deepEqual(savedColumns.slice(0, 4).map((column) => 'key' in column ? column.key : column.slot), ['productImages', 'sku', 'productionRequirements', 'mabangOrder'])
  assert.equal(creationGridColumns('sales').some(({ key }) => key === 'handlerId'), true)
  assert.equal(creationGridColumns('design_dev').some(({ key }) => key === 'handlerId'), false)
  assert.equal(creationGridColumns('quoter').some(({ key }) => key === 'handlerId'), false)
  assert.equal(creationGridColumns('design_dev').find(({ key }) => key === 'productionRequirements')?.label, '生产要求')
  assert.equal(creationGridColumns('quoter').find(({ key }) => key === 'productionRequirements')?.label, '生产要求')
  assert.equal(requiredGridFields.has('handlerId'), false)
  assert.equal(newGridRow().handlerId, '')
})

test('accepts legacy production requirement headers after the display label changes', () => {
  for (const label of ['生产要求', '生产要求（业务填写）', '业务生产要求']) {
    const [row] = pasteGridCells([newGridRow()], 0, 0, [['业务SKU', label], ['REQ-01', '客户指定工艺']])
    assert.equal(row.productionRequirements, '客户指定工艺')
  }
})

test('handler names and union IDs paste to eligible IDs and fill down independently', () => {
  const handlers = [{ unionId: 'on_follower_1', name: '跟单甲' }, { unionId: 'on_follower_2', name: '跟单乙' }]
  const rows = pasteGridCells([newGridRow(), newGridRow()], 0, 0, [['业务SKU', '跟单员'], ['A-1', '跟单甲']], 'sales', undefined, handlers)
  assert.equal(rows[0]!.handlerId, 'on_follower_1')
  const column = creationGridDisplayColumns('sales').findIndex((item) => 'key' in item && item.key === 'handlerId')
  const filled = fillGridDown(rows, 0, 1, column)
  assert.equal(filled[1]!.handlerId, 'on_follower_1')
  assert.equal(filled[1]!.sku, '')
  const byId = pasteGridCells(rows, 1, column, [['on_follower_2']], 'sales', undefined, handlers)
  assert.equal(byId[1]!.handlerId, 'on_follower_2')
  assert.equal(pasteGridCells(rows, 1, column, [['   ']], 'sales', undefined, handlers)[1]!.handlerId, '')
  assert.throws(() => pasteGridCells(rows, 1, column, [['未知人员']], 'sales', undefined, handlers), /跟单员须从名单中选择/)
  assert.throws(() => pasteGridCells(rows, 1, column, [['跟单甲']], 'sales', undefined, [...handlers, { unionId: 'on_duplicate', name: '跟单甲' }]), /同名人员/)
  assert.equal(rows[1]!.handlerId, '')
})

test('shows business SKU as optional while keeping material and style required', () => {
  assert.equal(gridColumns.find((column) => column.key === 'sku')?.label, '业务SKU')
  assert.equal(gridColumns.find((column) => column.key === 'needsMold')?.label, '需要确认版种')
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
    ['SKU', '订单类型', '需要确认版种', '紧急程度', '下单数量', '生产要求'],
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
    const column = creationGridDisplayColumns('sales').findIndex((item) => 'key' in item && item.key === key)
    assert.ok(column > 0)
    assert.equal(fillGridDown(rows, 0, 1, column)[1][key], rows[0][key])
  }
  assert.throws(() => pasteGridCells(rows, 0, 0, [['SKU', '材质'], ['A-1', '未知材质']]), /材质须为/)
  assert.throws(() => pasteGridCells(rows, 0, 0, [['SKU', '款式'], ['A-1', '未知款式']]), /款式须为/)
})

test('keeps the mold requirement only for bulk orders and accepts the old clipboard header', () => {
  const rows = pasteGridCells([newGridRow()], 0, 0, [['SKU', '订单类型', '需要确认版种', '紧急程度'], ['A-1', '大货', '是', '正常交期']])
  assert.equal(rows[0]!.needsMold, true)
  assert.equal(rows[0]!.urgency, '正常交期')
  const reversed = pasteGridCells([newGridRow()], 0, 0, [['需要确认版种', '订单类型'], ['否', '大货']])
  assert.equal(reversed[0]!.needsMold, false)
  const sample = pasteGridCells(rows, 0, 0, [['SKU', '订单类型', '是否需要版种'], ['A-1', '样品', '否']])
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

test('headerless paste follows the requested order for adjacent workflow fields', () => {
  assert.deepEqual(gridColumns.slice(0, 7).map((column) => column.key), ['sku', 'orderType', 'needsCadConfirmation', 'needsProductImages', 'needsMold', 'urgency', 'orderQuantity'])
  const rows = pasteGridCells([newGridRow()], 0, 0, [['SKU-1']])
  const start = creationGridDisplayColumns('sales').findIndex((item) => 'key' in item && item.key === 'orderType')
  const pasted = pasteGridCells(rows, 0, start, [['大货', '紧急', '否', '是', '否', '20']])
  assert.deepEqual(pasted[0]!.orderType, ['大货'])
  assert.equal(pasted[0]!.urgency, '紧急')
  assert.equal(pasted[0]!.needsMold, false)
  assert.equal(pasted[0]!.needsCadConfirmation, true)
  assert.equal(pasted[0]!.needsProductImages, false)
  assert.equal(pasted[0]!.orderQuantity, '20')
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
