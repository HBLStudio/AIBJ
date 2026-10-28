import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from './apiClient'
import { readableApiErrorAsync } from './readableApiErrorAsync'

test('deferred error messages preserve mapped errors and their request IDs', async () => {
  const reason = new ApiError('production_order_handler_required', 400, 'production_order_handler_required', 'request-123')
  assert.equal(await readableApiErrorAsync(reason, '操作失败'), '请选择跟单员。 请求 ID：request-123')
})

test('deferred error messages preserve readable network and ordinary errors', async () => {
  assert.equal(await readableApiErrorAsync(new TypeError('Failed to fetch'), '操作失败'), '网络连接中断，请检查网络后重试。')
  assert.equal(await readableApiErrorAsync(new Error('可重试的错误'), '操作失败'), '可重试的错误')
  assert.equal(await readableApiErrorAsync(null, '操作失败'), '操作失败')
})
