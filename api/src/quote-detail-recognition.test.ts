import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateQuoteCost, parseStoredCalculation } from '../../shared/quote-calculation.js'
import { loadQuoteDetailRows } from './quote-details.js'
import { normalizeLoadedRow } from '../../web/src/quote-detail-reference.js'
import { parseRows } from './quote-detail-parsing.js'

test('initial details retain historical reference identity through product saves and detail serialization', async () => {
  const original = {
    id: 'ai:石头明细:0', groupKey: '石头明细', sourceType: 'reference',
    referenceBusinessId: 'ST-1', referenceCategory: '石头表',
    auxiliaryInfo: '4pcs', unitPrice: '2.06', quantity: '4', subtotal: '', note: '已确认',
    fieldValues: { unitPrice: '2.06', quantity: '4' },
    referenceSnapshot: { sourceVersion: 1, fields: { 石头ID: 'ST-1', 石头材质: '锆石', 规格: '2', '单价(CNY)': '2.06' } },
  }
  let stored = calculateQuoteCost('铜', { 材质: '铜', 款式: '耳钉' }, [original])
  const base = fakePool()
  const pool = {
    query: async (sql: string, params: unknown[] = []) => sql.includes('quote_calculations')
      ? { rows: [{ inputs: stored }], rowCount: 1 } : base.query(sql, params),
    connect: async () => { throw new Error('loading historical details must remain read-only') },
  } as Parameters<typeof loadQuoteDetailRows>[0]
  for (let version = 2; version <= 3; version += 1) {
    const loaded = await loadQuoteDetailRows(pool, {
      id: 'historical', version, payload: { fields: { 材质: '铜', 款式: '耳钉', 识别结果: recognition } },
    })
    const stone = loaded.rows.find(row => row.groupKey === '石头明细')!
    assert.equal(stone.id, original.id)
    assert.equal(stone.sourceType, 'reference')
    assert.equal(stone.referenceBusinessId, 'ST-1')
    assert.equal(stone.note, '已确认')
    assert.equal(loaded.calculation.breakdown.石头成本, 8.24)
    const [saved] = parseRows([normalizeLoadedRow(stone, '铜')])
    assert.equal(saved?.referenceBusinessId, 'ST-1')
    assert.equal(saved?.sourceType, 'reference')
    stored = parseStoredCalculation(loaded.calculation)!
  }
})

const references = [
  ['LT-1', { '单位重量(g)': '1.2', 单位: 'cm', 链条名称: '测试链' }],
  ['PJ-1', { '单位重量(g)': '0.35', 配件SKU: '测试配件' }],
  ['ZPF-1', { '工费(CNY)': '3.5' }],
  ['XGF-1', { '工费(CNY)': '0.2' }],
  ['ST-1', { 石头材质: '锆石', '单价(CNY)': '2.06' }],
  ['HJF-1', { '工费(CNY)': '0.2' }],
  ['BF-1', { '版费(CNY)': '250' }],
] as const
const recognition = JSON.stringify({ 倒模重量: '3.5', 执抛费: ['ZPF-1'], 镶工费: ['XGF-1,4'], 石头明细: ['ST-1,4'], 焊接费: ['HJF-1'], 版费: ['BF-1'] })

function fakePool(storedRows?: unknown[]) {
  return {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes('quote_detail_sets')) return { rows: storedRows ? [{ rows: storedRows }] : [], rowCount: storedRows ? 1 : 0 }
      if (sql.includes('reference_records') && Array.isArray(params[1])) return { rows: references.filter(([id]) => (params[1] as string[]).includes(id)).map(([id, fields]) => ({ business_id: id, feishu_record_id: id, source_version: 1, payload: { fields } })), rowCount: 1 }
      return { rows: [], rowCount: 0 }
    },
    connect: async () => { throw new Error('reading recognition rows must not write') },
  } as never
}

test('uninitialized detail response contains every priced recognition row before editing', async () => {
  const loaded = await loadQuoteDetailRows(fakePool(), { id: 'test', version: 1, payload: { fields: { 材质: '铜', 款式: '耳钉', 识别结果: recognition } } }, { autoRepairCastingFee: true })
  assert.equal(loaded.initialized, false)
  assert.equal(loaded.calculation.breakdown.石头成本, 8.24)
  assert.equal(loaded.rows.filter(row => row.groupKey === '石头明细').length, 1)
  assert.equal(loaded.rows.find(row => row.groupKey === '石头明细')?.referenceBusinessId, 'ST-1')
  const editable = loaded.rows.map(row => normalizeLoadedRow(row, '铜'))
  const before = calculateQuoteCost('铜', loaded.calculation.inputs.fields, editable)
  assert.deepEqual(before.breakdown, loaded.calculation.breakdown)
  for (const groupKey of ['倒模电镀费', '链条电镀费', '执抛费', '镶工费', '焊接费', '其他费', '利润', '石头明细', '版费']) {
    const edited = editable.filter(row => row.groupKey !== groupKey)
    edited.push({ id: 'edit', groupKey, sourceType: 'custom', auxiliaryInfo: '', unitPrice: '15', quantity: '1', subtotal: '', note: '' })
    const after = calculateQuoteCost('铜', loaded.calculation.inputs.fields, edited)
    const changedKey = groupKey === '石头明细' ? '石头成本' : groupKey
    for (const [key, amount] of Object.entries(before.breakdown)) {
      if (key !== changedKey) assert.equal(after.breakdown[key as keyof typeof after.breakdown], amount, `${groupKey} must retain ${key}`)
    }
  }
})

test('earclip recognition keeps chain and accessory rows when detail set is uninitialized', async () => {
  const earclipRecognition = JSON.stringify({ 链条明细: ['LT-1,3cm'], 配件明细: ['PJ-1,2pcs'], 石头明细: ['ST-1,1pcs'] })
  const loaded = await loadQuoteDetailRows(fakePool(), {
    id: 'earclip-test',
    version: 1,
    payload: { fields: { 材质: 'S925', 款式: '耳夹', 识别结果: earclipRecognition } },
  })
  assert.equal(loaded.initialized, false)
  assert.equal(loaded.rows.find(row => row.groupKey === '链条明细')?.referenceBusinessId, 'LT-1')
  assert.equal(loaded.rows.find(row => row.groupKey === '配件明细')?.referenceBusinessId, 'PJ-1')
  assert.equal(loaded.rows.filter(row => row.groupKey === '链条明细').length, 1)
  assert.equal(loaded.rows.filter(row => row.groupKey === '配件明细').length, 1)
})

test('an explicitly saved empty detail set must never repopulate recognition fees', async () => {
  const loaded = await loadQuoteDetailRows(fakePool([]), { id: 'test', version: 1, payload: { fields: { 材质: '铜', 款式: '耳钉', 识别结果: recognition } } })
  assert.equal(loaded.initialized, true)
  assert.equal(loaded.rows.some(row => row.groupKey === '石头明细'), false)
  assert.equal(loaded.calculation.breakdown.石头成本, 0)
})
