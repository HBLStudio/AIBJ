import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { laborSpecFields, loadLaborFeeDetailRows, shouldReadRelatedQuoteDetails, withSemiFinishedWeightPayload } from './labor-quote-details.js'
import { loadQuoteDetailRows } from './quote-details.js'

test('labor spec fields keep wearing chain length from the related quote or recognition result', () => {
  assert.equal(laborSpecFields({ 银价: '16', 规格: '' }, { fields: { 规格: '链长：7.5inch' } }).规格, '链长：7.5inch')
  assert.equal(laborSpecFields({ 银价: '16' }, { fields: { 识别结果: JSON.stringify({ 规格: '链长: 7.5inch' }) } }).规格, '链长: 7.5inch')
  assert.equal(laborSpecFields({ 规格: '链长：18cm' }, { fields: { 规格: '链长：7.5inch' } }).规格, '链长：18cm')
})

test('empty or missing labor snapshots should read the related quote', () => {
  assert.equal(shouldReadRelatedQuoteDetails(null), true)
  assert.equal(shouldReadRelatedQuoteDetails([]), true)
  assert.equal(shouldReadRelatedQuoteDetails([{ groupKey: '石头明细' }]), false)
})

test('related quote without a detail snapshot uses recognition pricing like jewelry quotes', async () => {
  const quote = {
    id: 'quote-id',
    version: 1,
    payload: {
      fields: {
        材质: 'S925',
        款式: '石位链-手链',
        识别结果: JSON.stringify({ 倒模重量: '9.2', 石头明细: ['ST-06967,62pcs'] }),
      },
    },
  }
  const pool = {
    query: async <T>(sql: string) => {
      if (sql.includes('FROM quotes q')) return { rows: [quote] as T[], rowCount: 1 }
      if (sql.includes('FROM silver_price_periods')) {
        return { rows: [{ id: 'silver-1', price: '16', effective_at: '2026-09-01', ended_at: null }] as T[], rowCount: 1 }
      }
      return { rows: [] as T[], rowCount: 0 }
    },
  } as unknown as Pool

  const fromQuote = await loadQuoteDetailRows(pool, quote)
  assert.equal(fromQuote.initialized, false)
  assert.equal(fromQuote.calculation.breakdown.银值, 147.2)
  assert.ok(fromQuote.calculation.result > 0)

  const fromLabor = await loadLaborFeeDetailRows(pool, {
    relatedQuoteId: 'recv-related',
    laborFields: { SKU: '测试SKU' },
    storedRows: null,
  })
  assert.equal(fromLabor.calculation.breakdown.银值, 147.2)
  assert.equal(fromLabor.calculation.inputs.fields.银价, '16')
})

test('labor-owned detail rows are not replaced by the related quote', async () => {
  const pool = {
    query: async <T>() => ({ rows: [] as T[], rowCount: 0 }),
  } as unknown as Pool
  const result = await loadLaborFeeDetailRows(pool, {
    relatedQuoteId: 'recv-related',
    laborFields: { 材质: 'S925', 款式: '石位链-手链' },
    storedRows: [{ id: 'own-1', groupKey: '其他费', sourceType: 'custom', unitPrice: '10', quantity: '1', subtotal: '10', auxiliaryInfo: '', note: '' }],
  })
  assert.equal(result.initialized, true)
  assert.equal(result.rows[0]?.groupKey, '其他费')
  assert.equal(result.calculation.breakdown.其他费, 10)
})

test('related quote calculation follows the labor page style', async () => {
  const quote = {
    id: 'quote-id',
    version: 1,
    payload: {
      fields: {
        材质: 'S925',
        款式: '石位链-手链',
        识别结果: JSON.stringify({ 倒模重量: '9.2', 石头明细: ['ST-06967,62pcs'] }),
      },
    },
  }
  const pool = {
    query: async <T>(sql: string) => {
      if (sql.includes('FROM quotes q')) return { rows: [quote] as T[], rowCount: 1 }
      if (sql.includes('FROM silver_price_periods')) {
        return { rows: [{ id: 'silver-1', price: '16', effective_at: '2026-09-01', ended_at: null }] as T[], rowCount: 1 }
      }
      return { rows: [] as T[], rowCount: 0 }
    },
  } as unknown as Pool

  const fromLabor = await loadLaborFeeDetailRows(pool, {
    relatedQuoteId: 'recv-related',
    laborFields: { SKU: '测试SKU' },
    storedRows: null,
    material: 'S925',
    style: '套链（链条+吊坠）',
  })
  assert.equal(fromLabor.calculation.inputs.fields.款式, '套链（链条+吊坠）')
  assert.equal(fromLabor.calculation.inputs.fields.材质, 'S925')
  assert.equal(fromLabor.calculation.breakdown.银值, 147.2)
})

