import test from 'node:test'
import assert from 'node:assert/strict'
import { assignProductionHandler } from './production-order-assignment.js'
import { productionNextStatus } from '../../shared/production-actions.js'
import { productionNeedsCadConfirmation } from '../../shared/production-entry.js'

function fixture() {
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  const query = async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params })
    return { rows: sql.includes('SELECT u.name FROM users') ? [{ name: '跟单员' }] : [] }
  }
  return { client: { query } as never, calls, payload: { orderType: [], workflowChoicesDeferred: true } as Record<string, unknown> }
}

test('handler assignment accepts an assigned follower or the acting super admin themself', async () => {
  const { client, calls } = fixture()
  await assignProductionHandler(client, 'order-1', {}, { handlerId: 'admin-union' }, true, 'admin-union')
  const eligibility = calls[0]!
  assert.match(eligibility.sql, /r\.code = 'order_follower'/)
  assert.match(eligibility.sql, /r\.code = 'super_admin'/)
  assert.match(eligibility.sql, /design_dev/)
  assert.deepEqual(eligibility.params, ['admin-union', 'admin-union'])
})

test('deferred quote order requires explicit CAD and product-image choices at assignment', async () => {
  for (const [input, error] of [
    [{ orderType: '样品' }, 'production_order_needs_cad_confirmation_required'],
    [{ orderType: '大货', needsCadConfirmation: false }, 'production_order_needs_product_images_required'],
    [{ orderType: '大货', needsCadConfirmation: false, needsProductImages: false }, 'production_order_needs_mold_required'],
  ] as const) {
    const { client, payload } = fixture()
    await assert.rejects(assignProductionHandler(client, 'order-1', payload, { handlerId: 'on-follower', urgency: '正常交期', ...input }, false), new RegExp(error))
  }
})

test('assignment saves deferred choices and sample orders never require a mold', async () => {
  for (const orderType of ['样品', '大货'] as const) {
    const { client, payload } = fixture()
    await assignProductionHandler(client, 'order-1', payload, { handlerId: 'on-follower', orderType, urgency: '正常交期', needsCadConfirmation: false, needsProductImages: false, needsMold: true }, false)
    assert.deepEqual(payload.orderType, [orderType])
    assert.equal(payload.needsCadConfirmation, false)
    assert.equal(payload.needsProductImages, false)
    assert.equal(payload.needsMold, orderType === '大货')
    assert.equal(payload.workflowChoicesDeferred, undefined)
  }
})

test('existing single orders and supplementary assignment preserve their saved workflow choices', async () => {
  for (const assignmentOnly of [false, true]) {
    const { client } = fixture()
    const payload: Record<string, unknown> = { orderType: ['大货'], needsCadConfirmation: false, needsMold: true }
    await assignProductionHandler(client, 'order-1', payload, { handlerId: 'on-follower', orderType: '大货' }, assignmentOnly)
    assert.equal(payload.needsCadConfirmation, false)
    assert.equal(payload.needsMold, true)
  }
})

test('ordinary orders accept changed CAD and mold choices before assignment and use the selected CAD route', async () => {
  const { client } = fixture()
  for (const needsCadConfirmation of [false, true]) {
    const payload: Record<string, unknown> = { orderType: ['大货'], needsCadConfirmation: !needsCadConfirmation, needsProductImages: true, needsMold: false }
    await assignProductionHandler(client, 'order-1', payload, { handlerId: 'on-follower', orderType: '大货', needsCadConfirmation, needsProductImages: false, needsMold: true }, false)
    assert.equal(payload.needsCadConfirmation, needsCadConfirmation)
    assert.equal(payload.needsProductImages, false)
    assert.equal(payload.needsMold, true)
    assert.equal(productionNextStatus('confirm_order', undefined, '大货', false, productionNeedsCadConfirmation(payload)), needsCadConfirmation ? '待提交CAD' : '待确认供应商')
  }
})

test('changing an ordinary bulk order to a sample clears its mold requirement', async () => {
  const { client } = fixture()
  const payload: Record<string, unknown> = { orderType: ['大货'], needsCadConfirmation: true, needsMold: true }
  await assignProductionHandler(client, 'order-1', payload, { handlerId: 'on-follower', orderType: '样品', needsCadConfirmation: false, needsProductImages: true, needsMold: true }, false)
  assert.equal(payload.needsCadConfirmation, false)
  assert.equal(payload.needsMold, false)
})

test('supplementary assignment after the initial stage cannot overwrite workflow choices', async () => {
  const { client } = fixture()
  const payload: Record<string, unknown> = { needsCadConfirmation: false, needsMold: true }
  await assignProductionHandler(client, 'order-1', payload, { handlerId: 'on-follower', orderType: '样品', needsCadConfirmation: true, needsMold: false }, true)
  assert.equal(payload.needsCadConfirmation, false)
  assert.equal(payload.needsMold, true)
})
