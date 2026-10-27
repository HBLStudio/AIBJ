import test from 'node:test'
import assert from 'node:assert/strict'
import { assignProductionHandler } from './production-order-assignment.js'

function fixture() {
  const query = async (sql: string) => ({ rows: sql.includes('SELECT 1 FROM users') ? [{ name: '跟单员' }] : [] })
  return { client: { query } as never, payload: { orderType: [], workflowChoicesDeferred: true } as Record<string, unknown> }
}

test('deferred quote order requires explicit CAD and bulk mold choices at assignment', async () => {
  for (const [input, error] of [
    [{ orderType: '样品' }, 'production_order_needs_cad_confirmation_required'],
    [{ orderType: '大货', needsCadConfirmation: false }, 'production_order_needs_mold_required'],
  ] as const) {
    const { client, payload } = fixture()
    await assert.rejects(assignProductionHandler(client, 'order-1', payload, { handlerId: 'on-follower', urgency: '正常交期', ...input }, false), new RegExp(error))
  }
})

test('assignment saves deferred choices and sample orders never require a mold', async () => {
  for (const orderType of ['样品', '大货'] as const) {
    const { client, payload } = fixture()
    await assignProductionHandler(client, 'order-1', payload, { handlerId: 'on-follower', orderType, urgency: '正常交期', needsCadConfirmation: false, needsMold: true }, false)
    assert.deepEqual(payload.orderType, [orderType])
    assert.equal(payload.needsCadConfirmation, false)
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
