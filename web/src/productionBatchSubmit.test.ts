import assert from 'node:assert/strict'
import test from 'node:test'
import { assertProductionBatchSubmitLatest, productionBatchSubmitInput, productionBatchSubmitPlan, validateProductionBatchSubmit } from './productionBatchSubmit'
import type { ProductionDetail } from './productionWorkspaceTypes'

const detail = { id: 'one', status: '待指派跟单员', actions: ['confirm_order'], complete: false, voided: false,
  orderType: '大货', orderQuantity: '0', handler: { unionId: 'follower', name: '跟单员' }, urgency: '正常交期',
  payload: { needsCadConfirmation: false, needsProductImages: false, needsMold: false }, cadImages: [], finalConfirmationImages: [],
} as unknown as ProductionDetail

test('batch assignment preserves individual saved quantities including zero and workflow decisions', () => {
  for (const quantity of ['0', '25', '100']) {
    const plan = productionBatchSubmitPlan({ ...detail, orderQuantity: quantity })
    assert.equal(plan.input.orderQuantity, Number(quantity))
    assert.equal(plan.input.handlerId, 'follower')
    assert.equal(plan.input.needsCadConfirmation, false)
    assert.equal(plan.input.needsProductImages, false)
    assert.equal(plan.input.needsMold, false)
    assert.equal(validateProductionBatchSubmit(plan, plan.input), null)
  }
  for (const quantity of ['', null, 'broken', '-1']) {
    const plan = productionBatchSubmitPlan({ ...detail, orderQuantity: quantity })
    assert.match(validateProductionBatchSubmit(plan, plan.input)!, /数量/)
  }
  const deferred = productionBatchSubmitPlan({ ...detail, payload: { workflowChoicesDeferred: true } })
  assert.match(validateProductionBatchSubmit(deferred, deferred.input)!, /CAD/)
})

test('batch rejects unavailable stages, denied actions, deleted outcomes and mobile-only uploads', () => {
  for (const change of [{ actions: [] }, { complete: true }, { voided: true }, { status: '待确认作废', actions: ['confirm_void'] }, { status: '工费确认中', actions: ['withdraw_submission'] }]) {
    assert.throws(() => productionBatchSubmitPlan({ ...detail, ...change }), /没有/)
  }
  const mediaRequired = { ...detail, payload: { ...detail.payload as Record<string, unknown>, needsProductImages: true } }
  for (const [status, action] of [['待提交样品图', 'submit_sample_photos'], ['待提交模具影像', 'submit_mold_photos']]) {
    assert.throws(() => productionBatchSubmitPlan({ ...mediaRequired, status, actions: [action] }), /手机/)
  }
  const bulkNoMedia = productionBatchSubmitPlan({ ...detail, orderType: '大货', status: '待提交样品图', actions: ['submit_sample_photos'] })
  assert.equal(bulkNoMedia.task.action, 'submit_sample_photos')
  assert.equal(bulkNoMedia.task.label, '跟单直接入库')
  assert.equal(validateProductionBatchSubmit(bulkNoMedia, productionBatchSubmitInput(bulkNoMedia)), null)
  const sampleNoMedia = productionBatchSubmitPlan({ ...detail, orderType: '样品', status: '待提交样品图', actions: ['submit_sample_photos'] })
  assert.equal(sampleNoMedia.task.action, 'submit_sample_photos')
  assert.equal(sampleNoMedia.task.label, '跟单直接入库')
  assert.equal(validateProductionBatchSubmit(sampleNoMedia, productionBatchSubmitInput(sampleNoMedia)), null)
})

test('batch decisions require explicit results, reasons and sample-to-bulk quantities', () => {
  const cad = productionBatchSubmitPlan({ ...detail, status: '待确认CAD', actions: ['confirm_cad'] })
  assert.match(validateProductionBatchSubmit(cad, productionBatchSubmitInput(cad))!, /结果/)
  assert.match(validateProductionBatchSubmit(cad, productionBatchSubmitInput(cad, '重画'))!, /原因/)
  assert.equal(validateProductionBatchSubmit(cad, productionBatchSubmitInput(cad, '可生产')), null)
  const sample = productionBatchSubmitPlan({ ...detail, orderType: '样品', status: '待确认样品', actions: ['confirm_sample'] })
  assert.match(validateProductionBatchSubmit(sample, productionBatchSubmitInput(sample, '确认做大货', '', ''))!, /大货数量/)
  const input = productionBatchSubmitInput(sample, '确认做大货', '', '5')
  assert.equal(input.orderQuantity, 5)
  assert.match(validateProductionBatchSubmit(sample, input)!, /版种/)
  for (const needsMold of [true, false]) {
    const selected = productionBatchSubmitInput(sample, '确认做大货', '', '5', needsMold, false)
    assert.equal(selected.needsMold, needsMold)
    assert.equal(validateProductionBatchSubmit(sample, selected), null)
    assert.equal(productionBatchSubmitInput(sample, '入库发货', '', '', needsMold).needsMold, undefined)
  }
  const bulk = productionBatchSubmitPlan({ ...detail, orderType: '大货', status: '待确认样品', actions: ['confirm_sample'], payload: { needsProductImages: true } })
  assert.deepEqual(bulk.options, ['入库发货', '退回重交影像'])
  assert.match(validateProductionBatchSubmit(bulk, productionBatchSubmitInput(bulk, '退回重交影像'))!, /原因/)
  assert.equal(validateProductionBatchSubmit(bulk, productionBatchSubmitInput(bulk, '退回重交影像', '影像不是本单')), null)
  const noMediaBulk = productionBatchSubmitPlan({ ...detail, orderType: '大货', status: '待确认样品', actions: ['confirm_sample'], needsProductImages: false, payload: { needsProductImages: false } })
  assert.deepEqual(noMediaBulk.options, ['入库发货'])
})

