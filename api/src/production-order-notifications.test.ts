import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { sendPendingFeishuTextNotification } from './feishu-notifications.js'
import { notifyProductionAction, notifyProductionCloseAction, notifyProductionProcurementOrdered, productionNotifyCopy, productionProcurementNotifyCopy, shouldSendProductionNotification } from './production-order-notifications.js'

function closeNotificationPool(requester: string) {
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params })
      if (sql.includes('SELECT close_requested_by_union_id')) {
        return { rows: [{ close_requested_by_union_id: requester, close_request_note: '客户已取消剩余数量', close_review_note: null }] }
      }
      if (sql.includes("r.code = 'production_closer'")) {
        return { rows: [{ union_id: 'closer-1' }, { union_id: 'closer-2' }] }
      }
      if (sql.includes('INSERT INTO notifications')) {
        return { rows: [{ id: `notice-${calls.filter((item) => item.sql.includes('INSERT INTO notifications')).length}` }] }
      }
      return { rows: [] }
    },
  } as never
  return { pool, calls }
}

test('close requests notify every active reviewer and results go to the saved requester', async () => {
  const request = closeNotificationPool('original-follower')
  assert.equal(await notifyProductionCloseAction(request.pool, { PUBLIC_BASE_URL: 'https://example.test', WEB_BASE_URL: null }, {
    orderId: 'order-close-1',
    action: 'request_close',
    actorUnionId: 'follower-current',
    actorName: '跟单甲',
    reason: '客户已取消剩余数量',
  }), null)
  const requestNotices = request.calls.filter((item) => item.sql.includes('INSERT INTO notifications'))
  assert.deepEqual(requestNotices.map((item) => item.params?.[0]), ['closer-1', 'closer-2'])
  assert.equal(requestNotices[0]?.params?.[1], 'production.request_close')
  assert.match(String(requestNotices[0]?.params?.[3]), /跟单甲/)
  assert.match(String(requestNotices[0]?.params?.[3]), /客户已取消剩余数量/)

  const approve = closeNotificationPool('original-follower')
  assert.equal(await notifyProductionCloseAction(approve.pool, { PUBLIC_BASE_URL: 'https://example.test', WEB_BASE_URL: null }, {
    orderId: 'order-close-1',
    action: 'approve_close',
    actorUnionId: 'closer-1',
  }), null)
  const approveNotice = approve.calls.find((item) => item.sql.includes('INSERT INTO notifications'))
  assert.equal(approveNotice?.params?.[0], 'original-follower')
  assert.equal(approveNotice?.params?.[1], 'production.approve_close')
  assert.match(String(approveNotice?.params?.[2]), /已结单/)

  const reject = closeNotificationPool('original-follower')
  assert.equal(await notifyProductionCloseAction(reject.pool, { PUBLIC_BASE_URL: 'https://example.test', WEB_BASE_URL: null }, {
    orderId: 'order-close-1',
    action: 'reject_close',
    actorUnionId: 'closer-1',
    reason: '还有尾数未完成',
  }), null)
  const rejectNotice = reject.calls.find((item) => item.sql.includes('INSERT INTO notifications'))
  assert.equal(rejectNotice?.params?.[0], 'original-follower')
  assert.equal(rejectNotice?.params?.[1], 'production.reject_close')
  assert.match(String(rejectNotice?.params?.[3]), /还有尾数未完成/)
})

