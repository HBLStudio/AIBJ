import assert from 'node:assert/strict'
import test from 'node:test'
import { workspaceColumnHeaderMinWidth, WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH } from './WorkspaceListControls'
import { defaultLaborVisibleFields, formatLaborAmount, laborFieldValue, laborFields, orderStatusOptions } from './laborTypes'

test('final price can display three decimals without changing other amounts', () => {
  assert.equal(formatLaborAmount(3.547, 3), '¥3.547')
  assert.equal(formatLaborAmount(3.54, 3), '¥3.540')
  assert.equal(formatLaborAmount(0, 3), '¥0.000')
  assert.equal(formatLaborAmount(null, 3), '未填写')
  assert.equal(formatLaborAmount(Number.NaN, 3), '未填写')
  assert.equal(formatLaborAmount(1234.567, 3), '¥1,234.567')
  assert.equal(formatLaborAmount(3.54), '¥3.54')
})

test('sizes labor list columns so headers stay on one line', () => {
  assert.deepEqual(orderStatusOptions, ['未下发供应商', '已下发供应商', '合同已变更', '撤回工费审核', '已作废'])
  for (const field of laborFields) {
    assert.ok(field.width, `${field.label} is missing a width`)
    assert.ok(
      (field.width ?? 0) >= workspaceColumnHeaderMinWidth(field.label),
      `${field.label} width ${field.width} is below header minimum ${workspaceColumnHeaderMinWidth(field.label)}`,
    )
  }
  assert.equal(laborFields.find((field) => field.id === 'updatedAt')?.width, WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH)
  assert.ok((laborFields.find((field) => field.id === 'laborType')?.width ?? 0) >= workspaceColumnHeaderMinWidth('工费类型'))
  assert.ok((laborFields.find((field) => field.id === 'laborStatus')?.width ?? 0) >= workspaceColumnHeaderMinWidth('流程状态'))
  assert.equal(laborFields.find((field) => field.id === 'laborStatus')?.label, '状态')
  assert.equal(laborFields.some((field) => field.id === 'orderStatus'), false)
  assert.ok((laborFields.find((field) => field.id === 'finalAmount')?.width ?? 0) >= workspaceColumnHeaderMinWidth('核定工费'))
  assert.equal(laborFields.find((field) => field.id === 'finalAmount')?.label, '核定工费')
  assert.equal(laborFields.find((field) => field.id === 'purchaseCost')?.label, '采购成本')
  assert.equal(laborFields.find((field) => field.id === 'plateFee')?.label, '客户版费')
  assert.equal(laborFields.find((field) => field.id === 'finalPlateFee')?.label, '供应商版费')
  assert.ok((laborFields.find((field) => field.id === 'purchaseCost')?.width ?? 0) >= workspaceColumnHeaderMinWidth('采购成本'))
  assert.ok((laborFields.find((field) => field.id === 'plateFee')?.width ?? 0) >= workspaceColumnHeaderMinWidth('客户版费'))
  assert.ok((laborFields.find((field) => field.id === 'finalPlateFee')?.width ?? 0) >= workspaceColumnHeaderMinWidth('供应商版费'))
  assert.equal(laborFields.find((field) => field.id === 'materialStyle')?.label, '材质·款式')
  assert.equal(laborFields.find((field) => field.id === 'quantity')?.label, '下单数量')
  assert.equal(laborFields.find((field) => field.id === 'salesperson')?.label, '业务员')
  assert.equal(laborFields.find((field) => field.id === 'salesperson')?.type, 'person')
  assert.ok(defaultLaborVisibleFields.includes('salesperson'))
  assert.deepEqual(defaultLaborVisibleFields.slice(0, 3), ['laborStatus', 'image', 'materialStyle'])
  assert.deepEqual(
    defaultLaborVisibleFields.slice(defaultLaborVisibleFields.indexOf('finalAmount')),
    ['finalAmount', 'purchaseCost', 'plateFee', 'finalPlateFee', 'sampleFee', 'createdAt', 'updatedAt'],
  )
})

test('labor creation and update timestamps are separate visible time columns without fallback', () => {
  for (const [id, label] of [['createdAt', '创建时间'], ['updatedAt', '更新时间']]) {
    const field = laborFields.find((item) => item.id === id)
    assert.equal(field?.label, label)
    assert.equal(field?.type, 'time')
    assert.equal(field?.width, WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH)
    assert.ok(defaultLaborVisibleFields.includes(id))
    const record = { createdAt: '2026-11-01T01:02:03Z', updatedAt: '2026-11-07T08:12:34Z' } as Parameters<typeof laborFieldValue>[1]
    assert.equal(laborFieldValue(id, record), record[id as 'createdAt' | 'updatedAt'])
    assert.equal(laborFieldValue(id, { ...record, [id]: null }), '')
    assert.equal(laborFieldValue(id, { ...record, [id]: undefined }), '')
  }
})

test('labor salesperson field values use the person name and tolerate missing people', () => {
  const record = { salesperson: { unionId: 'on-sales', name: '业务员甲' } } as Parameters<typeof laborFieldValue>[1]
  assert.equal(laborFieldValue('salesperson', record), '业务员甲')
  assert.equal(laborFieldValue('salesperson', { ...record, salesperson: null }), '')
  assert.equal(laborFieldValue('salesperson', { ...record, salesperson: undefined }), '')
})

test('supplier notes are visible after supplier and preserve full multiline text', () => {
  const index = laborFields.findIndex((field) => field.id === 'supplier')
  assert.equal(laborFields[index + 1]?.id, 'supplierNotes')
  assert.equal(laborFields[index + 1]?.label, '供应商备注')
  assert.ok(defaultLaborVisibleFields.includes('supplierNotes'))
  const record = { supplierNotes: '报价备注\n工费备注' } as Parameters<typeof laborFieldValue>[1]
  assert.equal(laborFieldValue('supplierNotes', record), '报价备注\n工费备注')
  assert.equal(laborFieldValue('supplierNotes', { ...record, supplierNotes: null }), '')
  assert.equal(laborFieldValue('supplierNotes', { ...record, supplierNotes: undefined }), '')
})


test('labor order type is visible by default and tolerates missing values', () => {
  assert.equal(laborFields.find((field) => field.id === 'orderType')?.label, '订单类型')
  assert.deepEqual(laborFields.find((field) => field.id === 'orderType')?.options, ['大货', '样品'])
  assert.ok(defaultLaborVisibleFields.includes('orderType'))
  const record = { orderType: '大货' } as Parameters<typeof laborFieldValue>[1]
  assert.equal(laborFieldValue('orderType', record), '大货')
  assert.equal(laborFieldValue('orderType', { ...record, orderType: null }), '')
  assert.equal(laborFieldValue('orderType', { ...record, orderType: undefined }), '')
})
