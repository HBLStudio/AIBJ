import assert from 'node:assert/strict'
import test from 'node:test'
import { EXCHANGE_RATE_CATEGORY, EXCHANGE_RATE_COLUMNS } from '../../shared/exchange-rate-workspace.js'
import { dataWorkspaceNavGroup } from '../../shared/data-workspace-nav-order.js'
import { DATA_WORKSPACE_TABLE_NAMES, referenceIdFieldFor, writesReferenceToFeishu } from '../../shared/reference-config.js'
import { dataWorkspaceCellKind, dataWorkspaceCreateColumns, isCreateReadyToPersist, syncStatusLabel } from './dataWorkspaceRecords.js'

test('exchange rates use the normal local-only workspace table in the Other group', () => {
  assert.ok(DATA_WORKSPACE_TABLE_NAMES.includes(EXCHANGE_RATE_CATEGORY))
  assert.equal(dataWorkspaceNavGroup(EXCHANGE_RATE_CATEGORY), '其他组')
  assert.equal(referenceIdFieldFor(EXCHANGE_RATE_CATEGORY), '月份')
  assert.equal(writesReferenceToFeishu(EXCHANGE_RATE_CATEGORY), false)
  assert.equal(syncStatusLabel({ syncStatus: 'local' }), '已固定')
})

test('month and numeric currencies are creatable but all persisted cells are read-only', () => {
  const columns = [...EXCHANGE_RATE_COLUMNS, '创建人', '创建时间', '重复判断']
  assert.deepEqual(dataWorkspaceCreateColumns(EXCHANGE_RATE_CATEGORY, columns, '月份'), EXCHANGE_RATE_COLUMNS)
  for (const column of columns) assert.equal(dataWorkspaceCellKind(EXCHANGE_RATE_CATEGORY, column, '月份', 'update'), 'readonly')
  assert.equal(dataWorkspaceCellKind(EXCHANGE_RATE_CATEGORY, 'USD汇率', '月份', 'create'), 'number')
  assert.equal(isCreateReadyToPersist(EXCHANGE_RATE_CATEGORY, { 月份: '2026-11' }), false)
  assert.equal(isCreateReadyToPersist(EXCHANGE_RATE_CATEGORY, { USD汇率: '6.6' }), false)
  assert.equal(isCreateReadyToPersist(EXCHANGE_RATE_CATEGORY, { 月份: '2026-11', USD汇率: '6.6' }), true)
})
