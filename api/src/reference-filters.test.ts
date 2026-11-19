import assert from 'node:assert/strict'
import test from 'node:test'
import { formatReferenceFieldValue, isReferenceDateField, isReferenceImageField, isReferenceNumericField, isUnitWeightField, referenceColumnFilterType, storedSpecificationFilterValue } from '../../shared/reference-field-types.js'
import { parseReferenceCascadeFilters, parseReferenceColumnFilters, parseReferenceSortRules } from './reference-filters.js'

test('parses bounded reference cascade filters and normalizes strings', () => {
  assert.deepEqual(parseReferenceCascadeFilters('[{"field":" 材质 ","value":" 银 "}]'), [{ field: '材质', value: '银' }])
  assert.deepEqual(parseReferenceCascadeFilters(undefined), [])
  assert.deepEqual(parseReferenceCascadeFilters('[]'), [])
})

test('rejects malformed or duplicate reference cascade filters', () => {
  assert.equal(parseReferenceCascadeFilters('{"field":"材质","value":"银"}'), null)
  assert.equal(parseReferenceCascadeFilters('[{"field":"","value":"银"}]'), null)
  assert.equal(parseReferenceCascadeFilters('[{"field":"材质","value":"银"}, {"field":"材质","value":"金"}]'), null)
  assert.equal(parseReferenceCascadeFilters(`[{"field":"材质","value":"${'x'.repeat(241)}"}]`), null)
  assert.equal(parseReferenceCascadeFilters('x'.repeat(8_001)), null)
})

test('parses and deduplicates bounded reference column filters', () => {
  assert.deepEqual(parseReferenceColumnFilters('[{"field":"材质","values":[" 银 ","银"],"empty":"not_empty"}]'), [{ field: '材质', values: ['银'], empty: 'not_empty' }])
  assert.deepEqual(parseReferenceColumnFilters('[{"field":"规格","values":[],"empty":"empty"}]'), [{ field: '规格', values: [], empty: 'empty' }])
})

test('allows repeated reference fields for ranges and OR conditions', () => {
  assert.deepEqual(
    parseReferenceColumnFilters('[{"field":"商品名","values":["珍珠"]},{"field":"商品名","values":["贝珠"]}]'),
    [{ field: '商品名', values: ['珍珠'] }, { field: '商品名', values: ['贝珠'] }],
  )
})

test('parses dynamic reference multi-sort rules and keeps their priority', () => {
  assert.deepEqual(
    parseReferenceSortRules('[{"field":"创建时间","direction":"desc"},{"field":"单价(CNY)","direction":"asc"}]'),
    [{ field: '创建时间', direction: 'desc' }, { field: '单价(CNY)', direction: 'asc' }],
  )
  assert.equal(parseReferenceSortRules('[{"field":"创建时间","direction":"asc"},{"field":"创建时间","direction":"desc"}]'), null)
})

test('strips display-only mm from specification filter values', () => {
  assert.equal(storedSpecificationFilterValue('规格', '8*10mm'), '8*10')
  assert.equal(storedSpecificationFilterValue('规格', '8*10MM'), '8*10')
  assert.equal(storedSpecificationFilterValue('规格', '8*10'), '8*10')
  assert.equal(storedSpecificationFilterValue('石头规格', '8*10mm'), '8*10')
  assert.equal(storedSpecificationFilterValue('石头材质', '锆石'), '锆石')
})