test('production notifications cover CAD void sample remake and supplier branches', () => {
  assert.doesNotMatch(productionNotifyCopy('confirm_order')?.body ?? '', /CAD/)
  assert.equal(productionNotifyCopy('submit_cad')?.title, 'CAD图待确认')
  assert.equal(productionNotifyCopy('confirm_cad', '重画', '尺寸不对')?.recipient, 'follower')
  assert.match(productionNotifyCopy('confirm_cad', '重画', '尺寸不对')?.body ?? '', /尺寸不对/)
  assert.equal(productionNotifyCopy('confirm_cad', '可生产')?.title, '待确认供应商')
  assert.equal(productionNotifyCopy('confirm_cad', '作废')?.title, '生产单待确认作废')
  assert.equal(productionNotifyCopy('void', undefined, '停单')?.recipient, 'follower')
  assert.equal(productionNotifyCopy('confirm_void')?.recipient, 'salesperson')
  assert.equal(productionNotifyCopy('confirm_sample', '入库发货')?.title, '产品流程已完成')
  assert.equal(productionNotifyCopy('confirm_sample', '入库发货', undefined, '大货')?.title, '大货流程已完成')
  assert.equal(productionNotifyCopy('confirm_sample', '确认做大货')?.title, '样品已转大货，待确认供应商')
  assert.equal(productionNotifyCopy('confirm_sample', '重新做')?.title, '待确认产品能否重做')
  assert.equal(productionNotifyCopy('confirm_sample', '退回重交影像', '影像不是本单', '大货')?.title, '大货影像已退回重交')
  assert.equal(productionNotifyCopy('confirm_sample', '退回重交影像')?.recipient, 'follower')
  assert.match(productionNotifyCopy('confirm_sample', '退回重交影像', '影像不是本单')?.body ?? '', /影像不是本单/)
  assert.equal(productionNotifyCopy('confirm_remake', '可以重新提供样品')?.recipient, 'salesperson')
  assert.equal(productionNotifyCopy('confirm_remake', '确认退货')?.title, '生产单已确认退货')
  assert.equal(productionNotifyCopy('confirm_supplier')?.recipient, 'quoter')
  assert.equal(productionNotifyCopy('confirm_supplier', 'skip_labor')?.recipient, 'purchaser')
  assert.equal(productionNotifyCopy('confirm_supplier', 'skip_labor')?.title, '待合同下单')
  assert.equal(productionNotifyCopy('withdraw_submission')?.recipient, 'quoter')
  assert.equal(productionNotifyCopy('withdraw_submission')?.title, '工费审核已撤回至待确认供应商')
  assert.match(productionNotifyCopy('withdraw_submission', undefined, '更正供应商')?.body ?? '', /原因：更正供应商/)
  assert.equal(productionNotifyCopy('submit_sample_photos')?.recipient, 'salesperson')
  assert.equal(productionNotifyCopy('mark_shipped'), null)
})

test('CAD reassignment notification identifies the business owner and cleared CAD', () => {
  const copy = productionNotifyCopy('return_to_step', '待指派跟单员', '核对尺寸')
  assert.equal(copy?.recipient, 'salesperson')
  assert.match(copy?.body ?? '', /核对尺寸/)
  assert.match(copy?.body ?? '', /CAD.*清空/)
  assert.match(copy?.body ?? '', /重新指派跟单员/)
  for (const status of ['待确认CAD', '待提交CAD', '工费确认中', '待合同下单']) assert.equal(productionNotifyCopy('return_to_step', status), null)
})

test('assigning yourself as follower still sends the production assignment notice', () => {
  assert.equal(shouldSendProductionNotification('on_me', 'on_me'), false)
  assert.equal(shouldSendProductionNotification('on_me', 'on_me', true), true)
  assert.equal(shouldSendProductionNotification('on_follower', 'on_sales'), true)
  assert.equal(shouldSendProductionNotification('', 'on_sales', true), false)
})

