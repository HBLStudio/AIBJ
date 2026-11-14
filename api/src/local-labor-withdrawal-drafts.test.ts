import assert from 'node:assert/strict'
import test from 'node:test'
import { ensureLocalLaborRecord } from './local-labor-record.js'

for (const needLaborConfirmation of [true, false]) test('withdrawal keeps saved fee and contract drafts when reconfirming, labor=' + needLaborConfirmation, async () => {
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  const client = { query: async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params })
    if (sql.includes('SELECT id, name FROM users')) return { rows: [{ id: 'new-quoter-user', name: '新报价员' }] }
    if (sql.includes('FROM production_quotes pq')) return { rows: [{
      id: 'same-pq', labor_id: 'same-labor', contract_status: '未下发',
      quote_payload: { fields: { 工费: 12, 工费明细: [{ 费用: 3 }], 业务备注: '已保存报价备注', 修改供应商: '旧供应商' } },
      labor_snapshot: { fields: { 工费: 18, 给供应商的版费: 120, 特殊打磨费: 36, 确认工费状态: '退回跟单' } },
      contract_payload: { fields: { 工费: 19, 付款方式: '月结', 合同备注: '已编辑合同', 修改供应商: '旧供应商' } },
    }] }
    return { rows: [] }
  } } as never
  const result = await ensureLocalLaborRecord(client, {
    order: { id: 'same-order', sku: 'SKU', orderType: '大货', handlerUnionId: 'on-follower', salespersonUnionId: 'on-sales',
      payload: { creationRole: 'quoter', workflowEntry: 'labor', confirmedLaborFee: 5, orderQuantity: 200, followerRequirements: '新生产要求' } },
    supplierName: '新供应商', quoterUnionId: 'on-new-quoter', purchaserUnionId: 'on-new-purchaser', purchaserName: '新采购员',
    needLaborConfirmation, preserveSavedDrafts: true,
  })
  assert.deepEqual(result, { productionQuoteId: 'same-pq', laborId: needLaborConfirmation ? 'same-labor' : null })
  assert.equal(calls.some(({ sql }) => sql.includes('INSERT INTO production_quotes')), false)
  assert.equal(calls.some(({ sql }) => sql.includes('INSERT INTO labor_fee_confirmations')), false)
  const quote = calls.find(({ sql }) => sql.includes('UPDATE production_quotes'))!
  const fields = JSON.parse(String(quote.params?.[4]))
  assert.equal(fields.工费, 18)
  assert.equal(fields.给供应商的版费, 120)
  assert.equal(fields.特殊打磨费, 36)
  assert.deepEqual(fields.工费明细, [{ 费用: 3 }])
  assert.equal(fields.业务备注, '已保存报价备注')
  assert.equal(fields.修改供应商, '新供应商')
  assert.equal(fields.生产要求, '新生产要求')
  assert.equal(fields.数量, 200)
  assert.equal(fields.确认工费状态, needLaborConfirmation ? '报价处理' : '审核通过')
  assert.equal(fields.供应商, '新供应商')
  assert.deepEqual(fields.报价员, [{ id: 'on-new-quoter', id_type: 'union_id', name: '新报价员' }])
  assert.equal(quote.params?.[6], true)
  const labor = calls.find(({ sql }) => sql.includes('UPDATE labor_fee_confirmations'))
  if (needLaborConfirmation) {
    assert.ok(labor)
    assert.equal(labor.params?.[2], 'new-quoter-user')
    assert.equal(JSON.parse(String(labor.params?.[1])).fields.确认工费状态, fields.确认工费状态)
    assert.equal(labor.sql.includes('version = version + 1'), true)
  } else {
    assert.ok(labor)
    assert.match(labor.sql, /status = '作废'/)
    assert.match(labor.sql, /deleted_at = now\(\)/)
  }
  const contract = calls.find(({ sql }) => sql.includes('INSERT INTO supplier_contracts'))!
  const contractFields = JSON.parse(String(contract.params?.[2])).fields
  assert.equal(contractFields.工费, 19)
  assert.equal(contractFields.付款方式, '月结')
  assert.equal(contractFields.合同备注, '已编辑合同')
  assert.equal(contractFields.修改供应商, '新供应商')
  assert.equal(contractFields.合同状态, '未下发')
  assert.equal(contractFields.特殊打磨费, 36)
  if (!needLaborConfirmation) {
    assert.equal(typeof fields.合同模块进入时间, 'number')
    assert.equal(contractFields.合同模块进入时间, fields.合同模块进入时间)
    assert.ok(Math.abs(fields.合同模块进入时间 - Date.now()) < 5_000)
  } else {
    assert.equal(fields.合同模块进入时间, undefined)
  }
  assert.deepEqual(contractFields.报价员, [{ id: 'on-new-quoter', id_type: 'union_id', name: '新报价员' }])
})
