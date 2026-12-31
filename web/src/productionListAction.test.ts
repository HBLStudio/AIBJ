import assert from 'node:assert/strict'
import test from 'node:test'
import { assertProductionListAction, productionFollowerValue, productionListActionSummary, validateProductionListAction } from './productionListAction'
import type { ProductionDetail } from './productionWorkspaceTypes'

const finalImage = { fileToken: 'final-1', name: '确认.jpg', contentType: 'image/jpeg', url: '/final.jpg' }
const detail = { status: '待确认供应商', actions: ['confirm_supplier'], complete: false, voided: false, orderType: '样品', material: 'S925', payload: {}, cadImages: [], sampleImages: [], moldImages: [], finalConfirmationImages: [finalImage] } as unknown as ProductionDetail
const follower = { followerSku: 'SKU', followerRequirements: '确认的规格' }
const supplier = { action: 'confirm_supplier', supplier: '测试供应商', quoterUnionId: 'quoter', needLaborConfirmation: true }
const validate = (input: { action: string } & Record<string, unknown>, overrides: Partial<ProductionDetail> = {}, files: File[] = [], mobile = false) => validateProductionListAction({ ...detail, ...overrides }, input, follower, files, mobile)

test('mold confirmation needs no return decision and clearly hands off to follower product media', () => {
  const mold = { ...detail, status: '待确认模具影像', orderType: '大货', actions: ['confirm_mold'] }
  assert.equal(validate({ action: 'confirm_mold' }, mold), null)
  assert.equal(productionListActionSummary({ action: 'confirm_mold' }), '确认版种影像后进入「跟单提交产品影像」，由本单跟单员提交产品照片，视频可选。')
  assert.doesNotThrow(() => assertProductionListAction(mold, 'confirm_mold', '待确认模具影像'))
})

test('CAD reassignment has a fixed target and requires a reason', () => {
  const current = { ...detail, status: '待提交CAD', actions: ['return_to_step'] }
  const input = { action: 'return_to_step', returnToStatus: '待指派跟单员', reason: '检查图纸' }
  assert.match(validate({ action: 'return_to_step' }, current)!, /请选择退回节点/)
  assert.match(validate({ ...input, reason: '  ' }, current)!, /退回原因/)
  for (const returnToStatus of ['待确认CAD', '待确认供应商', '工费确认中', '已作废']) {
    assert.match(validate({ ...input, returnToStatus }, current)!, /不适用于当前流程/)
  }
  assert.equal(validate(input, current), null)
  assert.match(productionListActionSummary(input), /业务指派跟单.*检查图纸.*CAD.*清空/)
  assert.doesNotThrow(() => assertProductionListAction(current, input.action, current.status))
  assert.throws(() => assertProductionListAction({ ...current, actions: [] }, input.action, current.status), /权限已变化/)
  assert.match(validate(input)!, /不适用于当前流程/)
})

test('supplier decisions require follower data and explicit labor flow, with existing skip rules', () => {
  assert.equal(validate(supplier), null)
  assert.match(validate({ ...supplier, needLaborConfirmation: undefined })!, /是否需要工费审核/)
  assert.match(validateProductionListAction(detail, supplier, { ...follower, followerRequirements: ' ' }, [], false)!, /跟单生产要求/)
  const skip = { ...supplier, needLaborConfirmation: false }
  assert.match(validate(skip)!, /仅易发配件或 K 金/)
  assert.equal(validate(skip, { material: '18K' }), null)
  assert.equal(validate({ ...skip, supplier: '易发配件' }), null)
  assert.equal(productionFollowerValue({ ...detail, payload: { fields: { 'SKU(跟单提供)': 'LEGACY-SKU', '生产要求（跟单填写）': '历史要求' } } }, 'followerSku'), 'LEGACY-SKU')
})

test('supplier final images are required for both labor paths and accept saved or newly selected images', () => {
  for (const needLaborConfirmation of [true, false]) {
    const input = { ...supplier, needLaborConfirmation }
    const empty = { material: '18K', finalConfirmationImages: [] }
    assert.match(validate(input, empty)!, /最终确认图片/)
    assert.match(validate(input, { ...empty, cadImages: [finalImage], productImages: [finalImage] })!, /最终确认图片/)
    const image = new File(['image'], '确认.jpg', { type: 'image/jpeg' })
    assert.equal(validate(input, empty, [image]), null)
    assert.match(validate(input, empty, [new File(['video'], '视频.mp4', { type: 'video/mp4' })])!, /仅支持图片/)
    assert.match(validate(input, { ...empty, finalConfirmationImages: Array(10).fill(finalImage) }, [image])!, /10/)
  }
})

