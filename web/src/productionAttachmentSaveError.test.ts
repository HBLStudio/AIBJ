import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError, RequestConnectionError, RequestTimeoutError, ResponseBodyTooLargeError } from './apiClient'
import { productionAttachmentSaveError } from './productionAttachmentSaveError'

test('attachment timeouts distinguish an unknown save outcome and preserve correlation without blaming the network', () => {
  const text = productionAttachmentSaveError(new RequestTimeoutError('attempt-1'))
  assert.match(text, /结果尚未确认.*草稿已保留.*请求 ID：attempt-1/)
  assert.doesNotMatch(text, /检查网络/)
  assert.match(productionAttachmentSaveError(new RequestConnectionError('attempt-2')), /草稿已保留.*请求 ID：attempt-2/)
  assert.match(productionAttachmentSaveError(new ApiError('conflict', 409, 'production_order_attachment_conflict', 'attempt-3')), /修改.*请求 ID：attempt-3/)
  assert.match(productionAttachmentSaveError(new ResponseBodyTooLargeError(1024, 'attempt-4')), /请求 ID：attempt-4/)
})