test('classifies numeric and image reference columns by field labels', () => {
  assert.equal(isReferenceNumericField('单价(CNY)'), true)
  assert.equal(isReferenceNumericField('单位重量(g)'), true)
  assert.equal(isUnitWeightField('单位重量(g)'), true)
  assert.equal(isUnitWeightField('单位重量'), true)
  assert.equal(isUnitWeightField('石头重量(ct)'), false)
  assert.equal(isReferenceNumericField('每颗单价'), true)
  assert.equal(isReferenceNumericField('每厘米单价'), true)
  assert.equal(isReferenceNumericField('损耗'), true)
  assert.equal(isReferenceNumericField('石头粒数'), true)
  assert.equal(isReferenceNumericField('整条长度/CM'), true)
  assert.equal(isReferenceNumericField('规格'), false)
  assert.equal(isReferenceNumericField('链条规格'), false)
  assert.equal(isReferenceNumericField('长度单位'), false)
  assert.equal(isReferenceNumericField('长度(inch)'), true)
  assert.equal(isReferenceDateField('采购日期'), true)
  assert.equal(isReferenceDateField('创建时间'), false)
  assert.equal(referenceColumnFilterType('采购日期'), 'date')
  assert.equal(formatReferenceFieldValue('每颗单价', '5.25714285714286'), '5.26')
  assert.equal(formatReferenceFieldValue('每厘米单价', '5.11111111111111'), '5.11')
  assert.equal(formatReferenceFieldValue('单位重量(g)', '0.02'), '0.020')
  assert.equal(formatReferenceFieldValue('单位重量(g)', '0.032'), '0.032')
  assert.equal(formatReferenceFieldValue('单位重量', '7.69'), '7.690')
  assert.equal(formatReferenceFieldValue('商品名', '5.25714285714286'), '5.25714285714286')
  assert.equal(isReferenceImageField('图片'), true)
  assert.equal(isReferenceImageField('实物图片'), true)
  assert.equal(isReferenceImageField('图样'), true)
  assert.equal(isReferenceImageField('单价(CNY)'), false)
  assert.equal(isReferenceNumericField('电镀费'), true)
  assert.equal(isReferenceNumericField('预估金重'), true)
  assert.equal(isReferenceNumericField('补口费/克'), true)
  assert.equal(isReferenceNumericField('计算金重'), true)
  assert.equal(isReferenceNumericField('折足重'), true)
  assert.equal(isReferenceNumericField('补口费'), true)
  assert.equal(isReferenceNumericField('确认工费'), true)
  assert.equal(isReferenceNumericField('SKU'), false)
  assert.equal(isReferenceNumericField('图样'), false)
  assert.equal(referenceColumnFilterType('单价(CNY)', 'text'), 'number')
  assert.equal(referenceColumnFilterType('单价(CNY)', 'select'), 'number')
  assert.equal(referenceColumnFilterType('图片', 'text'), 'image')
  assert.equal(referenceColumnFilterType('规格', 'text'), 'text')
  assert.equal(referenceColumnFilterType('创建人'), 'select')
  assert.equal(referenceColumnFilterType('最后修改人', 'text'), 'select')
  assert.equal(referenceColumnFilterType('创建时间'), 'date')
  assert.equal(referenceColumnFilterType('最后修改时间', 'text'), 'date')
})

test('parses numeric comparison and image emptiness reference column filters', () => {
  assert.deepEqual(parseReferenceColumnFilters('[{"field":"单价(CNY)","values":["1.5"],"operator":"greaterThan"}]'), [
    { field: '单价(CNY)', values: ['1.5'], operator: 'greaterThan' },
  ])
  assert.deepEqual(parseReferenceColumnFilters('[{"field":"单价(CNY)","values":["1.5"]}]'), [
    { field: '单价(CNY)', values: ['1.5'], operator: 'equals' },
  ])
  assert.deepEqual(parseReferenceColumnFilters('[{"field":"单价(CNY)","values":["1.5","1.5"],"operator":"between"}]'), [
    { field: '单价(CNY)', values: ['1.5', '1.5'], operator: 'between' },
  ])
  assert.deepEqual(parseReferenceColumnFilters('[{"field":"图片","values":[],"empty":"not_empty"}]'), [
    { field: '图片', values: [], empty: 'not_empty' },
  ])
  assert.deepEqual(parseReferenceColumnFilters('[{"field":"重复判断","values":[],"empty":"not_empty"}]'), [
    { field: '重复判断', values: [], empty: 'not_empty' },
  ])
  assert.equal(parseReferenceColumnFilters('[{"field":"重复判断","values":["!"]}]'), null)
  assert.deepEqual(parseReferenceColumnFilters('[{"field":"单价(CNY)","values":[],"empty":"empty"}]'), [
    { field: '单价(CNY)', values: [], empty: 'empty' },
  ])
  assert.equal(parseReferenceColumnFilters('[{"field":"图片","values":["锆石"]}]'), null)
  assert.equal(parseReferenceColumnFilters('[{"field":"单价(CNY)","values":["abc"]}]'), null)
  assert.equal(parseReferenceColumnFilters('[{"field":"规格","values":["1.5"],"operator":"greaterThan"}]'), null)
  assert.deepEqual(parseReferenceColumnFilters('[{"field":"创建时间","values":["2026-09-01"],"operator":"onOrAfter"}]'), [
    { field: '创建时间', values: ['2026-09-01'], operator: 'onOrAfter' },
  ])
  assert.deepEqual(parseReferenceColumnFilters('[{"field":"最后修改时间","values":["2026-09-01","2026-09-15"],"operator":"between"}]'), [
    { field: '最后修改时间', values: ['2026-09-01', '2026-09-15'], operator: 'between' },
  ])
  assert.deepEqual(parseReferenceColumnFilters('[{"field":"创建时间","values":["2026-09-23","2026-09-23"],"operator":"between"}]'), [
    { field: '创建时间', values: ['2026-09-23', '2026-09-23'], operator: 'between' },
  ])
  assert.deepEqual(parseReferenceColumnFilters('[{"field":"创建人","values":["黄彬琳"]}]'), [
    { field: '创建人', values: ['黄彬琳'] },
  ])
  assert.equal(parseReferenceColumnFilters('[{"field":"创建时间","values":["1.5"],"operator":"greaterThan"}]'), null)
  assert.equal(parseReferenceColumnFilters('[{"field":"创建人","values":["黄彬琳"],"operator":"onOrAfter"}]'), null)
})

