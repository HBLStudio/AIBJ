import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateQuoteCost } from '../../shared/quote-calculation.js'
import {
  buildLaborReaderExportRow,
  laborReaderBusinessCost,
  laborReaderEstimatedLaborFee,
  laborReaderSettingQuantities,
  type LaborReaderExportSource,
} from './labor-reader-export-row.js'

function source(overrides: Partial<LaborReaderExportSource> = {}): LaborReaderExportSource {
  return {
    sequence: 1,
    createdAt: '2026-09-10T02:00:00.000Z',
    supplierName: '自营纯银',
    finalPrice: 12.5,
    finalPlateFee: 3,
    quoterName: '蔡奇妹',
    fields: {},
    calculation: null,
    attachments: [],
    ...overrides,
  }
}

test('confirmed labor export maps three-place prices and explicit zero without recalculating other amounts', () => {
  const input = source({ finalPrice: '12.345', finalPlateFee: '1.23', fields: { 工费: '99.999' } })
  assert.equal(buildLaborReaderExportRow(input).laborFee, 12.345)
  assert.equal(buildLaborReaderExportRow(input).supplierPlateFee, 1.23)
  assert.equal(buildLaborReaderExportRow({ ...input, finalPrice: 0 }).laborFee, 0)
  assert.equal(buildLaborReaderExportRow({ ...input, finalPrice: null }).laborFee, 99.999)
  assert.equal(buildLaborReaderExportRow(source({ finalPrice: null })).laborFee, null)
})

test('business cost surcharges the 合计成本 amount, not quantity', () => {
  assert.equal(laborReaderBusinessCost(99), 100.98)
  assert.equal(laborReaderBusinessCost(100), 101.5)
  assert.equal(laborReaderBusinessCost(199), 201.99)
  assert.equal(laborReaderBusinessCost(200), 200)
  assert.equal(laborReaderBusinessCost(null), null)
})

test('confirmed labor note excludes historical quoter text and preserves business and merchandiser notes', () => {
  const input = source({
    legacyLaborId: 'recvrHoj087LwT',
    fields: {
      业务备注: [{ text: '先加急做一件样品，确认样品后再下大货单', type: 'text' }],
      报价备注: '工费不含厚金电镀费，等实际电镀出来再添加\n按实际电镀确认',
      跟单备注: '跟单现有说明',
      报价信息: '报价员备注：旧报价明细另有说明',
      老板退回备注: '不属于导出备注',
    },
  })
  const row = buildLaborReaderExportRow(input)
  assert.equal(row.note, '先加急做一件样品，确认样品后再下大货单\n跟单现有说明')
  assert.equal(input.fields.报价备注, '工费不含厚金电镀费，等实际电镀出来再添加\n按实际电镀确认')
})

test('confirmed labor note keeps current zero and distinct sources without falling back to historical notes', () => {
  assert.equal(buildLaborReaderExportRow(source({ fields: { 业务备注: '相同内容', 报价备注: '相同内容', 跟单备注: '0' } })).note,
    '相同内容\n0')
  assert.equal(buildLaborReaderExportRow(source({ fields: { 业务备注: '相同内容', 报价备注: '历史内容', 跟单备注: '相同内容' } })).note,
    '相同内容\n相同内容')
  for (const cleared of [undefined, null, '', '  ', []]) {
    const row = buildLaborReaderExportRow(source({
      fields: { 业务备注: cleared, 报价备注: cleared, 跟单备注: cleared },
      related: { payload: { fields: { 业务备注: '关联旧值', 报价备注: '关联旧值', 跟单备注: '关联旧值' } } },
    }))
    assert.equal(row.note, '')
    assert.equal(buildLaborReaderExportRow(source({ fields: { 业务备注: '保留业务备注', 报价备注: cleared } })).note, '保留业务备注')
    assert.equal(buildLaborReaderExportRow(source({ fields: { 业务备注: cleared, 跟单备注: cleared, 报价备注: '不导出历史备注' } })).note, '')
    assert.equal(buildLaborReaderExportRow(source({ fields: { 业务备注: cleared, 跟单备注: '保留跟单备注', 报价备注: '不导出历史备注' } })).note, '保留跟单备注')
  }
  assert.equal(buildLaborReaderExportRow(source({ fields: { 业务备注: 0, 报价备注: '0', 跟单备注: '0' } })).note, '0\n0')
})

test('estimated labor fee drops zircon stone cost and adds pearl fee', () => {
  const calculation = calculateQuoteCost('S925', {}, [
    { groupKey: '倒模费', unitPrice: '1', quantity: '2' },
    { groupKey: '石头明细', auxiliaryInfo: '石头材质：锆石', fieldValues: { unitPrice: '3.2', quantity: '1' } },
    { groupKey: '石头明细', auxiliaryInfo: '石头材质：其他', fieldValues: { unitPrice: '88', quantity: '1' } },
    { groupKey: '执抛费', unitPrice: '2.5', quantity: '1' },
    { groupKey: '珍珠费', unitPrice: '4', quantity: '1' },
  ])
  assert.equal(calculation.breakdown.石头成本, 91.2)
  assert.equal(calculation.breakdown.珍珠费, 4)
  assert.equal(laborReaderEstimatedLaborFee(calculation), 8.5)
  assert.equal(laborReaderEstimatedLaborFee(null), null)
})

