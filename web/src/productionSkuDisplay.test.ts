import assert from 'node:assert/strict'
import test from 'node:test'
import { productionCellDisplayValue, productionSkuLines } from './productionSkuDisplay'
import { productionRangeHtml, productionRangeText } from './productionCellSelection'
import type { ProductionListRecord } from './productionWorkspaceTypes'

const row = { id: 'sku-row', sku: 'DYNAMIC', businessSku: 'BUSINESS', followerSku: 'FOLLOWER' } as ProductionListRecord
test('two lines use explicit sources, preserve zero, and never fall back across source lines', () => {
  assert.deepEqual(productionSkuLines(row), ['BUSINESS', 'FOLLOWER'])
  assert.equal(productionCellDisplayValue('sku', row), 'BUSINESS\nFOLLOWER')
  for (const empty of [null, '', ' \n ']) assert.deepEqual(productionSkuLines({ ...row, businessSku: empty, followerSku: empty }), ['—', '—'])
  assert.deepEqual(productionSkuLines({ ...row, businessSku: '0', followerSku: '0' }), ['0', '0'])
  for (const followerSku of [null, '', ' \n ']) {
    assert.equal(productionCellDisplayValue('followerSku', { ...row, followerSku }), '—')
  }
})

test('hidden marker wins over stale values in display, viewer and cell copy', () => {
  const hidden = { ...row, followerSkuHidden: true }
  assert.equal(productionCellDisplayValue('sku', hidden), 'BUSINESS\n******')
  assert.equal(productionCellDisplayValue('followerSku', hidden), '******\n待下单后显示')
  for (const field of ['sku', 'followerSku']) {
    const range = { anchor: { row: row.id, field }, focus: { row: row.id, field } }
    const text = productionRangeText(range, [hidden], [field])
    const html = productionRangeHtml(range, [hidden], [field])
    assert.ok(text.includes('******'))
    assert.ok(html.includes('******'))
    assert.ok(!text.includes('FOLLOWER'))
    assert.ok(!html.includes('FOLLOWER'))
  }
  assert.equal(productionCellDisplayValue('businessSku', hidden), 'BUSINESS')
})
