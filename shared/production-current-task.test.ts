import assert from 'node:assert/strict'
import test from 'node:test'
import { productionCurrentTask } from './production-current-task.js'

test('follower on 待提交CAD submits CAD files', () => {
  const task = productionCurrentTask({ status: '待提交CAD', canSales: false, canFollow: true })
  assert.equal(task.primaryAction, 'submit_cad')
  assert.equal(task.primaryLabel, '提交 CAD')
  assert.equal(task.needsFiles, 'cad')
  assert.equal(task.waiting, false)
})

test('follower on 待提交样品图 submits sample media', () => {
  const task = productionCurrentTask({ status: '待提交样品图', canSales: false, canFollow: true })
  assert.equal(task.primaryAction, 'submit_sample_photos')
  assert.equal(task.primaryLabel, '提交样品影像')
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