test('supplier confirmation uses saved per-order supplier, quoter, follower data and final image validation', () => {
  const supplier = { ...detail, status: '待确认供应商', actions: ['confirm_supplier'], material: '18K',
    supplier: '供应商甲', quoter: { unionId: 'quoter', name: '报价员' }, followerSku: '0', followerRequirements: '要求',
    payload: { skipLaborConfirmation: false }, finalConfirmationImages: [{ fileToken: 'photo', url: '/photo', name: '确认.jpg', contentType: 'image/jpeg' }] }
  const plan = productionBatchSubmitPlan(supplier)
  assert.equal(plan.input.supplier, '供应商甲')
  assert.equal(plan.input.needLaborConfirmation, true)
  assert.equal(validateProductionBatchSubmit(plan, plan.input), null)
  const empty = productionBatchSubmitPlan({ ...supplier, finalConfirmationImages: [] })
  assert.match(validateProductionBatchSubmit(empty, empty.input)!, /最终确认图片/)
  const noChoice = productionBatchSubmitPlan({ ...supplier, payload: {} })
  assert.equal(noChoice.input.needLaborConfirmation, true)
  assert.equal(validateProductionBatchSubmit(noChoice, noChoice.input), null)
  for (const payload of [{ skipLaborConfirmation: 'true' }, { laborFlow: '否' }]) {
    const saved = productionBatchSubmitPlan({ ...supplier, payload })
    assert.equal(saved.input.needLaborConfirmation, false)
  }
})

test('retry never advances a new stage and rejects changed saved data or ownership', () => {
  const plan = productionBatchSubmitPlan(detail)
  assert.doesNotThrow(() => assertProductionBatchSubmitLatest(plan, structuredClone(detail)))
  for (const change of [{ actions: [] }, { status: '待提交CAD' }, { complete: true }, { orderQuantity: '9' }, { handler: null }, { salesperson: { unionId: 'other', name: '他人' } }]) {
    assert.throws(() => assertProductionBatchSubmitLatest(plan, { ...detail, ...change }), /变化/)
  }
})

test('batch accepts an eligible voided order for resubmission without requiring old workflow inputs', () => {
  const source = { ...detail, status: '已作废', voided: true, canResubmit: true, actions: [],
    orderQuantity: '0', handler: null, payload: { orderQuantity: 0, remark: '', finalConfirmationImages: [] } }
  const plan = productionBatchSubmitPlan(source, 'resubmit')
  assert.equal(plan.task.action, 'resubmit')
  assert.equal(plan.task.label, '重新提交已作废生产单（生成新单）')
  assert.deepEqual(productionBatchSubmitInput(plan), { action: 'resubmit' })
  assert.equal(validateProductionBatchSubmit(plan, productionBatchSubmitInput(plan)), null)
  assert.deepEqual(source.payload, { orderQuantity: 0, remark: '', finalConfirmationImages: [] })
})

test('batch resubmission requires the same permission as the single-order action', () => {
  for (const source of [
    { ...detail, status: '已作废', voided: true, canResubmit: false, actions: [] },
    { ...detail, status: '已作废', voided: true, actions: [] },
    { ...detail, status: '待确认作废', voided: false, canResubmit: false, actions: ['confirm_void'] },
    { ...detail, status: '退货', voided: true, canResubmit: false, remakeResult: '确认退货', actions: [] },
  ]) assert.throws(() => productionBatchSubmitPlan(source, 'resubmit'), /没有/)
})

test('batch resubmission rejects permission, saved business data and design ownership changes before creating a new order', () => {
  const source = { ...detail, status: '已作废', voided: true, canResubmit: true, actions: [],
    designSalesperson: true, updatedAt: '2026-11-13T06:00:00Z', payload: { remark: '', orderQuantity: 0 } }
  const plan = productionBatchSubmitPlan(source, 'resubmit')
  assert.doesNotThrow(() => assertProductionBatchSubmitLatest(plan, structuredClone(source)))
  for (const change of [
    { canResubmit: false }, { voided: false }, { status: '待确认供应商' }, { designSalesperson: false },
    { salesperson: { unionId: 'other', name: '其他业务员' } },
    { sku: '变更后的款号' }, { orderType: '样品' }, { orderQuantity: '12' },
    { updatedAt: '2026-11-13T06:01:00Z' }, { payload: { remark: '新备注', orderQuantity: 0 } },
  ]) assert.throws(() => assertProductionBatchSubmitLatest(plan, { ...source, ...change }), /变化/)
})

test('regular batch submission and the resubmission menu handle only their own eligible records', () => {
  const voided = { ...detail, status: '已作废', voided: true, canResubmit: true, actions: [] }
  assert.throws(() => productionBatchSubmitPlan(voided), /没有/)
  assert.throws(() => productionBatchSubmitPlan(detail, 'resubmit'), /没有/)
  assert.equal(productionBatchSubmitPlan(voided, 'resubmit').task.action, 'resubmit')
  assert.equal(productionBatchSubmitPlan(detail).task.action, 'confirm_order')
})