test('follower withdrawal notifies only the quoter', async () => {
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params })
      if (sql.includes('SELECT salesperson_union_id, handler_union_id')) return { rows: [{
        salesperson_union_id: 'sales-1', order_type: '大货', handler_union_id: 'follower-1',
        payload_handler: null, quoter_union_id: 'quoter-1', purchaser_union_id: 'purchaser-1',
        skip_labor: 'false', workflow_status: '待确认供应商',
      }] }
      if (sql.includes('INSERT INTO notifications')) return { rows: [{ id: `notice-${calls.filter((item) => item.sql.includes('INSERT INTO notifications')).length}` }] }
      return { rows: [] }
    },
  } as never
  await notifyProductionAction(pool, { PUBLIC_BASE_URL: 'https://example.test', WEB_BASE_URL: null }, {
    orderId: 'order-1', action: 'withdraw_submission', actorUnionId: 'follower-1',
  })
  const notifications = calls.filter((item) => item.sql.includes('INSERT INTO notifications'))
  assert.deepEqual(notifications.map((item) => item.params?.[0]), ['quoter-1'])
  assert.equal(calls.filter((item) => item.sql.includes('INSERT INTO jobs')).length, 1)

  calls.length = 0
  const sameRecipientPool = {
    query: async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params })
      if (sql.includes('SELECT salesperson_union_id, handler_union_id')) return { rows: [{
        salesperson_union_id: 'sales-1', order_type: '大货', handler_union_id: 'follower-1',
        payload_handler: null, quoter_union_id: 'shared-role-user', purchaser_union_id: 'shared-role-user',
        skip_labor: 'false', workflow_status: '待确认供应商',
      }] }
      if (sql.includes('INSERT INTO notifications')) return { rows: [{ id: 'notice-one' }] }
      return { rows: [] }
    },
  } as never
  await notifyProductionAction(sameRecipientPool, { PUBLIC_BASE_URL: 'https://example.test', WEB_BASE_URL: null }, {
    orderId: 'order-1', action: 'withdraw_submission', actorUnionId: 'follower-1',
  })
  assert.equal(calls.filter((item) => item.sql.includes('INSERT INTO notifications')).length, 1)
})

test('production notification persistence failures are returned for request logging', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('SELECT salesperson_union_id, handler_union_id')) return { rows: [{
        salesperson_union_id: 'sales-1', order_type: '样品', handler_union_id: 'follower-1',
        payload_handler: null, quoter_union_id: null, purchaser_union_id: null,
        skip_labor: 'false', workflow_status: '待提交CAD',
      }] }
      throw new Error('database unavailable')
    },
  } as never
  const error = await notifyProductionAction(pool, { PUBLIC_BASE_URL: 'https://example.test', WEB_BASE_URL: null }, {
    orderId: 'order-1', action: 'confirm_cad', extra: '重画', actorUnionId: 'sales-1',
  })
  assert.equal(error instanceof Error, true)
})

test('procurement ordered notifications split sample and bulk recipients', () => {
  assert.deepEqual(productionProcurementNotifyCopy('样品'), {
    title: '样品待提交影像',
    body: '供应商合同已下发，流程进入样品影像提交。\n下一步：请跟进样品生产，产品就绪后使用手机提交照片（视频可选）。',
    roles: ['follower'],
  })
  assert.deepEqual(productionProcurementNotifyCopy('大货'), {
    title: '大货待提交影像',
    body: '供应商合同已下发，流程进入大货影像提交。\n下一步：请跟进大货生产，产品就绪后使用手机提交照片（视频可选）。',
    roles: ['follower'],
  })
  assert.deepEqual(productionProcurementNotifyCopy('大货', true), {
    title: '大货待提交版种影像',
    body: '供应商合同已下发，本次大货需要确认版种。\n下一步：请跟单使用手机提交版种照片（视频可选），提交后由业务确认版种。',
    roles: ['follower'],
  })
  assert.equal(productionProcurementNotifyCopy(null), null)
})

