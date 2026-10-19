import assert from 'node:assert/strict'
import test from 'node:test'
import { formatLegacyLaborComment, mapLegacyLabor, mapLegacyLaborStatus, parseLegacyLaborRecord } from './legacy-labor-import.js'

test('maps non-archived legacy labor into editable local fields and final values', () => {
  const record = parseLegacyLaborRecord({
    record_id: 'rec-labor-1',
    fields: {
      状态: '已确认', 报价ID: 'rec-quote-1', 报价员: [{ name: '报价员甲' }], 供应商: '供应商', 工费类型: '原始工费',
      工费: 12, 给供应商的版费: 30, 报价信息: '银价：15\n预估成本：12', 创建日期: 1760000000000,
      确认工费报价快照: JSON.stringify({ 最终价格: '13.5', 最终版费: '40' }),
    },
  })
  assert.ok(record)
  const mapped = mapLegacyLabor(record!)
  assert.equal(mapped.status, '审核通过')
  assert.equal(mapped.oldQuoteId, 'rec-quote-1')
  assert.equal(mapped.finalPrice, 13.5)
  assert.equal(mapped.finalPlateFee, 40)
  assert.equal(mapped.fields.工费, null)
  assert.equal(mapped.fields.给供应商的版费, null)
  assert.equal(mapped.fields.关联报价ID, 'rec-quote-1')
  assert.equal(formatLegacyLaborComment(mapped.quoteInfo), '【旧报价明细】\n银价：15\n预估成本：12')
})

test('maps legacy statuses and ignores malformed records', () => {
  assert.equal(mapLegacyLaborStatus('未处理'), '报价处理')
  assert.equal(mapLegacyLaborStatus('退回跟单'), '退回跟单')
  assert.equal(mapLegacyLaborStatus('未知'), '报价处理')
  assert.equal(parseLegacyLaborRecord({ record_id: 'x', fields: null }), null)
})
