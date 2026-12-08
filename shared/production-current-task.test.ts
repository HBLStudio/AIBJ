import assert from 'node:assert/strict'
import test from 'node:test'
import { productionCurrentTask } from './production-current-task.js'

test('follower on 待提交CAD submits CAD files', () => {
  const task = productionCurrentTask({ status: '待提交CAD', canSales: false, canFollow: true })
  assert.equal(task.primaryAction, 'submit_cad')
  assert.equal(task.primaryLabel, '跟单提交CAD图')
  assert.equal(task.needsFiles, 'cad')
  assert.equal(task.waiting, false)
})

test('sales on 待指派跟单员 assigns the follower', () => {
  const task = productionCurrentTask({ status: '待指派跟单员', canSales: true, canFollow: false })
  assert.equal(task.primaryAction, 'confirm_order')
  assert.equal(task.primaryLabel, '业务指派跟单')
  assert.equal(task.waiting, false)
})

test('follower on 待提交样品图 submits sample media', () => {
  const task = productionCurrentTask({ status: '待提交样品图', canSales: false, canFollow: true })
  assert.equal(task.primaryAction, 'submit_sample_photos')
  assert.equal(task.primaryLabel, '跟单提交产品影像')
  assert.equal(task.needsFiles, 'sample')
})

test('follower on 待提交样品图 without product images acts directly without files', () => {
  const bulk = productionCurrentTask({ status: '待提交样品图', orderType: '大货', needsProductImages: false, canSales: false, canFollow: true })
  assert.equal(bulk.primaryAction, 'submit_sample_photos')
  assert.equal(bulk.primaryLabel, '跟单直接入库')
  assert.equal(bulk.needsFiles, null)
  const sample = productionCurrentTask({ status: '待提交样品图', orderType: '样品', needsProductImages: false, canSales: false, canFollow: true })
  assert.equal(sample.primaryAction, 'submit_sample_photos')
  assert.equal(sample.primaryLabel, '免影像提交确认')
  assert.equal(sample.needsFiles, null)
})

test('bulk follow-up tasks use bulk labels', () => {
  assert.equal(productionCurrentTask({ status: '待寄回样品', orderType: '大货', canSales: false, canFollow: true }).primaryLabel, '跟单提交产品影像')
  assert.equal(productionCurrentTask({ status: '待提交样品图', orderType: '大货', canSales: false, canFollow: true }).primaryLabel, '跟单提交产品影像')
  assert.equal(productionCurrentTask({ status: '待确认样品', orderType: '大货', canSales: true, canFollow: false }).primaryLabel, '业务确认大货')
})

test('follower submits mold media before independent sales mold review', () => {
  const task = productionCurrentTask({ status: '待提交模具影像', orderType: '大货', canSales: false, canFollow: true })
  assert.equal(task.primaryAction, 'submit_mold_photos')
  assert.equal(task.primaryLabel, '跟单提交版种影像')
  assert.equal(task.needsFiles, 'sample')
})

test('sales on 待提交CAD waits for the follower', () => {
  const task = productionCurrentTask({ status: '待提交CAD', canSales: true, canFollow: false })
  assert.equal(task.waiting, true)
  assert.equal(task.primaryAction, null)
})

test('sales on 待确认CAD confirms CAD; follower waits', () => {
  const sales = productionCurrentTask({ status: '待确认CAD', canSales: true, canFollow: false })
  assert.equal(sales.primaryAction, 'confirm_cad')
  const follower = productionCurrentTask({ status: '待确认CAD', canSales: false, canFollow: true })
  assert.equal(follower.waiting, true)
  assert.equal(follower.primaryAction, null)
})

test('completed and labor-in-progress have no production-workspace action', () => {
  assert.equal(productionCurrentTask({ status: '工费确认中', canSales: true, canFollow: true }).primaryAction, null)
  assert.equal(productionCurrentTask({ status: '已完成', canSales: true, canFollow: true }).waiting, true)
})

test('close review and closed orders wait for the review result instead of showing a workflow action', () => {
  const pending = productionCurrentTask({ status: '结单待审核', canSales: true, canFollow: true })
  assert.equal(pending.primaryAction, null)
  assert.equal(pending.waiting, true)
  const closed = productionCurrentTask({ status: '已结单', canSales: true, canFollow: true })
  assert.equal(closed.primaryAction, null)
  assert.equal(closed.waiting, true)
})
