import assert from 'node:assert/strict'
import test from 'node:test'
import { assertProductionListAction, productionFollowerValue, productionListActionSummary, validateProductionListAction } from './productionListAction'
import type { ProductionDetail } from './productionWorkspaceTypes'

const detail = { status: '待确认供应商', actions: ['confirm_supplier'], complete: false, voided: false, orderType: '样品', material: 'S925', payload: {}, cadImages: [], sampleImages: [], moldImages: [] } as unknown as ProductionDetail
const follower = { followerSku: 'SKU', followerRequirements: '确认的规格' }
const supplier = { action: 'confirm_supplier', supplier: '测试供应商', quoterUnionId: 'quoter', needLaborConfirmation: true }
const validate = (input: { action: string } & Record<string, unknown>, overrides: Partial<ProductionDetail> = {}, files: File[] = [], mobile = false) => validateProductionListAction({ ...detail, ...overrides }, input, follower, files, mobile)

test('supplier decisions require follower data and explicit labor flow, with existing skip rules', () => {
  assert.equal(validate(supplier), null)
  assert.match(validate({ ...supplier, needLaborConfirmation: undefined })!, /工费流程/)
  assert.match(validateProductionListAction(detail, supplier, { ...follower, followerRequirements: ' ' }, [], false)!, /跟单生产要求/)
  const skip = { ...supplier, needLaborConfirmation: false }
  assert.match(validate(skip)!, /仅易发配件或 K 金/)
  assert.equal(validate(skip, { material: '18K' }), null)
  assert.equal(validate({ ...skip, supplier: '易发配件' }), null)
  assert.equal(productionFollowerValue({ ...detail, payload: { fields: { 'SKU(跟单提供)': 'LEGACY-SKU', '生产要求（跟单填写）': '历史要求' } } }, 'followerSku'), 'LEGACY-SKU')
})

test('stale state, denied permissions and completed records cannot advance', () => {
  assert.doesNotThrow(() => assertProductionListAction(detail, 'confirm_supplier', detail.status))
  for (const changed of [{ actions: [] }, { status: '待合同下单' }, { complete: true }, { voided: true }]) {
    assert.throws(() => assertProductionListAction({ ...detail, ...changed }, 'confirm_supplier', detail.status), /环节或权限已变化/)
  }
})

test('CAD and mobile media require appropriate files and enforce attachment limits', () => {
  assert.match(validate({ action: 'submit_cad' })!, /CAD/)
  const photo = new File(['photo'], 'photo.jpg', { type: 'image/jpeg' })
  const video = new File(['video'], 'video.mp4', { type: 'video/mp4' })
  const pdf = new File(['pdf'], 'cad.pdf', { type: 'application/pdf' })
  assert.equal(validate({ action: 'submit_cad' }, {}, [pdf]), null)
  for (const action of ['submit_sample_photos', 'submit_mold_photos']) {
    assert.match(validate({ action }, {}, [photo, video])!, /手机/)
    assert.match(validate({ action }, {}, [photo], true)!, /视频/)
    assert.match(validate({ action }, {}, [video], true)!, /照片/)
    assert.equal(validate({ action }, {}, [photo, video], true), null)
    assert.match(validate({ action }, {}, Array.from({ length: 11 }, () => photo), true)!, /10/)
  }
  assert.match(validate({ action: 'submit_cad' }, {}, [new File([new Uint8Array(16 * 1024 * 1024 + 1)], 'large.pdf', { type: 'application/pdf' })])!, /16 MB/)
})

test('decisions validate reasons, quantities and sample versus bulk outcomes', () => {
  assert.match(validate({ action: 'confirm_cad', cadResult: '重画' })!, /原因/)
  assert.equal(validate({ action: 'confirm_cad', cadResult: '重画', reason: '修正尺寸' }), null)
  assert.match(validate({ action: 'confirm_remake', remakeResult: '确认退货' })!, /原因/)
  for (const orderQuantity of [0, -1, 1.5, NaN]) assert.match(validate({ action: 'confirm_sample', sampleResult: '确认做大货', orderQuantity })!, /大货数量/)
  assert.equal(validate({ action: 'confirm_sample', sampleResult: '确认做大货', orderQuantity: 10 }), null)
  assert.match(validate({ action: 'confirm_sample', sampleResult: '重新做' }, { orderType: '大货' })!, /确认结果/)
  assert.match(validate({ action: 'confirm_order', orderType: '大货', handlerId: 'follower', orderQuantity: 0, needsCadConfirmation: false })!, /模具/)
  assert.equal(validate({ action: 'confirm_order', orderType: '大货', handlerId: 'follower', orderQuantity: 0, needsCadConfirmation: false, needsMold: false }), null)
})

test('void uses the same entry with direct, request and confirmation semantics', () => {
  assert.equal(validate({ action: 'void' }, { status: '待指派跟单员' }), null)
  assert.match(validate({ action: 'void' })!, /作废原因/)
  assert.match(validate({ action: 'void', reason: '   ' })!, /作废原因/)
  assert.equal(validate({ action: 'void', reason: '客户取消订单' }), null)
  assert.equal(validate({ action: 'confirm_void' }), null)
  assert.match(productionListActionSummary({ action: 'void' }, { status: '待指派跟单员' }), /直接作废并删除/)
  assert.match(productionListActionSummary({ action: 'void', reason: '客户取消订单' }, detail), /等待本单跟单员确认.*客户取消订单/)
})

test('void and withdrawal independently recheck status and permissions', () => {
  for (const [status, action] of [['待指派跟单员', 'void'], ['待确认CAD', 'void'], ['待确认作废', 'confirm_void'], ['工费确认中', 'withdraw_submission'], ['待合同下单', 'withdraw_submission']]) {
    const current = { ...detail, status, actions: [action] }
    assert.doesNotThrow(() => assertProductionListAction(current, action, status))
    assert.throws(() => assertProductionListAction({ ...current, actions: [] }, action, status), /环节或权限已变化/)
    assert.throws(() => assertProductionListAction({ ...current, status: '已作废' }, action, status), /环节或权限已变化/)
    assert.throws(() => assertProductionListAction({ ...current, complete: true }, action, status), /环节或权限已变化/)
  }
  assert.match(productionListActionSummary({ action: 'withdraw_submission' }), /草稿.*重新审核.*曾下发/)
})
