import assert from 'node:assert/strict'
import test from 'node:test'
import {
  failedLaborBatchIds,
  formatLaborBatchSummary,
  formatLaborStatusMismatchWarning,
  laborBatchItemLabel,
  laborBatchItemReason,
  removeSuccessfulLaborIds,
  selectedLaborStatusMismatches,
} from './laborBatchResults'

test('迟到的工费结果只移除已勾选的成功项，不清除新选择或恢复已清空的失败项', () => {
  const update = removeSuccessfulLaborIds([{ recordId: 'first', ok: true }, { recordId: 'second', ok: false }])
  assert.deepEqual([...update(new Set(['first', 'second', 'third']))], ['second', 'third'])
  assert.deepEqual([...update(new Set(['third']))], ['third'])
  assert.equal(update(new Set()).size, 0)
})

test('batch failure summary names SKU and readable reason', () => {
  const message = formatLaborBatchSummary('审核通过', [
    { recordId: 'ok-1', ok: true, sku: 'SKU-OK' },
    { recordId: 'bad-1', ok: false, error: 'labor_status_mismatch', sku: 'SKU-APPROVED', laborStatus: '审核通过' },
    { recordId: 'bad-2', ok: false, error: 'labor_action_forbidden', feishuRecordId: 'recv-hidden' },
    { recordId: 'bad-3', ok: false, error: 'labor_boss_already_saved', sku: 'SKU-SAVED' },
  ])
  assert.match(message, /成功 1 条，失败 3 条/)
  assert.match(message, /SKU-APPROVED：当前状态为「审核通过」，不允许执行此操作/)
  assert.match(message, /recv-hidden：当前账号无权执行此工费操作/)
  assert.match(message, /SKU-SAVED：老板已保存过该工费，不能撤回审核/)
})

test('batch item label prefers SKU then Feishu id then record id', () => {
  assert.equal(laborBatchItemLabel({ recordId: 'id-1', sku: 'SKU-1', feishuRecordId: 'recv-1' }), 'SKU-1')
  assert.equal(laborBatchItemLabel({ recordId: 'id-1', sku: '  ', feishuRecordId: 'recv-1' }), 'recv-1')
  assert.equal(laborBatchItemLabel({ recordId: 'id-1', sku: null, feishuRecordId: null }), 'id-1')
})

test('failed ids stay selected and status mismatch uses current status', () => {
  assert.deepEqual(
    failedLaborBatchIds([
      { recordId: 'a', ok: true },
      { recordId: 'b', ok: false, error: 'labor_not_found' },
    ]),
    ['b'],
  )
  assert.equal(
    laborBatchItemReason({ recordId: 'b', ok: false, error: 'labor_status_mismatch', laborStatus: '报价处理' }),
    '当前状态为「报价处理」，不允许执行此操作',
  )
})

test('client warning lists loaded selected rows whose status cannot take the action', () => {
  const mismatches = selectedLaborStatusMismatches(
    [
      { id: 'pending', sku: 'SKU-PENDING', laborStatus: '老板审核' },
      { id: 'approved', sku: 'SKU-APPROVED', laborStatus: '审核通过' },
    ],
    ['pending', 'approved'],
    'approve',
  )
  assert.deepEqual(mismatches.map((item) => item.id), ['approved'])
  assert.match(
    formatLaborStatusMismatchWarning('审核通过', mismatches, 2),
    /SKU-APPROVED（审核通过）/,
  )
  assert.deepEqual(
    selectedLaborStatusMismatches(
      [
        { id: 'pending', sku: 'SKU-PENDING', laborStatus: '老板审核' },
        { id: 'approved', sku: 'SKU-APPROVED', laborStatus: '审核通过' },
      ],
      ['pending', 'approved'],
      'withdraw_approval',
    ).map((item) => item.id),
    ['pending'],
  )
})