test('skipping product images keeps follower handling: both bulk and sample directly complete inbound', () => {
  const bulkProc = productionProcurementNotifyCopy('大货', false, false)!
  assert.deepEqual(bulkProc.roles, ['follower'])
  assert.equal(bulkProc.title, '大货待直接入库')
  assert.match(bulkProc.body, /直接提交入库发货/)
  const sampleProc = productionProcurementNotifyCopy('样品', false, false)!
  assert.deepEqual(sampleProc.roles, ['follower'])
  assert.equal(sampleProc.title, '样品待直接入库')
  assert.match(sampleProc.body, /直接提交入库发货/)
  assert.deepEqual(productionProcurementNotifyCopy('大货', true, false)?.roles, ['follower'])
  const confirmed = productionNotifyCopy('confirm_mold', undefined, undefined, '大货', '待提交样品图', false)!
  assert.equal(confirmed.recipient, 'follower')
  assert.equal(confirmed.title, '大货待直接入库')
  assert.match(confirmed.body, /本单不需要提供产品影像/)
  const remake = productionNotifyCopy('confirm_remake', '可以重新提供样品', undefined, '样品', '待提交样品图', false)!
  assert.match(remake.body, /直接确认入库发货/)
  const bulkInbound = productionNotifyCopy('submit_sample_photos', undefined, undefined, '大货', '已完成', false)!
  assert.equal(bulkInbound.recipient, 'salesperson')
  assert.equal(bulkInbound.title, '大货已直接入库完成')
  const sampleSubmit = productionNotifyCopy('submit_sample_photos', undefined, undefined, '样品', '已完成', false)!
  assert.equal(sampleSubmit.recipient, 'salesperson')
  assert.equal(sampleSubmit.title, '样品已直接入库完成')
  assert.match(sampleSubmit.body, /直接入库发货/)
})

test('follower production actions are distinct from salesperson actions', async () => {
  const { FOLLOWER_PRODUCTION_ACTIONS, SALES_PRODUCTION_ACTIONS } = await import('../../shared/production-order-workflow.js')
  assert.equal(SALES_PRODUCTION_ACTIONS.has('confirm_cad'), true)
  assert.equal(SALES_PRODUCTION_ACTIONS.has('submit_mold_photos'), false)
  assert.equal(SALES_PRODUCTION_ACTIONS.has('confirm_mold'), true)
  assert.equal(FOLLOWER_PRODUCTION_ACTIONS.has('submit_mold_photos'), true)
  assert.equal(FOLLOWER_PRODUCTION_ACTIONS.has('confirm_mold'), false)
  assert.equal(FOLLOWER_PRODUCTION_ACTIONS.has('confirm_void'), true)
  assert.equal(FOLLOWER_PRODUCTION_ACTIONS.has('confirm_supplier'), true)
  assert.equal(FOLLOWER_PRODUCTION_ACTIONS.has('submit_sample_photos'), true)
  assert.equal(FOLLOWER_PRODUCTION_ACTIONS.has('confirm_cad'), false)
})


test('notification copy follows real workflow outcomes rather than implying unfinished or completed steps', () => {
  const voidNotice = productionNotifyCopy('confirm_cad', '作废', '客户停单')!
  assert.match(voidNotice.body, /等待跟单确认/)
  assert.match(voidNotice.body, /尚未终止/)
  assert.match(voidNotice.body, /原因：客户停单/)
  assert.doesNotMatch(voidNotice.body, /业务确认 CAD 作废/)
  const complete = productionNotifyCopy('confirm_sample', '入库发货', undefined, '样品')!
  assert.match(complete.title, /已完成/)
  assert.doesNotMatch(complete.body, /请处理发货/)
  const bulk = productionNotifyCopy('confirm_sample', '确认做大货')!
  assert.match(bulk.body, /已生成.*大货生产单/)
  assert.doesNotMatch(bulk.body, /请填写大货数量/)
  const skip = productionNotifyCopy('confirm_supplier', 'skip_labor')!
  assert.match(skip.body, /已跳过工费审核/)
  assert.doesNotMatch(skip.body, /审核通过/)
})

