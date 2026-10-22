import assert from 'node:assert/strict'
import test from 'node:test'
import { applyReferenceColumnFilter } from './quote-detail-model'
import { canFilterQuoteColumn, columnFilterValueLabel, materialStyleFilterMeta, mergeFilterOptions, resolveColumnFilterType } from './QuoteListColumnFilter'

test('resolves numeric and image column filter types from labels even when meta says text', () => {
  assert.equal(resolveColumnFilterType('单价(CNY)', { field: '单价(CNY)', type: 'text', options: [] }), 'number')
  assert.equal(resolveColumnFilterType('图片', { field: '图片', type: 'text', options: [] }), 'image')
  assert.equal(resolveColumnFilterType('规格', { field: '规格', type: 'text', options: [] }), 'text')
  assert.equal(resolveColumnFilterType('image'), 'image')
  assert.equal(resolveColumnFilterType('purchaseCost', { field: 'purchaseCost', type: 'number', options: [] }), 'number')
  assert.equal(resolveColumnFilterType('submittedAt'), 'date')
  assert.equal(resolveColumnFilterType('reviewSubmittedAt'), 'date')
  assert.equal(resolveColumnFilterType('创建人'), 'select')
  assert.equal(resolveColumnFilterType('最后修改人', { field: '最后修改人', type: 'text', options: [] }), 'select')
  assert.equal(resolveColumnFilterType('创建时间'), 'date')
  assert.equal(resolveColumnFilterType('最后修改时间', { field: '最后修改时间', type: 'text', options: [] }), 'date')
  assert.equal(resolveColumnFilterType('materialStyle'), 'materialStyle')
  assert.equal(canFilterQuoteColumn('progress'), true)
  assert.equal(canFilterQuoteColumn('submittedAt'), true)
  assert.equal(canFilterQuoteColumn('status'), true)
  assert.deepEqual(mergeFilterOptions(['业务确认', '报价审核', '审核通过', '退回业务'], []), ['业务确认', '报价审核', '审核通过', '退回业务'])
  assert.deepEqual(
    mergeFilterOptions(['业务确认', '报价审核', '审核通过', '退回业务'], ['业务确认', '自定义状态']),
    ['业务确认', '报价审核', '审核通过', '退回业务', '自定义状态'],
  )
  assert.equal(resolveColumnFilterType('customer', { field: 'materialStyle', type: 'dualSelect', options: [] }), 'materialStyle')
})

test('formats applied column filter chips for number, date and image modes', () => {
  assert.equal(columnFilterValueLabel({ values: [], empty: 'empty' }, 'image'), '为空')
  assert.equal(columnFilterValueLabel({ values: [], empty: 'not_empty' }, 'image'), '不为空')
  assert.equal(columnFilterValueLabel({ values: ['1.5'], operator: 'greaterThan' }, 'number'), '大于 1.5')
  assert.equal(columnFilterValueLabel({ values: ['1', '3'], operator: 'between' }, 'number'), '1 至 3')
  assert.equal(columnFilterValueLabel({ values: ['2026-09-01'], operator: 'onOrAfter' }, 'date'), '从 2026-09-01 起')
  assert.equal(columnFilterValueLabel({ values: ['锆石'] }, 'text'), '锆石')
  assert.equal(columnFilterValueLabel({ values: ['S925'], secondaryValues: ['戒指'] }, 'materialStyle'), 'S925 · 戒指')
  assert.equal(columnFilterValueLabel({ values: ['S925', '10K'] }, 'materialStyle'), 'S925、10K')
  assert.equal(columnFilterValueLabel({ values: [], secondaryValues: ['戒指'] }, 'dualSelect'), '戒指')
})

test('keeps material and style candidates fixed to the shared option lists', () => {
  assert.deepEqual(mergeFilterOptions(['S925', '9K'], ['S925', '定制金', '']), ['S925', '9K', '定制金'])
  const meta = materialStyleFilterMeta([
    { field: 'material', options: ['定制金'] },
    { field: 'style', options: ['胸针'] },
  ])
  assert.equal(meta.field, 'materialStyle')
  assert.equal(meta.type, 'materialStyle')
  assert.ok(meta.options.includes('S925'))
  assert.equal(meta.options.includes('定制金'), false)
  assert.ok(meta.secondaryOptions?.includes('戒指'))
  assert.equal(meta.secondaryOptions?.includes('胸针'), false)
})

test('keeps number operators and date operators on matching reference columns', () => {
  assert.deepEqual(
    applyReferenceColumnFilter([], '单价(CNY)', { values: ['1.5'], operator: 'greaterThan' }),
    [{ field: '单价(CNY)', values: ['1.5'], operator: 'greaterThan' }],
  )
  assert.deepEqual(
    applyReferenceColumnFilter([{ field: '单价(CNY)', values: ['1.5'], operator: 'greaterThan' }], '单价(CNY)', { values: ['2026-09-01'], operator: 'onOrAfter' }),
    [{ field: '单价(CNY)', values: ['2026-09-01'] }],
  )
  assert.deepEqual(
    applyReferenceColumnFilter([], '创建时间', { values: ['2026-09-01'], operator: 'onOrAfter' }),
    [{ field: '创建时间', values: ['2026-09-01'], operator: 'onOrAfter' }],
  )
  assert.deepEqual(
    applyReferenceColumnFilter([], '图片', { values: [], empty: 'not_empty' }),
    [{ field: '图片', values: [], empty: 'not_empty' }],
  )
  assert.deepEqual(applyReferenceColumnFilter([{ field: '图片', values: [], empty: 'not_empty' }], '图片', { values: [] }), [])
})
