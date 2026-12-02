import assert from 'node:assert/strict'
import test from 'node:test'
import {
  defaultQuoteColumnOrder,
  formatQuoteListMoney,
  formatQuoteListNumber,
  formatQuoteMaterialStyle,
  mergeQuoteColumnOrder,
  quoteColumnHeaderMinWidth,
  quoteTableColumns,
  QUOTE_LIST_DATETIME_COLUMN_MIN_WIDTH,
} from './QuoteListControls'

test('rounds quote list money to two decimals and keeps empty cells blank', () => {
  assert.equal(formatQuoteListMoney('105.211616'), '¥105.21')
  assert.equal(formatQuoteListMoney(1233.24), '¥1233.24')
  assert.equal(formatQuoteListMoney(0), '¥0.00')
  assert.equal(formatQuoteListMoney('0.00'), '¥0.00')
  assert.equal(formatQuoteListMoney(null), '—')
  assert.equal(formatQuoteListMoney(''), '—')
})

test('rounds quote list weights to two decimals and keeps empty cells blank', () => {
  assert.equal(formatQuoteListNumber(5.16755), '5.17')
  assert.equal(formatQuoteListNumber('9.2'), '9.2')
  assert.equal(formatQuoteListNumber(50), '50')
  assert.equal(formatQuoteListNumber(null), '—')
  assert.equal(formatQuoteListNumber(''), '—')
})

test('joins quote list material and style without spaces', () => {
  assert.equal(formatQuoteMaterialStyle('S925', '戒指'), 'S925·戒指')
  assert.equal(formatQuoteMaterialStyle(' 铜 ', '耳钉'), '铜·耳钉')
  assert.equal(formatQuoteMaterialStyle('S925', ''), 'S925')
  assert.equal(formatQuoteMaterialStyle('', '戒指'), '戒指')
  assert.equal(formatQuoteMaterialStyle(null, '  '), '')
  assert.equal(formatQuoteMaterialStyle('S925', '套链（链条+吊坠）'), 'S925·套链（链条+吊坠）')
})

test('sizes quote list columns so headers and datetimes stay on one line', () => {
  for (const column of quoteTableColumns) {
    assert.ok(
      column.width >= quoteColumnHeaderMinWidth(column.label),
      `${column.label} width ${column.width} is below header minimum ${quoteColumnHeaderMinWidth(column.label)}`,
    )
  }
  assert.equal(quoteTableColumns.find((column) => column.id === 'submittedAt')?.width, QUOTE_LIST_DATETIME_COLUMN_MIN_WIDTH)
  assert.ok((quoteTableColumns.find((column) => column.id === 'reviewSubmittedAt')?.width ?? 0) >= QUOTE_LIST_DATETIME_COLUMN_MIN_WIDTH)
  assert.ok((quoteTableColumns.find((column) => column.id === 'approvedAt')?.width ?? 0) >= QUOTE_LIST_DATETIME_COLUMN_MIN_WIDTH)
  assert.equal(quoteTableColumns.find((column) => column.id === 'reviewSubmittedAt')?.label, '业务提交时间')
  assert.equal(quoteTableColumns.find((column) => column.id === 'progress')?.label, '流程进度')
  assert.equal(quoteTableColumns.find((column) => column.id === 'progress')?.type, 'progress')
  assert.equal(quoteTableColumns.find((column) => column.id === 'progress')?.width, 420)
  assert.ok(defaultQuoteColumnOrder.indexOf('progress') === defaultQuoteColumnOrder.indexOf('quoter') + 1)
  assert.ok(defaultQuoteColumnOrder.indexOf('submittedAt') === defaultQuoteColumnOrder.indexOf('progress') + 1)
  assert.ok(defaultQuoteColumnOrder.indexOf('reviewSubmittedAt') === defaultQuoteColumnOrder.indexOf('submittedAt') + 1)
  assert.ok((quoteTableColumns.find((column) => column.id === 'purchaseCost')?.width ?? 0) >= quoteColumnHeaderMinWidth('采购成本'))
  assert.equal(quoteTableColumns.find((column) => column.id === 'image')?.label, '产品图')
  assert.equal(quoteTableColumns.find((column) => column.id === 'materialStyle')?.label, '材质·款式')
  assert.equal(quoteTableColumns.find((column) => column.id === 'sku')?.label, 'SKU')
  const columnIds = quoteTableColumns.map((column) => column.id as string)
  assert.equal(columnIds.includes('material') || columnIds.includes('style'), false)
  assert.ok(columnIds.indexOf('sku') > columnIds.indexOf('materialStyle'))
})

test('inserts newly added quote columns after their default neighbors', () => {
  assert.deepEqual(mergeQuoteColumnOrder([]), defaultQuoteColumnOrder)
  assert.deepEqual(
    mergeQuoteColumnOrder(['image', 'materialStyle', 'description', 'customer', 'status']),
    ['status', 'image', 'materialStyle', 'cadImages', 'sku', 'legacySystemId', 'description', 'customer', 'salesperson', 'quoter', 'progress', 'submittedAt', 'reviewSubmittedAt', 'approvedAt', 'totalWeight', 'metalPrice', 'purchaseCost', 'designFees'],
  )
  assert.equal(quoteTableColumns.find((column) => column.id === 'legacySystemId')?.label, '旧报价ID')
  assert.equal(quoteTableColumns.find((column) => column.id === 'status')?.label, '状态')
  assert.equal(quoteTableColumns.some((column) => column.id === 'orderStatus'), false)
  assert.equal(quoteTableColumns.find((column) => column.id === 'quoter')?.label, '报价员')
  assert.equal(quoteTableColumns.find((column) => column.id === 'quoter')?.type, 'person')
  assert.ok(defaultQuoteColumnOrder.indexOf('quoter') === defaultQuoteColumnOrder.indexOf('salesperson') + 1)
  assert.deepEqual(
    mergeQuoteColumnOrder(['image', 'materialStyle', 'sku', 'legacySystemId', 'description', 'customer', 'status', 'salesperson', 'submittedAt', 'approvedAt', 'totalWeight', 'metalPrice', 'purchaseCost', 'designFees']),
    defaultQuoteColumnOrder,
  )
})