test('stale state, denied permissions and completed records cannot advance', () => {
  assert.doesNotThrow(() => assertProductionListAction(detail, 'confirm_supplier', detail.status))
  for (const changed of [{ actions: [] }, { status: '待合同下单' }, { complete: true }, { voided: true }]) {
    assert.throws(() => assertProductionListAction({ ...detail, ...changed }, 'confirm_supplier', detail.status), /环节或权限已变化/)
  }
})

test('CAD keeps attachment limits while mobile media only requires valid photos and videos', () => {
  assert.match(validate({ action: 'submit_cad' })!, /CAD/)
  const photo = new File(['photo'], 'photo.jpg', { type: 'image/jpeg' })
  const video = new File(['video'], 'video.mp4', { type: 'video/mp4' })
  const pdf = new File(['pdf'], 'cad.pdf', { type: 'application/pdf' })
  assert.equal(validate({ action: 'submit_cad' }, {}, [pdf]), null)
  for (const action of ['submit_sample_photos', 'submit_mold_photos']) {
    assert.match(validate({ action }, {}, [photo, video])!, /手机/)
    assert.equal(validate({ action }, {}, [photo], true), null)
    assert.match(validate({ action }, {}, [video], true)!, /照片/)
    assert.equal(validate({ action }, {}, [photo, video], true), null)
    assert.equal(validate({ action }, {}, [...Array.from({ length: 101 }, () => photo), video], true), null)
    const oversized = new File([new Uint8Array(16 * 1024 * 1024 + 1)], 'large.mov', { type: 'video/quicktime' })
    assert.equal(validate({ action }, {}, [photo, oversized], true), null)
    const savedPhotos = Array.from({ length: 10 }, (_, index) => ({ name: `${index}.jpg`, contentType: 'image/jpeg', fileToken: `old-${index}`, url: `/saved-${index}.jpg` }))
    assert.equal(validate({ action }, { sampleImages: savedPhotos, moldImages: savedPhotos }, [video], true), null)
    assert.match(validate({ action }, {}, [photo, video, pdf], true)!, /格式不支持/)
  }
  assert.match(validate({ action: 'submit_cad' }, {}, Array.from({ length: 11 }, () => photo))!, /10/)
  assert.match(validate({ action: 'submit_cad' }, {}, [Object.defineProperty(new File(['x'], 'large.pdf', { type: 'application/pdf' }), 'size', { value: 1024 * 1024 * 1024 + 1 })])!, /1024MB/)
})

test('no-media product step validates on desktop and mobile without files while mold media stays mobile-only', () => {
  const bulkNoMedia = { status: '待提交样品图', orderType: '大货', needsProductImages: false, payload: { needsProductImages: false } }
  const sampleNoMedia = { status: '待提交样品图', orderType: '样品', needsProductImages: false, payload: { needsProductImages: false } }
  assert.equal(validate({ action: 'submit_sample_photos' }, bulkNoMedia, [], false), null)
  assert.equal(validate({ action: 'submit_sample_photos' }, bulkNoMedia, [], true), null)
  assert.equal(validate({ action: 'submit_sample_photos' }, sampleNoMedia, [], false), null)
  assert.match(validate({ action: 'submit_mold_photos' }, bulkNoMedia, [], false)!, /手机/)
  assert.match(productionListActionSummary({ action: 'submit_sample_photos' }, bulkNoMedia as unknown as ProductionDetail), /无需提交产品影像，将直接入库/)
  assert.match(productionListActionSummary({ action: 'submit_sample_photos' }, sampleNoMedia as unknown as ProductionDetail), /无需提交产品影像，将直接入库/)
  assert.match(productionListActionSummary({ action: 'confirm_mold' }, bulkNoMedia as unknown as ProductionDetail), /跟单直接入库/)
})

