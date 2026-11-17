import assert from 'node:assert/strict'
import test from 'node:test'
import { quoteTableColumns, mergeQuoteColumnOrder } from './QuoteListControls'
import { laborFields } from './laborTypes'
import { productionFields } from './productionWorkspaceTypes'
import { contractFields } from './contractTypes'
import { loadLaborColumns } from './useLaborColumns'
import { normalizeProductionColumns } from './productionPublicColumns'
import { normalizeProductionView } from './productionSavedViews'
import { productionCellDisplayValue } from './productionSkuDisplay'
import { productionCellInputValue } from './productionTableEditing'
import type { ProductionListRecord } from './productionWorkspaceTypes'

test('three workspaces expose a single leading status field while contract fields stay independent', () => {
  for (const [fields, primary] of [[quoteTableColumns, 'status'], [laborFields, 'laborStatus'], [productionFields, 'status']] as const) {
    assert.equal(fields[0].id, primary)
    assert.equal(fields[0].label, '状态')
    assert.equal(fields.some((field) => field.id === 'orderStatus'), false)
  }
  assert.equal(contractFields.find((field) => field.id === 'contractStatus')?.label, '流程状态')
})

test('legacy quote and labor preferences cannot hide or move the leading status field', () => {
  const quote = mergeQuoteColumnOrder(['sku', 'orderStatus', 'image', 'status'])
  assert.equal(quote[0], 'status')
  assert.equal(quote.includes('orderStatus'), false)
  const labor = loadLaborColumns(() => JSON.stringify({ order: ['sku', 'orderStatus', 'laborStatus'], hidden: ['laborStatus', 'supplier'] }))
  assert.equal(labor.order[0], 'laborStatus')
  assert.equal(labor.visible[0], 'laborStatus')
  assert.equal(labor.order.includes('orderStatus'), false)
  assert.equal(labor.visible.includes('supplier'), false)
})

test('public and personal production columns always show and freeze status first', () => {
  const stale = { order: ['image', 'orderStatus', 'sku', 'status'], visible: ['sku', 'image', 'orderStatus'], frozen: ['sku', 'image'] }
  for (const normalize of [normalizeProductionColumns, normalizeProductionView]) {
    const next = normalize(stale)
    assert.equal(next.order[0], 'status')
    assert.equal(next.visible[0], 'status')
    assert.deepEqual(next.frozen, ['status', 'sku', 'image'])
    assert.equal(next.order.includes('orderStatus'), false)
    assert.equal(next.visible.includes('orderStatus'), false)
    assert.deepEqual(normalize({ ...stale, frozen: [] }).frozen, ['status'])
    assert.deepEqual(normalize({ ...stale, frozen: ['orderStatus'] }).frozen, ['status'])
  }
  const legacy = normalizeProductionView({
    order: productionFields.map((field) => field.id), visible: ['orderStatus'], frozen: [],
    filters: [{ field: 'orderStatus', values: ['已下发'] }], sort: { field: 'orderStatus', direction: 'desc' },
  })
  assert.deepEqual(legacy.visible, ['status'])
  assert.deepEqual(legacy.filters, [{ field: 'orderStatus', values: ['已下发'] }])
  assert.deepEqual(legacy.sort, { field: 'orderStatus', direction: 'desc' })
})

test('production clipboard includes both statuses and preserves ambiguous order links', () => {
  const record = { status: '工费确认中', laborStatus: '老板审核', orderStatus: '已下发' } as ProductionListRecord
  for (const [orderStatus, expected] of [
    ['未下发', '未下发供应商'],
    ['已下发', '已下发供应商'],
    ['已变更', '合同已变更'],
    ['已撤回', '撤回工费审核'],
    [null, '—'], ['', '—'], [' \n ', '—'],
  ]) {
    const current = { ...record, orderStatus }
    assert.equal(productionCellDisplayValue('status', current), `老板审核工费·${expected}`)
    assert.equal(productionCellInputValue('status', current), `老板审核工费·${expected}`)
    assert.equal(current.orderStatus, orderStatus)
  }
  assert.equal(productionCellDisplayValue('status', { ...record, relatedQuoteAmbiguous: true }), '老板审核工费·关联工费记录不唯一')
})
