import assert from 'node:assert/strict'
import test from 'node:test'
import { cleanInfo } from './quote-detail-info'
import { displayAuxiliaryInfo, pickerColumnFiltersForRow } from './quote-detail-reference-formatters'
import type { DetailRow } from './quote-detail-model'

test('stone chain reference notes survive old and current labels without becoming picker filters', () => {
  const row: DetailRow = {
    id: 'stone-chain', groupKey: '石位链工费', sourceType: 'reference',
    auxiliaryInfo: '石头材质：锆石；备注：旧参考说明', note: '报价员补充',
    unitPrice: '', quantity: '', subtotal: '',
    referenceSnapshot: { fields: { 石头材质: '锆石', 备注: '参考库最新说明' } },
  }
  assert.equal(cleanInfo(row.groupKey, row.auxiliaryInfo, 'S925'), '石头材质：锆石；参考数据备注：旧参考说明')
  assert.equal(cleanInfo(row.groupKey, '参考数据备注：已有别名说明', 'S925'), '参考数据备注：已有别名说明')
  assert.match(displayAuxiliaryInfo(row, 'S925'), /参考数据备注：参考库最新说明/)
  assert.deepEqual(pickerColumnFiltersForRow(row, 'S925'), [{ field: '石头材质', values: ['锆石'] }])
  assert.equal(row.note, '报价员补充')
  assert.deepEqual(row.referenceSnapshot?.fields, { 石头材质: '锆石', 备注: '参考库最新说明' })
})
