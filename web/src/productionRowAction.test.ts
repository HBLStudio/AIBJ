import assert from 'node:assert/strict'
import test from 'node:test'
import { productionRowActionLabel, productionRowActions } from './productionRowAction'

const record = { status: '待确认CAD', orderType: '样品', complete: false, voided: false, actions: ['confirm_cad'] }

test('current action labels match the shared workflow for every actionable stage', () => {
  for (const [status, action, label] of [
    ['待指派跟单员', 'confirm_order', '业务指派跟单'],
    ['待提交CAD', 'submit_cad', '跟单提交CAD'],
    ['待确认CAD', 'confirm_cad', '业务确认CAD'],
    ['待确认供应商', 'confirm_supplier', '跟单确认供应商'],
    ['待提交样品图', 'submit_sample_photos', '跟单提交产品影像'],
    ['待提交模具影像', 'submit_mold_photos', '业务提交模具影像'],
    ['待确认样品', 'confirm_sample', '业务确认样品'],
    ['待重新做判断', 'confirm_remake', '跟单确认是否重做'],
    ['待确认作废', 'confirm_void', '跟单确认是否作废'],
  ]) assert.equal(productionRowActionLabel({ ...record, status, actions: [action] }), label)
  assert.equal(productionRowActionLabel({ ...record, status: '待确认样品', orderType: '大货', actions: ['confirm_sample'] }), '业务确认大货')
})

test('unauthorized, unavailable, completed and voided records retain the detail entry', () => {
  for (const overrides of [
    { actions: [] }, { actions: undefined }, { actions: ['void'] }, { actions: ['confirm_supplier'] },
    { complete: true }, { voided: true }, { status: '已完成' }, { status: '已作废' },
    { status: '工费确认中' }, { status: '待合同下单' },
    { status: '未知状态', actions: ['confirm_order'] },
  ]) assert.equal(productionRowActionLabel({ ...record, ...overrides }), '查看详情')
})

test('the fixed submit and void controls resolve independent authorized actions', () => {
  assert.deepEqual(productionRowActions({ ...record, actions: ['confirm_cad', 'void'] }), {
    submit: { action: 'confirm_cad', label: '业务确认CAD' },
    void: { action: 'void', label: '申请作废' },
  })
  assert.deepEqual(productionRowActions({ ...record, status: '待指派跟单员', actions: ['void'] }), {
    submit: null, void: { action: 'void', label: '直接作废' },
  })
  assert.deepEqual(productionRowActions({ ...record, status: '待确认作废', actions: ['confirm_void', 'void'] }), {
    submit: null, void: { action: 'confirm_void', label: '确认作废' },
  })
})

test('withdrawal stays inside submit processing and never becomes a separate row control', () => {
  for (const status of ['工费确认中', '待合同下单']) {
    assert.deepEqual(productionRowActions({ ...record, status, actions: ['withdraw_submission', 'void'] }), {
      submit: { action: 'withdraw_submission', label: '撤回提交' },
      void: { action: 'void', label: '申请作废' },
    })
  }
})

test('unavailable controls have no action including terminal, unknown and missing permissions', () => {
  for (const overrides of [
    { actions: [] }, { actions: undefined }, { complete: true }, { voided: true },
    { status: '已完成' }, { status: '已作废' }, { status: '未知状态' },
  ]) assert.deepEqual(productionRowActions({ ...record, actions: ['confirm_cad', 'void', 'withdraw_submission', 'confirm_void'], ...overrides }), { submit: null, void: null })
  assert.deepEqual(productionRowActions({ ...record, status: '待确认作废', actions: ['void', 'withdraw_submission'] }), { submit: null, void: null })
})
