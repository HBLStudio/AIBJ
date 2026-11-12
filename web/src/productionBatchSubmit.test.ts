import assert from 'node:assert/strict'
import test from 'node:test'
import { assertProductionBatchSubmitLatest, productionBatchSubmitInput, productionBatchSubmitPlan, validateProductionBatchSubmit } from './productionBatchSubmit'
import type { ProductionDetail } from './productionWorkspaceTypes'

const detail = { id: 'one', status: '待指派跟单员', actions: ['confirm_order'], complete: false, voided: false,
  orderType: '大货', orderQuantity: '0', handler: { unionId: 'follower', name: '跟单员' }, urgency: '正常交期',
  payload: { needsCadConfirmation: false, needsMold: false }, cadImages: [], finalConfirmationImages: [],
} as unknown as ProductionDetail

test('batch assignment preserves individual saved quantities including zero and workflow decisions', () => {
  for (const quantity of ['0', '25', '100']) {
    const plan = productionBatchSubmitPlan({ ...detail, orderQuantity: quantity })
    assert.equal(plan.input.orderQuantity, Number(quantity))
    assert.equal(plan.input.handlerId, 'follower')
    assert.equal(plan.input.needsCadConfirmation, false)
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
  for (const [status, action] of [['待提交样品图', 'submit_sample_photos'], ['待提交模具影像', 'submit_mold_photos']]) {
    assert.throws(() => productionBatchSubmitPlan({ ...detail, status, actions: [action] }), /手机/)
  }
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
  assert.equal(validateProductionBatchSubmit(sample, input), null)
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
  assert.match(validateProductionBatchSubmit(noChoice, noChoice.input)!, /工费审核/)
})

test('retry never advances a new stage and rejects changed saved data or ownership', () => {
  const plan = productionBatchSubmitPlan(detail)
  assert.doesNotThrow(() => assertProductionBatchSubmitLatest(plan, structuredClone(detail)))
  for (const change of [{ actions: [] }, { status: '待提交CAD' }, { complete: true }, { orderQuantity: '9' }, { handler: null }, { salesperson: { unionId: 'other', name: '他人' } }]) {
    assert.throws(() => assertProductionBatchSubmitLatest(plan, { ...detail, ...change }), /变化/)
  }
})
