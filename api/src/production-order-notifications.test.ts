import assert from 'node:assert/strict'
import test from 'node:test'
import { notifyProductionAction, productionNotifyCopy, productionProcurementNotifyCopy, shouldSendProductionNotification } from './production-order-notifications.js'

test('production notifications cover CAD void sample remake and supplier branches', () => {
  assert.doesNotMatch(productionNotifyCopy('confirm_order')?.body ?? '', /CAD/)
  assert.equal(productionNotifyCopy('submit_cad')?.title, 'CAD 图待确认')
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
    body: '供应商合同已下发，流程进入样品影像提交。\n下一步：请跟进样品生产，产品就绪后使用手机提交照片和视频。',
    roles: ['follower'],
  })
  assert.deepEqual(productionProcurementNotifyCopy('大货'), {
    title: '大货待提交影像',
    body: '供应商合同已下发，流程进入大货影像提交。\n下一步：请跟进大货生产，产品就绪后使用手机提交照片和视频。',
    roles: ['follower'],
  })
  assert.deepEqual(productionProcurementNotifyCopy('大货', true), {
    title: '大货待提交模具影像',
    body: '供应商合同已下发，本次大货需要确认模具。\n下一步：请使用手机提交模具照片和视频，再确认大货结果。',
    roles: ['salesperson'],
  })
  assert.equal(productionProcurementNotifyCopy(null), null)
})

test('follower production actions are distinct from salesperson actions', async () => {
  const { FOLLOWER_PRODUCTION_ACTIONS, SALES_PRODUCTION_ACTIONS } = await import('../../shared/production-order-workflow.js')
  assert.equal(SALES_PRODUCTION_ACTIONS.has('confirm_cad'), true)
  assert.equal(SALES_PRODUCTION_ACTIONS.has('submit_mold_photos'), true)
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
  assert.match(productionNotifyCopy('confirm_order', undefined, undefined, '样品', '待提交CAD')!.body, /上传 CAD/)
  assert.match(productionNotifyCopy('confirm_order', undefined, undefined, '大货', '待确认供应商')!.body, /工费审核路径/)
  assert.doesNotMatch(productionNotifyCopy('submit_sample_photos', undefined, undefined, '大货')!.body, /确认做大货/)
  assert.match(productionNotifyCopy('submit_sample_photos', undefined, undefined, '样品')!.body, /确认做大货/)
  assert.match(productionNotifyCopy('submit_mold_photos', undefined, undefined, '大货')!.body, /模具照片和视频/)
})

test('direct void does not ask a follower to approve an already voided order', () => {
  const direct = productionNotifyCopy('void', undefined, '客户取消', '样品', '已作废')!
  assert.equal(direct.title, '生产单已作废')
  assert.doesNotMatch(direct.body, /等待跟单|请.*确认是否作废/)
  assert.match(direct.body, /工费和合同记录保留/)
})