test('assignment points to the current step and bulk notices do not offer sample conversion', () => {
  assert.match(productionNotifyCopy('confirm_order', undefined, undefined, '样品', '待提交CAD')!.body, /上传CAD图/)
  assert.match(productionNotifyCopy('confirm_order', undefined, undefined, '大货', '待确认供应商')!.body, /工费审核路径/)
  assert.doesNotMatch(productionNotifyCopy('submit_sample_photos', undefined, undefined, '大货')!.body, /确认做大货/)
  assert.match(productionNotifyCopy('submit_sample_photos', undefined, undefined, '大货')!.body, /退回重交影像/)
  assert.match(productionNotifyCopy('submit_sample_photos', undefined, undefined, '样品')!.body, /确认做大货/)
  assert.match(productionNotifyCopy('submit_mold_photos', undefined, undefined, '大货')!.body, /版种照片.*视频可选/)
})

test('direct void does not ask a follower to approve an already voided order', () => {
  const direct = productionNotifyCopy('void', undefined, '客户取消', '样品', '已作废')!
  assert.equal(direct.title, '生产单已作废')
  assert.doesNotMatch(direct.body, /等待跟单|请.*确认是否作废/)
  assert.match(direct.body, /工费和合同记录保留/)
})

test('mold submission asks sales to confirm the mold without offering final product outcomes', () => {
  const copy = productionNotifyCopy('submit_mold_photos', undefined, undefined, '大货')!
  assert.equal(copy.recipient, 'salesperson')
  assert.equal(copy.title, '版种待业务确认')
  assert.match(copy.body, /版种照片已提交.*视频可选.*业务确认版种/)
  assert.doesNotMatch(copy.body, /入库发货|重新制作|确认做大货|确认大货|最终结果/)
})

test('mold confirmation tells the follower to collect product photos and videos', () => {
  const copy = productionNotifyCopy('confirm_mold', undefined, undefined, '大货')!
  assert.ok(copy)
  assert.equal(copy.recipient, 'follower')
  assert.equal(copy.title, '大货待提交影像')
  assert.match(copy.body, /业务已确认版种/)
  assert.match(copy.body, /产品就绪后使用手机提交照片.*视频可选/)
  assert.doesNotMatch(copy.body, /流程已完成|入库发货|重新制作/)
})

function moldNotificationFixture(handler: string | null = 'follower-1', payloadHandler: string | null = 'legacy-follower', persist = true) {
  const calls: Array<{ sql: string; params: unknown[] }> = []
  const pool = { query: async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params })
    if (sql.includes('FROM production_orders')) return { rows: [{
      id: 'order-1', order_type: '大货', salesperson_union_id: 'sales-1',
      handler_union_id: handler, payload_handler: payloadHandler, needs_mold: 'true',
      quoter_union_id: null, purchaser_union_id: null, skip_labor: 'false', workflow_status: '待提交样品图',
    }] }
    if (sql.includes('INSERT INTO notifications')) return { rows: persist ? [{ id: 'notice-mold' }] : [] }
    return { rows: [] }
  } } as never
  return { pool, calls }
}
const notifyConfig = { PUBLIC_BASE_URL: 'https://example.test', WEB_BASE_URL: null }

test('contract mold notice queues only the assigned follower with historical assignment fallback', async () => {
  for (const handler of ['follower-1', null]) {
    const { pool, calls } = moldNotificationFixture(handler)
    await notifyProductionProcurementOrdered(pool, notifyConfig, { productionRecordId: 'order-1', actorUnionId: 'purchaser-1' })
    const notices = calls.filter(({ sql }) => sql.includes('INSERT INTO notifications'))
    assert.equal(notices.length, 1)
    assert.equal(notices[0]!.params[0], handler || 'legacy-follower')
    assert.equal(notices[0]!.params[1], 'production.procurement_ordered')
    assert.match(String(notices[0]!.params[3]), /提交后由业务确认版种/)
    assert.deepEqual(calls.find(({ sql }) => sql.includes('INSERT INTO jobs'))!.params[0], { notificationId: 'notice-mold' })
  }
})

