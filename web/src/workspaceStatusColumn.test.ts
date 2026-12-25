import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { register } from 'tsx/esm/api'
import { quoteTableColumns, mergeQuoteColumnOrder } from './QuoteListControls'
import { laborFields, laborStatusOptions } from './laborTypes'

const ssr = register({ namespace: 'workspace-status-column', tsconfig: fileURLToPath(new URL('../tsconfig.app.json', import.meta.url)) })
after(() => ssr.unregister())
const { WorkspaceStatusCell } = await ssr.import('./WorkspaceStatusCell.tsx', import.meta.url) as typeof import('./WorkspaceStatusCell')
import { productionFields } from './productionWorkspaceTypes'
import { contractFields } from './contractTypes'
import { loadLaborColumns } from './useLaborColumns'
import { normalizeProductionColumns } from './productionPublicColumns'
import { normalizeProductionView } from './productionSavedViews'
import { productionCellDisplayValue } from './productionSkuDisplay'
import { productionCellInputValue } from './productionTableEditing'
import { applyWorkspaceStatusFilterDraft, workspaceStatusFilterDraft } from './workspaceStatusColumn'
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
  assert.equal(legacy.visible[0], 'status')
  assert.equal(legacy.visible.includes('orderStatus'), false)
  assert.deepEqual(legacy.filters, [{ field: 'orderStatus', values: ['已下发'] }])
  assert.deepEqual(legacy.sort, { field: 'orderStatus', direction: 'desc' })
})

test('production clipboard includes both statuses and preserves ambiguous order links', () => {
  const record = { status: '工费确认中', laborStatus: '老板审核', orderStatus: '已下发' } as ProductionListRecord
  for (const [orderStatus, expected] of [
    ['未下发', '待下发'],
    ['已下发', '已下发'],
    ['已变更', '变更待下发'],
    ['已撤回', '待提交变更'],
    [null, '—'], ['', '—'], [' \n ', '—'],
  ]) {
    const current = { ...record, orderStatus }
    assert.equal(productionCellDisplayValue('status', current), `工费终审中·${expected}`)
    assert.equal(productionCellInputValue('status', current), `工费终审中·${expected}`)
    assert.equal(current.orderStatus, orderStatus)
  }
  assert.equal(productionCellDisplayValue('status', { ...record, relatedQuoteAmbiguous: true }), '工费终审中·关联工费记录不唯一')
})

test('a combined status filter edits both parts together and preserves unrelated filters', () => {
  const current = [
    { field: 'status', values: ['工费确认中'] },
    { field: 'orderStatus', values: ['已下发'] },
    { field: 'sku', values: ['SKU-1'] },
  ]

  assert.deepEqual(workspaceStatusFilterDraft(current, 'status'), { values: ['工费确认中'], empty: undefined })
  assert.deepEqual(workspaceStatusFilterDraft(current, 'orderStatus'), { values: ['已下发'], empty: undefined })
  assert.deepEqual(applyWorkspaceStatusFilterDraft(current, 'status', {
    status: { values: ['老板审核'] },
    orderStatus: { values: ['合同已变更'], empty: undefined },
  }), [
    { field: 'sku', values: ['SKU-1'] },
    { field: 'status', values: ['老板审核'] },
    { field: 'orderStatus', values: ['合同已变更'] },
  ])
})

test('a combined status filter keeps empty modes and removes both parts when cleared', () => {
  const current = [
    { field: 'status', values: ['待确认供应商'] },
    { field: 'orderStatus', values: [], empty: 'empty' as const },
    { field: 'createdAt', values: ['2026-11-20'], operator: 'onOrAfter' as const },
  ]

  assert.deepEqual(workspaceStatusFilterDraft(current, 'orderStatus'), { values: [], empty: 'empty' })
  assert.deepEqual(applyWorkspaceStatusFilterDraft(current, 'status', {
    status: { values: [], empty: undefined },
    orderStatus: { values: [], empty: undefined },
  }), [{ field: 'createdAt', values: ['2026-11-20'], operator: 'onOrAfter' }])
})

test('labor voided status collapses duplicate 已作废·已作废 into a single danger status badge', () => {
  assert.equal(laborStatusOptions.includes('已作废'), true)
  const voidedHtml = renderToStaticMarkup(createElement(WorkspaceStatusCell, { workflow: '已作废', order: '已作废', tone: '已作废' }))
  assert.match(voidedHtml, /title="已作废"/)
  assert.doesNotMatch(voidedHtml, /已作废<span>·<\/span>/)
  assert.equal((voidedHtml.match(/已作废/g) ?? []).length >= 2, true)
  assert.doesNotMatch(voidedHtml, /data-workspace-order-status/)

  const activeHtml = renderToStaticMarkup(createElement(WorkspaceStatusCell, { workflow: '工费核算中', order: '已撤回', tone: '报价处理' }))
  assert.match(activeHtml, /工费核算中<span>·<\/span>/)
  assert.match(activeHtml, /待提交变更/)
})