test('labor rows derive semi-finished weight for silver even when stored weight is empty', async () => {
  const pool = {
    query: async <T>() => ({ rows: [] as T[], rowCount: 0 }),
  } as unknown as Pool
  const result = await loadLaborFeeDetailRows(pool, {
    relatedQuoteId: null,
    laborFields: { 材质: 'S925', 款式: '套链（链条+吊坠）', 银价: '16', 倒模重量: '9.2', 半成品重量: '', 规格: '' },
    storedRows: [
      {
        id: 'chain-1',
        groupKey: '链条明细',
        sourceType: 'custom',
        auxiliaryInfo: '链条名称：软金龙',
        fieldValues: { unitFee: '7.69', length: '50', unit: 'm' },
        referenceSnapshot: { fields: { '单位重量(g)': 7.69, '单位工费(CNY)': 7.69, 链条名称: '软金龙', '链条规格(mm)': '1.8' } },
      },
    ],
  })
  assert.equal(result.calculation.inputs.fields.半成品重量, '3.85')
  assert.equal(result.calculation.breakdown.半成品工费, 3.85)
  assert.equal(result.calculation.breakdown.银值, 208.8)
})

test('payload helper writes derived semi-finished weight onto production quote fields', () => {
  assert.deepEqual(withSemiFinishedWeightPayload({ fields: { SKU: '测试SKU', 半成品重量: '' } }, '1.464945'), {
    fields: { SKU: '测试SKU', 半成品重量: '1.464945' },
  })
  assert.deepEqual(withSemiFinishedWeightPayload(null, '1.2'), { fields: { 半成品重量: '1.2' } })
})

test('labor stored rows keep payload 套链 chains and drop 款式-bound 版费/利润', async () => {
  const pool = {
    query: async <T>() => ({ rows: [] as T[], rowCount: 0 }),
  } as unknown as Pool
  const result = await loadLaborFeeDetailRows(pool, {
    relatedQuoteId: 'recv-related-pendant',
    laborFields: { 材质: 'S925', 款式: '套链（链条+吊坠）' },
    storedRows: [
      {
        id: 'chain-1',
        groupKey: '链条明细',
        sourceType: 'reference',
        referenceBusinessId: 'LT-S925-0448',
        auxiliaryInfo: '链条名称：软金龙',
        unitPrice: '',
        quantity: '1',
        subtotal: '',
        note: '',
        referenceSnapshot: { fields: { 金属材质: 'S925', 链条名称: '软金龙' } },
      },
      {
        id: 'plate-1',
        groupKey: '版费',
        sourceType: 'reference',
        referenceBusinessId: 'BF-pendant',
        auxiliaryInfo: '规格：吊坠版费',
        unitPrice: '30',
        quantity: '1',
        subtotal: '30',
        note: '',
        referenceSnapshot: { fields: { 款式: '吊坠', 规格: '尺寸5-9mm0.5-0.8g' } },
      },
      {
        id: 'profit-1',
        groupKey: '利润',
        sourceType: 'reference',
        referenceBusinessId: 'LR-pendant',
        auxiliaryInfo: '',
        unitPrice: '5',
        quantity: '1',
        subtotal: '5',
        note: '',
        referenceSnapshot: { fields: { 款式: '吊坠', 件数: '1' } },
      },
      {
        id: 'other-1',
        groupKey: '其他费',
        sourceType: 'custom',
        auxiliaryInfo: '自定义其他费',
        unitPrice: '8',
        quantity: '1',
        subtotal: '8',
      },
    ],
  })
  assert.deepEqual(result.rows.map((row) => row.groupKey), ['链条明细', '其他费'])
})

test('labor preview style includes chain fees even when stored labor 款式 is stone-chain', async () => {
  const pool = {
    query: async <T>() => ({ rows: [] as T[], rowCount: 0 }),
  } as unknown as Pool
  const result = await loadLaborFeeDetailRows(pool, {
    relatedQuoteId: null,
    laborFields: { 材质: 'S925', 款式: '石位链-手链' },
    storedRows: [
      { id: 'polish-1', groupKey: '执抛费', sourceType: 'custom', unitPrice: '2.5', quantity: '1', subtotal: '2.5', auxiliaryInfo: '', note: '' },
      { id: 'cast-1', groupKey: '倒模费', sourceType: 'custom', unitPrice: '0.4', quantity: '9.2', subtotal: '3.68', auxiliaryInfo: '', note: '' },
    ],
    material: 'S925',
    style: '套链（链条+吊坠）',
  })
  assert.equal(result.calculation.inputs.fields.款式, '套链（链条+吊坠）')
  assert.equal(result.calculation.breakdown.执抛费, 2.5)
  assert.equal(result.calculation.breakdown.倒模费, 3.68)
})