test('mold actions persist notices for the next responsible person and queue delivery', async () => {
  for (const [action, actor, recipient] of [
    ['submit_mold_photos', 'follower-1', 'sales-1'],
    ['confirm_mold', 'sales-1', 'follower-1'],
  ] as const) {
    const { pool, calls } = moldNotificationFixture()
    assert.equal(await notifyProductionAction(pool, notifyConfig, { orderId: 'order-1', action, actorUnionId: actor }), null)
    const notices = calls.filter(({ sql }) => sql.includes('INSERT INTO notifications'))
    assert.equal(notices.length, 1)
    assert.equal(notices[0]!.params[0], recipient)
    assert.equal(notices[0]!.params[1], `production.${action}`)
    assert.deepEqual(calls.find(({ sql }) => sql.includes('INSERT INTO jobs'))!.params[0], { notificationId: 'notice-mold' })
  }
  const legacy = moldNotificationFixture(null)
  assert.equal(await notifyProductionAction(legacy.pool, notifyConfig, { orderId: 'order-1', action: 'confirm_mold', actorUnionId: 'sales-1' }), null)
  assert.equal(legacy.calls.find(({ sql }) => sql.includes('INSERT INTO notifications'))!.params[0], 'legacy-follower')
})

test('mold confirmation reports missing followers or persistence failure without queueing delivery', async () => {
  for (const [handler, payloadHandler, persist, expected] of [
    [null, null, true, 'production_order_notification_recipient_missing'],
    ['follower-1', null, false, 'production_order_notification_not_persisted'],
  ] as const) {
    const { pool, calls } = moldNotificationFixture(handler, payloadHandler, persist)
    const error = await notifyProductionAction(pool, notifyConfig, { orderId: 'order-1', action: 'confirm_mold', actorUnionId: 'sales-1' })
    assert.equal(error?.message, expected)
    assert.equal(calls.some(({ sql }) => sql.includes('INSERT INTO jobs')), false)
  }
})

test('queued legacy mold notices retain saved sales recipients and copy while sent cards are skipped', async (t) => {
  const sent: Array<Record<string, unknown>> = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.pathname.includes('/auth/')) return Response.json({ code: 0, tenant_access_token: 'test-token', expire: 7200 })
    assert.equal(url.pathname, '/open-apis/im/v1/messages')
    sent.push(JSON.parse(String(init?.body)))
    return Response.json({ code: 0, data: { message_id: 'mock-legacy-mold' } })
  })
  let messageId: string | null = null
  let updates = 0
  const oldBody = '供应商合同已下发，本次大货需要确认模具。\n下一步：请使用手机提交模具照片和视频，再确认大货结果。'
  const pool = { query: async (sql: string, params: unknown[] = []) => {
    if (sql.includes('FROM notifications')) return { rows: [{
      notification_type: 'production.procurement_ordered', recipient_union_id: 'legacy-sales',
      title: '大货待提交模具影像', body: oldBody, entity_id: 'order-1', business_id: 'SC202611100001',
      created_at: '2026-11-10T01:00:00Z', action_url: 'https://example.test/production-orders/order-1',
      feishu_message_id: messageId,
    }] }
    assert.match(sql, /UPDATE notifications SET feishu_status = 'sent'/)
    messageId = String(params[1])
    updates += 1
    return { rows: [] }
  } } as never
  const config = loadConfig({ NODE_ENV: 'test', FEISHU_APP_ID: 'test-app', FEISHU_APP_SECRET: 'test-secret', PUBLIC_BASE_URL: 'https://example.test' })
  assert.equal(await sendPendingFeishuTextNotification(pool, config, 'legacy-notice'), 'mock-legacy-mold')
  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.receive_id, 'legacy-sales')
  const card = JSON.parse(String(sent[0]!.content))
  assert.match(JSON.stringify(card), /再确认大货结果/)
  assert.doesNotMatch(JSON.stringify(card), /提交后由业务确认版种/)
  assert.equal(await sendPendingFeishuTextNotification(pool, config, 'legacy-notice'), 'mock-legacy-mold')
  assert.equal(sent.length, 1)
  assert.equal(updates, 1)
})
