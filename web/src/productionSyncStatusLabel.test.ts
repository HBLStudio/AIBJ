import assert from 'node:assert/strict'
import test from 'node:test'
import { productionSyncStatusLabel } from './productionSyncStatusLabel.js'

test('production sync label separates local persistence from Feishu delivery', () => {
  assert.equal(productionSyncStatusLabel('synced'), '飞书已同步')
  assert.equal(productionSyncStatusLabel('pending'), '本地已保存，待飞书同步')
  assert.equal(productionSyncStatusLabel('failed'), '本地已保存，飞书同步失败')
  assert.equal(productionSyncStatusLabel('local_only'), '仅本地流程')
})