test('decisions validate reasons, quantities and sample versus bulk outcomes', () => {
  assert.match(validate({ action: 'confirm_cad', cadResult: '重画' })!, /原因/)
  assert.equal(validate({ action: 'confirm_cad', cadResult: '重画', reason: '修正尺寸' }), null)
  assert.match(validate({ action: 'confirm_remake', remakeResult: '确认退货' })!, /原因/)
  for (const orderQuantity of [0, -1, 1.5, NaN]) assert.match(validate({ action: 'confirm_sample', sampleResult: '确认做大货', orderQuantity })!, /大货数量/)
  assert.match(validate({ action: 'confirm_sample', sampleResult: '确认做大货', orderQuantity: 10 }, { payload: { needsMold: true } })!, /请选择是否需要确认版种/)
  for (const needsMold of [true, false]) {
    const input = { action: 'confirm_sample', sampleResult: '确认做大货', orderQuantity: 10, needsMold, needsProductImages: !needsMold }
    assert.match(validate({ ...input, needsProductImages: undefined })!, /请选择是否需要提供产品影像/)
    assert.equal(validate(input, { payload: { needsMold: !needsMold } }), null)
    assert.match(productionListActionSummary(input), new RegExp(needsMold ? '需要确认版种' : '无需确认版种'))
  }
  assert.match(validate({ action: 'confirm_sample', sampleResult: '重新做' }, { orderType: '大货' })!, /确认结果/)
  assert.match(validate({ action: 'confirm_sample', sampleResult: '退回重交影像' }, { orderType: '大货' })!, /原因/)
  assert.equal(validate({ action: 'confirm_sample', sampleResult: '退回重交影像', reason: '影像不是本单' }, { orderType: '大货' }), null)
  assert.match(validate({ action: 'confirm_sample', sampleResult: '退回重交影像', reason: '影像不是本单' }, { orderType: '大货', needsProductImages: false })!, /确认结果/)
  assert.match(productionListActionSummary({ action: 'confirm_sample', sampleResult: '退回重交影像', reason: '影像不是本单' }), /重新提交产品影像.*原提交保留.*影像不是本单/)
  assert.match(validate({ action: 'confirm_order', orderType: '大货', handlerId: 'follower', orderQuantity: 0, needsCadConfirmation: false, needsProductImages: false })!, /版种/)
  assert.equal(validate({ action: 'confirm_order', orderType: '大货', handlerId: 'follower', orderQuantity: 0, needsCadConfirmation: false, needsProductImages: false, needsMold: false }), null)
})

test('void uses the same entry with direct, request and screenshot-required confirmation semantics', () => {
  assert.equal(validate({ action: 'void' }, { status: '待指派跟单员' }), null)
  assert.match(validate({ action: 'void' })!, /作废原因/)
  assert.match(validate({ action: 'void', reason: '   ' })!, /作废原因/)
  assert.equal(validate({ action: 'void', reason: '客户取消订单' }), null)
  assert.match(validate({ action: 'confirm_void' })!, /供应商确认/)
  assert.equal(validateProductionListAction(detail, { action: 'confirm_void' }, { followerSku: '', followerRequirements: '' }, [new File(['img'], 'ok.png', { type: 'image/png' })], false), null)
  assert.match(validate({ action: 'request_pause' })!, /暂停生产原因/)
  assert.equal(validate({ action: 'request_pause', reason: '客户暂缓' }), null)
  assert.equal(validate({ action: 'request_resume' }), null)
  assert.match(validate({ action: 'confirm_pause' })!, /供应商确认/)
  assert.match(validate({ action: 'confirm_resume' })!, /供应商确认/)
  assert.match(productionListActionSummary({ action: 'void' }, { status: '待指派跟单员' }), /原单将在「已作废」视图保留/)
  assert.match(productionListActionSummary({ action: 'void', reason: '客户取消订单' }, detail), /等待本单跟单员确认.*客户取消订单/)
})

test('void and withdrawal independently recheck status and permissions', () => {
  for (const [status, action] of [['待指派跟单员', 'void'], ['待确认CAD', 'void'], ['待确认作废', 'confirm_void'], ['工费确认中', 'withdraw_submission']]) {
    const current = { ...detail, status, actions: [action] }
    assert.doesNotThrow(() => assertProductionListAction(current, action, status))
    assert.throws(() => assertProductionListAction({ ...current, actions: [] }, action, status), /环节或权限已变化/)
    assert.throws(() => assertProductionListAction({ ...current, status: '已作废' }, action, status), /环节或权限已变化/)
    assert.throws(() => assertProductionListAction({ ...current, complete: true }, action, status), /环节或权限已变化/)
  }
  assert.match(productionListActionSummary({ action: 'withdraw_submission', reason: '修正供应商' }), /跟单确认供应商.*理由：修正供应商.*本地生产单、唯一关联工费、合同从未下发且工费仍由报价员处理.*原工费审核记录保留/)
})

test('production list withdrawal requires a reason', () => {
  assert.match(validate({ action: 'withdraw_submission' })!, /退回原因/)
  assert.match(validate({ action: 'withdraw_submission', reason: '  ' })!, /退回原因/)
  assert.equal(validate({ action: 'withdraw_submission', reason: '修正供应商' }), null)
})