test('setting quantities split wax vs hand from 镶工费 rows', () => {
  assert.deepEqual(laborReaderSettingQuantities([
    { groupKey: '镶工费', quantity: '3', fieldValues: { 镶石方式: '蜡镶' } },
    { groupKey: '镶工费明细', quantity: '2', fieldValues: { 镶石方式: '手镶' } },
    { groupKey: '执抛费', quantity: '9', fieldValues: { 镶石方式: '蜡镶' } },
  ]), { waxSettingQty: 3, handSettingQty: 2 })
  assert.deepEqual(laborReaderSettingQuantities([]), { waxSettingQty: null, handSettingQty: null })
})

test('export row fills supplier/customer plate fees, silver weights and quote cost', () => {
  const calculation = calculateQuoteCost('S925', { 倒模重量: '1.2', 半成品重量: '0.8' }, [
    { groupKey: '镶工费', quantity: '4', fieldValues: { 镶石方式: '蜡镶' } },
    { groupKey: '石头明细', auxiliaryInfo: '石头材质：锆石', fieldValues: { unitPrice: '5', quantity: '1' } },
  ])
  const row = buildLaborReaderExportRow(source({
    fields: {
      老板已确认的时间: '2026-09-11T16:00:00.000Z',
      修改供应商: '改后供应商',
      SKU: 'GZR-1',
      生产要求: '抛光加急',
      下单数量: '30件',
      工费: '9',
      给供应商的版费: '1',
      报价备注: '报价说明',
      跟单备注: '跟单说明',
      销售价格: '88',
      业务报给客户的版费: '20',
      材质: 'S925',
    },
    related: { payload: { fields: { 业务报给客户的版费: '99' } }, final_amount: '45.68' },
    calculation,
  }))
  assert.equal(row.sequence, 1)
  assert.equal(row.orderDate, '2026/09/12')
  assert.equal(row.supplier, '改后供应商')
  assert.equal(row.sku, 'GZR-1')
  assert.equal(row.productionRequirements, '抛光加急')
  assert.equal(row.quantity, 30)
  assert.equal(row.laborFee, 12.5)
  assert.equal(row.supplierPlateFee, 3)
  assert.equal(row.customerPlateFee, 20)
  assert.equal(row.note, '跟单说明')
  assert.equal(row.totalCost, calculation.subtotal)
  assert.equal(row.businessCost, laborReaderBusinessCost(calculation.subtotal))
  assert.equal(row.estimatedLaborFee, laborReaderEstimatedLaborFee(calculation))
  assert.equal(row.copperWeight, null)
  assert.equal(row.silverNoCasting, 0.8)
  assert.equal(row.silverWeight, 1.2)
  assert.equal(row.waxSettingQty, 4)
  assert.equal(row.handSettingQty, null)
  assert.equal(row.stoneFee, 5)
  assert.equal(row.salesPrice, 88)
  assert.equal(row.quoteCost, 45.68)
  assert.match(row.quoteInfo, /采购成本：45.68/)
})

test('quote estimated cost uses 报价信息 预估成本, not labor calculation purchase cost', () => {
  const calculation = calculateQuoteCost('铜', { 倒模重量: '2', 半成品重量: '0.5' }, [
    { groupKey: '倒模费', unitPrice: '4.4', quantity: '1' },
    { groupKey: '执抛费', unitPrice: '7', quantity: '1' },
    { groupKey: '倒模电镀费', unitPrice: '26', quantity: '1' },
    { groupKey: '其他费', unitPrice: '0.2', quantity: '1' },
    { groupKey: '利润', unitPrice: '6', quantity: '1' },
  ])
  assert.ok(calculation.result > 40)
  const quoteInfo = '铜\n预估成本: 56\n报价人：蔡有妹\n报价日期：2026-9-10\n厚金报价大概预估，实物为准'
  const row = buildLaborReaderExportRow(source({
    fields: { 材质: '铜', 报价信息: quoteInfo },
    related: { payload: null, final_amount: '45.34' },
    calculation,
  }))
  assert.equal(row.quoteCost, 56)
  assert.equal(row.quoteInfo, quoteInfo)
})

test('quote estimated cost falls back to 采购成本 when 报价信息 has no 预估成本', () => {
  const row = buildLaborReaderExportRow(source({
    fields: { 报价信息: '银价：15.5\n采购成本：81.5' },
  }))
  assert.equal(row.quoteCost, 81.5)
})

test('stored 预估成本 wins over related quote 采购成本', () => {
  const row = buildLaborReaderExportRow(source({
    fields: { 报价信息: '预估成本：56' },
    related: { payload: { fields: { 材质: '铜' } }, final_amount: '45.34' },
  }))
  assert.equal(row.quoteCost, 56)
  assert.match(row.quoteInfo, /采购成本：45.34/)
})

test('copper material writes combined weights and falls back to payload fees', () => {
  const calculation = calculateQuoteCost('铜', { 倒模重量: '2', 半成品重量: '0.5' }, [])
  const row = buildLaborReaderExportRow(source({
    supplierName: '铜厂',
    finalPrice: null,
    finalPlateFee: null,
    fields: {
      材质: '铜',
      工费: '7.5',
      给供应商的版费: '4',
      下单数量: '8',
    },
    calculation,
  }))
  assert.equal(row.supplier, '铜厂')
  assert.equal(row.laborFee, 7.5)
  assert.equal(row.supplierPlateFee, 4)
  assert.equal(row.copperWeight, 2.5)
  assert.equal(row.silverNoCasting, null)
  assert.equal(row.silverWeight, null)
  assert.equal(row.orderDate, '2026/09/10')
})
