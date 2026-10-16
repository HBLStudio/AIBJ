import assert from 'node:assert/strict'
import test from 'node:test'
import {
  INTERRUPTED_OPERATION_ERROR,
  formatOperationDuration,
  inboxAttentionOperations,
  interruptStoredOperation,
  operationRecordHref,
  operationRecordLabel,
  operationStatusDetail,
  operationsFromStorage,
  type Operation,
} from './operationCopy'

const base: Operation = {
  id: 'op-1',
  label: '保存工费',
  recordId: 'rec-labor-1',
  recordTitle: 'GSR1434-18K-5',
  entityPath: 'labor-fee',
  status: 'success',
  progress: 100,
  startedAt: 1_000,
  finishedAt: 32_000,
  stages: [{ id: 'submit', label: '提交请求', status: 'success', startedAt: 1_000, finishedAt: 32_000 }],
  detail: '已完成，业务数据已保存',
}

test('operation cards prefer human titles and hide local uuids', () => {
  assert.equal(operationRecordLabel(base), 'GSR1434-18K-5')
  assert.equal(operationRecordHref(base), '/labor-fee/rec-labor-1')
  assert.equal(operationRecordHref({ recordId: 'rec-contract-1', entityPath: 'supplier-contracts' }), '/supplier-contracts/rec-contract-1')
  assert.equal(formatOperationDuration(1_000, 32_000), '31 秒')
  assert.equal(operationStatusDetail(base), '已完成，业务数据已保存')
  assert.equal(operationRecordLabel({ recordTitle: null, recordId: 'a1973436-4bfe-4868-8243-2c34f8689afe', entityPath: 'quotes' }), '本地记录')
  assert.equal(operationRecordLabel({ recordIds: ['a', 'b'], entityPath: 'quotes' }), '2 条记录')
})

test('restoring stored operations interrupts in-flight work and drops stale rows', () => {
  const now = 1_726_000_000_000
  const running: Operation = {
    ...base,
    id: 'op-running',
    status: 'running',
    progress: 40,
    startedAt: now - 5_000,
    finishedAt: undefined,
    currentStageId: 'submit',
    stages: [{ id: 'submit', label: '提交请求', status: 'running', startedAt: now - 5_000 }],
  }
  const interrupted = interruptStoredOperation(running, now)
  assert.equal(interrupted.status, 'failure')
  assert.equal(interrupted.error, INTERRUPTED_OPERATION_ERROR)
  const stale: Operation = { ...base, id: 'op-old', startedAt: now - 8 * 24 * 60 * 60 * 1000, finishedAt: now - 8 * 24 * 60 * 60 * 1000 }
  const raw = JSON.stringify([running, stale, { not: 'an operation' }])
  const restored = operationsFromStorage(raw, now)
  assert.equal(restored.length, 1)
  assert.equal(restored[0]?.id, 'op-running')
  assert.equal(restored[0]?.status, 'failure')
  assert.equal(operationsFromStorage('not-json').length, 0)
})

test('inbox attention pins running work and recent failures, not successes', () => {
  const now = 1_726_000_000_000
  const running: Operation = { ...base, id: 'op-running', status: 'running', progress: 40, startedAt: now - 2_000, finishedAt: undefined }
  const recentFailure: Operation = { ...base, id: 'op-fail', status: 'failure', startedAt: now - 3_000, finishedAt: now - 1_000, error: '保存失败' }
  const oldFailure: Operation = { ...base, id: 'op-old-fail', status: 'failure', startedAt: now - 2 * 24 * 60 * 60 * 1000, finishedAt: now - 2 * 24 * 60 * 60 * 1000 }
  const success: Operation = { ...base, id: 'op-ok' }
  const attention = inboxAttentionOperations([running, success, recentFailure, oldFailure], now)
  assert.deepEqual(attention.map((item) => item.id), ['op-running', 'op-fail'])
})
