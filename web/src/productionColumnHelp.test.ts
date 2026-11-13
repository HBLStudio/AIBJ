import assert from 'node:assert/strict'
import test from 'node:test'
import { productionColumnHelp, productionColumnHelpDetails } from './productionColumnHelp'
import { productionFields, type ProductionListRecord } from './productionWorkspaceTypes'
import type { ProductionTableAccess } from './productionTableEditing'

const access: ProductionTableAccess = { unionId: 'sales', roleCodes: ['sales'], permissions: { createManual: false, editSalesFields: true, editFollowerFields: false, actions: ['confirm_order'] } }
const record = { status: '待指派跟单员', orderType: '大货', salesperson: { unionId: 'sales' }, handler: { unionId: 'follower' }, complete: false, voided: false } as ProductionListRecord
const details = (id: string, records = [record], currentAccess = access) => productionColumnHelpDetails(productionFields.find((field) => field.id === id)!, records, currentAccess)!

test('Mabang help describes all-stage ownership and clearing without the closed-record lock', () => {
  const help = details('mabangOrder', [{ ...record, status: '已作废', voided: true }])
  assert.match(help.current, /有可编辑/)
  assert.match(help.edit, /随时修改/)
  assert.match(help.edit, /已完成或已作废/)
  assert.doesNotMatch(help.edit, /不可直接编辑|待指派跟单员时可编辑/)
  assert.match(help.values, /可清空/)
})

test('every production column has a specific meaning, values and read/edit permissions', () => {
  assert.deepEqual(Object.keys(productionColumnHelp).sort(), productionFields.map((field) => field.id).sort())
  for (const field of productionFields) {
    const help = details(field.id)
    for (const key of ['meaning', 'values', 'edit', 'read', 'current'] as const) assert.ok(help[key], field.id + ':' + key)
  }
})

test('enumerations follow the column definition and status values use displayed workflow labels', () => {
  for (const field of productionFields.filter((item) => item.options && !['status', 'laborFlow'].includes(item.id))) {
    for (const option of field.options!) assert.ok(details(field.id).values.includes(option), field.id + ':' + option)
  }
  assert.match(details('status').values, /业务指派跟单/)
  assert.match(details('status').values, /报价处理工费/)
  assert.match(details('status').values, /老板审核工费/)
  assert.match(details('status').values, /业务确认大货/)
})

test('current-page editability follows ownership, stages, closed records and server permissions', () => {
  assert.match(details('businessSku').current, /有可编辑/)
  assert.match(details('businessSku', [{ ...record, salesperson: null }]).current, /只读/)
  assert.match(details('businessSku', [{ ...record, status: '待确认供应商' }]).current, /只读/)
  for (const closed of [{ complete: true }, { voided: true }]) assert.match(details('businessSku', [{ ...record, ...closed }]).current, /只读/)
  const reader = { ...access, roleCodes: ['production_reader'], permissions: { ...access.permissions!, editSalesFields: false, editFollowerFields: false, actions: [] } }
  for (const field of productionFields) assert.match(details(field.id, [record], reader).current, /只读/)
  assert.match(details('businessSku', [], access).current, /暂无记录/)
  assert.match(details('businessSku', [record], { ...access, permissions: undefined }).current, /正在加载/)
})

test('attachments, SKU responsibility and source-only columns reuse actual edit/upload policy', () => {
  assert.match(details('image').current, /有可编辑/)
  assert.match(details('packagingImages').current, /只读/)
  assert.match(details('salePriceRmb').current, /只读/)
  assert.match(details('sku').current, /只读/)
  const followed = { ...record, status: '待确认供应商', followerSku: 'FOLLOWER' }
  assert.match(details('sku', [followed]).current, /只读/)
  const follower = { ...access, roleCodes: ['order_follower'], unionId: 'follower', permissions: { ...access.permissions!, editFollowerFields: true } }
  assert.match(details('sku', [followed], follower).current, /只读/)
  assert.match(details('cadImages', [{ ...record, status: '待提交CAD' }], follower).current, /有可编辑/)
  for (const changed of [record, { ...record, status: '待确认样品' }, { ...record, status: '待确认供应商' }, { ...record, status: '工费确认中' }, { ...record, status: '已完成', complete: true }, { ...record, status: '已作废', voided: true }]) {
    assert.match(details('finalConfirmationImages', [changed], follower).current, /有可编辑/)
  }
  assert.match(details('finalConfirmationImages', [record], follower).edit, /任意流程阶段/)
  assert.match(details('finalConfirmationImages', [{ ...record, status: '待确认供应商' }]).current, /只读/)
  assert.match(details('finalConfirmationImages', [{ ...record, status: '待确认样品' }]).current, /只读/)
  assert.match(details('finalConfirmationImages').values, /仅图片附件/)
})

test('sensitive columns describe sales restriction and attachment/empty-value boundaries are explicit', () => {
  for (const id of ['supplier', 'supplierUnitPrice', 'importedTotal']) assert.match(details(id).read, /普通业务员角色且非超级管理员时不可见/)
  assert.match(details('businessSku').read, /本人归属/)
  assert.match(details('businessSku').read, /仅阅读.*可编辑/)
  assert.match(details('followerSku').read, /合同已下发或已变更后才可阅读/)
  assert.match(details('sku').meaning, /仅在生产列表.*蓝色内容标签为业务、绿色内容标签为跟单/)
  assert.match(details('sku').values, /标签只显示编码内容/)
  assert.match(details('sku').values, /上方业务 SKU、下方跟单 SKU，各自换行/)
  assert.match(details('sku').values, /工费审核、合同下单及导出仍使用原有单个 SKU/)
  assert.match(details('sku').read, /已填写的跟单 SKU 以 \*{6} 遮挡/)
  assert.match(details('dxfFiles').values, /不限制扩展名/)
  assert.match(details('orderQuantity').values, /允许 0，不能为空/)
  assert.match(details('laborFlow').values, /历史未选择时默认按是处理/)
})