test('rejects malformed or oversized reference column filters', () => {
  assert.equal(parseReferenceColumnFilters('[{"field":"材质","values":[]}]'), null)
  assert.equal(parseReferenceColumnFilters('[{"field":"材质","values":[1]}]'), null)
  assert.equal(parseReferenceColumnFilters('[{"field":"材质","values":["x"],"empty":"unknown"}]'), null)
  assert.equal(parseReferenceColumnFilters(`[{"field":"材质","values":["${'x'.repeat(241)}"]}]`), null)
  assert.equal(parseReferenceColumnFilters(`[${Array.from({ length: 13 }, (_, index) => `{"field":"f${index}","values":["x"]}`).join(',')}]`), null)
})

test('accepts the chain screenshot and stone select operators sent by the workspace', () => {
  for (const filters of [
    [
      { field: '金属材质', values: ['S925'], operator: 'equals' },
      { field: '链条名称', values: ['40车花十字链'], operator: 'contains' },
    ],
    [
      { field: '石头材质', values: ['锆石'], operator: 'equals' },
      { field: '石头形状', values: ['圆形'], operator: 'equals' },
    ],
  ]) {
    assert.deepEqual(parseReferenceColumnFilters(JSON.stringify(filters)), filters)
  }
})

test('keeps text negation, multiple choices and zero without interpreting them as numbers', () => {
  for (const operator of ['equals', 'notEquals', 'contains', 'notContains']) {
    assert.deepEqual(parseReferenceColumnFilters(JSON.stringify([
      { field: '链条名称', values: [' 0 ', '40车花十字链', '0'], operator },
    ])), [{ field: '链条名称', values: ['0', '40车花十字链'], operator }])
  }
  assert.deepEqual(parseReferenceColumnFilters('[{"field":"单价(CNY)","values":["0"],"operator":"equals"}]'), [
    { field: '单价(CNY)', values: ['0'], operator: 'equals' },
  ])
})

test('still rejects unsupported operators and incomplete workspace conditions', () => {
  for (const filter of [
    { field: '', values: ['S925'], operator: 'equals' },
    { field: '金属材质', values: ['S925'], operator: 'greaterThan' },
    { field: '金属材质', values: ['S925'], operator: 'before' },
    { field: '金属材质', values: ['S925'], operator: 'execute' },
    { field: '金属材质', values: ['   '], operator: 'contains' },
    { field: '单价(CNY)', values: ['0'], operator: 'contains' },
    { field: '图片', values: ['x'], operator: 'equals' },
    { field: '创建时间', values: ['2026-11-19'], operator: 'contains' },
    { field: '采购日期', values: ['2026-11-19'], operator: 'contains' },
    { field: '采购日期', values: ['0'], operator: 'equals' },
    { field: '图片', values: [], empty: 'empty', operator: 'contains' },
  ]) assert.equal(parseReferenceColumnFilters(JSON.stringify([filter])), null)
})

test('business dates retain their date comparisons when text operators are supported', () => {
  assert.deepEqual(parseReferenceColumnFilters('[{"field":"采购日期","values":["2026-11-19"],"operator":"before"}]'), [
    { field: '采购日期', values: ['2026-11-19'], operator: 'before' },
  ])
  assert.deepEqual(parseReferenceColumnFilters('[{"field":"采购日期","values":["2026-11-19","2026-11-19"],"operator":"between"}]'), [
    { field: '采购日期', values: ['2026-11-19', '2026-11-19'], operator: 'between' },
  ])
})
