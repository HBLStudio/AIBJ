import assert from 'node:assert/strict'
import test from 'node:test'
import { productionListActionAllowed, productionRowActionLabel, productionRowActions } from './productionRowAction'

const record = { status: '待确认CAD', orderType: '样品', complete: false, voided: false, actions: ['confirm_cad'] }

test('voided owner replaces void control with resubmit and design void confirms immediately', () => {
  assert.deepEqual(productionRowActions({ ...record, status: '已作废', voided: true, canResubmit: true }).void, { action: 'resubmit', label: '再次提交' })
  assert.equal(productionRowActions({ ...record, status: '已作废', voided: true, canResubmit: false }).void, null)
  assert.deepEqual(productionRowActions({ ...record, status: '待确认供应商', actions: ['void'], designSalesperson: true }).void, { action: 'void', label: '直接作废' })
})

test('current action labels match the shared workflow for every actionable stage', () => {
  for (const [status, action, label] of [
    ['待指派跟单员', 'confirm_order', '业务指派跟单'],
    ['待提交CAD', 'submit_cad', '跟单提交CAD图'],
    ['待确认CAD', 'confirm_cad', '业务确认CAD图'],
    ['待确认供应商', 'confirm_supplier', '跟单确认供应商'],
    ['待提交样品图', 'submit_sample_photos', '跟单提交产品影像'],
    ['待提交模具影像', 'submit_mold_photos', '跟单提交版种影像'],
    ['待确认模具影像', 'confirm_mold', '业务确认版种影像'],
    ['待确认样品', 'confirm_sample', '业务确认样品'],
    ['待重新做判断', 'confirm_remake', '跟单确认是否重做'],
    ['待确认作废', 'confirm_void', '跟单确认是否作废'],
  ]) assert.equal(productionRowActionLabel({ ...record, status, actions: [action] }), label)
  assert.equal(productionRowActionLabel({ ...record, status: '待确认样品', orderType: '大货', actions: ['confirm_sample'] }), '业务确认大货')
  assert.equal(productionRowActionLabel({ ...record, status: '待提交样品图', orderType: '大货', needsProductImages: false, actions: ['submit_sample_photos'] }), '跟单直接入库')
  assert.equal(productionRowActionLabel({ ...record, status: '待提交样品图', orderType: '样品', needsProductImages: false, actions: ['submit_sample_photos'] }), '跟单直接入库')
})

test('mold confirmation only continues with an independent void action', () => {
  const mold = { ...record, status: '待确认模具影像', orderType: '大货', actions: ['confirm_mold', 'void', 'return_to_step'] }
  assert.deepEqual(productionRowActions(mold), {
    submit: { action: 'confirm_mold', label: '业务确认版种影像' },
    return: null, withdraw: null, pause: null, void: { action: 'void', label: '作废生产单' }, close: null,
  })
  assert.equal(productionListActionAllowed({ ...mold, actions: [] }, 'confirm_mold'), false)
})

test('unauthorized, unavailable, completed and voided records retain the detail entry', () => {
  for (const overrides of [
    { actions: [] }, { actions: undefined }, { actions: ['void'] }, { actions: ['confirm_supplier'] },
    { complete: true }, { voided: true }, { status: '已完成' }, { status: '已作废' },
    { status: '工费确认中' }, { status: '待合同下单' },
    { status: '未知状态', actions: ['confirm_order'] },
  ]) assert.equal(productionRowActionLabel({ ...record, ...overrides }), '查看详情')
})

test('the fixed submit, pause and void controls resolve independent authorized actions', () => {
  assert.deepEqual(productionRowActions({ ...record, actions: ['confirm_cad', 'request_pause', 'void'] }), {
    submit: { action: 'confirm_cad', label: '业务确认CAD图' },
    return: null,
    withdraw: null,
    pause: { action: 'request_pause', label: '暂停生产' },
    void: { action: 'void', label: '直接作废' },
    close: null,
  })
  assert.deepEqual(productionRowActions({ ...record, status: '待指派跟单员', actions: ['void'] }), {
    submit: null, void: { action: 'void', label: '直接作废' },
    return: null,
    withdraw: null,
    pause: null,
    close: null,
  })
  assert.deepEqual(productionRowActions({ ...record, status: '待确认作废', actions: ['confirm_void', 'void'] }), {
    submit: null, void: { action: 'confirm_void', label: '确认作废' },
    return: null,
    withdraw: null,
    pause: null,
    close: null,
  })
  assert.deepEqual(productionRowActions({ ...record, status: '待确认暂停', actions: ['confirm_pause', 'void'] }), {
    submit: { action: 'confirm_pause', label: '确认暂停生产' },
    return: null,
    withdraw: null,
    pause: null,
    void: null,
    close: null,
  })
  assert.deepEqual(productionRowActions({ ...record, status: '已暂停', underlyingWorkflowStatus: '工费确认中', actions: ['request_resume', 'void'] }), {
    submit: null,
    return: null,
    withdraw: null,
    pause: { action: 'request_resume', label: '启用生产' },
    void: { action: 'void', label: '作废生产单' },
    close: null,
  })
  assert.deepEqual(productionRowActions({ ...record, status: '待确认启用', actions: ['confirm_resume'] }), {
    submit: { action: 'confirm_resume', label: '确认启用生产' },
    return: null,
    withdraw: null,
    pause: null,
    void: null,
    close: null,
  })
})

