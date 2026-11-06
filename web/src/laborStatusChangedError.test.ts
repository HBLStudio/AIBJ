import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from './apiClient'
import { readableApiError } from './errorMessages'

test('labor state conflict tells users to refresh before retrying', () => {
  assert.equal(
    readableApiError(new ApiError('labor_status_changed', 409, 'labor_status_changed', null), '保存失败'),
    '工费状态、归属或关联资料已变化，请刷新后重试。',
  )
})

for (const [code, status, message] of [
  ['labor_batch_request_conflict', 409, '这次修改的操作信息已变化，请核对列表后开始新的修改。'],
  ['labor_batch_request_id_invalid', 400, '批量修改的操作标识无效，请核对列表后开始新的修改。'],
] as const) {
  test(`${code} explains how to recover the batch operation`, () => {
    assert.equal(readableApiError(new ApiError(code, status, code, null), '保存失败'), message)
  })
}
