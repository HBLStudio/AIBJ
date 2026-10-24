import assert from 'node:assert/strict'
import test from 'node:test'
import { productionNotifyCopy, productionProcurementNotifyCopy, shouldSendProductionNotification } from './production-order-notifications.js'

test('production notifications cover CAD void sample remake and supplier branches', () => {
  assert.doesNotMatch(productionNotifyCopy('confirm_order')?.body ?? '', /CAD/)
  assert.equal(productionNotifyCopy('submit_cad')?.title, 'CAD 图待确认')
  assert.equal(productionNotifyCopy('confirm_cad', '重画', '尺寸不对')?.recipient, 'follower')
  assert.match(productionNotifyCopy('confirm_cad', '重画', '尺寸不对')?.body ?? '', /尺寸不对/)
  assert.equal(productionNotifyCopy('confirm_cad', '可生产')?.title, '待确认供应商')
  assert.equal(productionNotifyCopy('confirm_cad', '作废')?.title, '请确认作废')
  assert.equal(productionNotifyCopy('void', undefined, '停单')?.recipient, 'follower')
  assert.equal(productionNotifyCopy('confirm_void')?.recipient, 'salesperson')
  assert.equal(productionNotifyCopy('confirm_sample', '入库发货')?.title, '请处理发货')
  assert.equal(productionNotifyCopy('confirm_sample', '入库发货', undefined, '大货')?.title, '大货流程已完成')
  assert.equal(productionNotifyCopy('confirm_sample', '确认做大货')?.title, '请下大货')
  assert.equal(productionNotifyCopy('confirm_sample', '重新做')?.title, '确认能否重新提供样品')
  assert.equal(productionNotifyCopy('confirm_remake', '可以重新提供样品')?.recipient, 'salesperson')
  assert.equal(productionNotifyCopy('confirm_remake', '确认退货')?.title, '该单已退货')
  assert.equal(productionNotifyCopy('confirm_supplier')?.recipient, 'quoter')
  assert.equal(productionNotifyCopy('confirm_supplier', 'skip_labor')?.recipient, 'purchaser')
  assert.equal(productionNotifyCopy('confirm_supplier', 'skip_labor')?.title, '待合同下单')
  assert.equal(productionNotifyCopy('submit_sample_photos')?.recipient, 'salesperson')
  assert.equal(productionNotifyCopy('mark_shipped'), null)
})

test('assigning yourself as follower still sends the production assignment notice', () => {
  assert.equal(shouldSendProductionNotification('on_me', 'on_me'), false)
  assert.equal(shouldSendProductionNotification('on_me', 'on_me', true), true)
  assert.equal(shouldSendProductionNotification('on_follower', 'on_sales'), true)
  assert.equal(shouldSendProductionNotification('', 'on_sales', true), false)
})

test('procurement ordered notifications split sample and bulk recipients', () => {
  assert.deepEqual(productionProcurementNotifyCopy('样品'), {
    title: '样品待提交影像',
    body: '采购已下单，请跟进样品生产，并使用手机提交照片和视频。',
    roles: ['follower'],
  })
  assert.deepEqual(productionProcurementNotifyCopy('大货'), {
    title: '大货待提交影像',
    body: '采购已下单，请跟进大货生产，并使用手机提交照片和视频。',
    roles: ['follower'],
  })
  assert.deepEqual(productionProcurementNotifyCopy('大货', true), {
    title: '大货待提交模具影像',
    body: '采购已下单，请使用手机提交模具照片和视频。',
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