test('withdrawal is independent of submit and can share the return entry', () => {
  for (const status of ['工费确认中']) {
    assert.deepEqual(productionRowActions({ ...record, status, actions: ['withdraw_submission', 'void'] }), {
      submit: null,
      return: null,
      withdraw: { action: 'withdraw_submission', label: '撤回提交' },
      pause: null,
      void: { action: 'void', label: '作废生产单' },
      close: null,
    })
  }
  const both = { ...record, status: '工费确认中', actions: ['return_to_step', 'withdraw_submission'] }
  assert.deepEqual(productionRowActions(both), {
    submit: null, return: null,
    withdraw: { action: 'withdraw_submission', label: '撤回提交' }, pause: null, void: null, close: null,
  })
  assert.equal(productionListActionAllowed(both, 'return_to_step'), false)
  assert.equal(productionListActionAllowed(both, 'withdraw_submission'), true)
  for (const status of ['待合同下单', '待确认供应商']) {
    assert.equal(productionRowActions({ ...record, status, actions: ['withdraw_submission'] }).withdraw, null)
    assert.equal(productionListActionAllowed({ ...record, status, actions: ['withdraw_submission'] }, 'withdraw_submission'), false)
  }
})

test('return is a separate action and stays hidden for completed or void-pending records', () => {
  assert.deepEqual(productionRowActions({ ...record, status: '待提交CAD', actions: ['submit_cad', 'return_to_step'] }), {
    submit: { action: 'submit_cad', label: '跟单提交CAD图' },
    return: { action: 'return_to_step', label: '退回重新指派跟单' },
    withdraw: null,
    pause: null,
    void: null,
    close: null,
  })
  for (const overrides of [{ status: '待确认作废' }, { status: '已完成' }, { status: '已作废' }, { complete: true }]) {
    assert.equal(productionRowActions({ ...record, actions: ['return_to_step'], ...overrides }).return, null)
  }
})

test('unavailable controls have no action including terminal, unknown and missing permissions', () => {
  for (const overrides of [
    { actions: [] }, { actions: undefined }, { complete: true }, { voided: true },
    { status: '已完成' }, { status: '已作废' }, { status: '未知状态' },
  ]) assert.deepEqual(productionRowActions({ ...record, actions: ['confirm_cad', 'void', 'withdraw_submission', 'confirm_void', 'return_to_step'], ...overrides }), { submit: null, return: null, withdraw: null, pause: null, void: null, close: null })
  assert.deepEqual(productionRowActions({ ...record, status: '待确认作废', actions: ['void', 'withdraw_submission', 'return_to_step'] }), { submit: null, return: null, withdraw: null, pause: null, void: null, close: null })
})

test('close request stays in the system while review is handled only from Feishu', () => {
  assert.deepEqual(productionRowActions({ ...record, status: '工费确认中', actions: ['request_close'] }).close, { action: 'request_close', label: '申请结单' })
  assert.deepEqual(productionRowActions({ ...record, status: '结单待审核', closeStatus: '待审核', actions: ['approve_close', 'reject_close'] }).close, null)
  assert.equal(productionListActionAllowed({ ...record, status: '结单待审核', closeStatus: '待审核', actions: ['approve_close', 'reject_close'] }, 'reject_close'), false)
  const rejectOnly = { ...record, status: '结单待审核', actions: ['reject_close'] }
  assert.deepEqual(productionRowActions(rejectOnly).close, null)
  assert.equal(productionListActionAllowed(rejectOnly, 'approve_close'), false)
  assert.equal(productionListActionAllowed(rejectOnly, 'reject_close'), false)
  const approveOnly = { ...record, status: '结单待审核', actions: ['approve_close'] }
  assert.deepEqual(productionRowActions(approveOnly).close, null)
  assert.equal(productionListActionAllowed(approveOnly, 'approve_close'), false)
  assert.equal(productionListActionAllowed(approveOnly, 'reject_close'), false)
  assert.equal(productionRowActions({ ...record, status: '已结单', complete: true, actions: [] }).close, null)
  assert.equal(productionRowActions({ ...record, status: '已作废', voided: true, actions: ['request_close'] }).close, null)
})
