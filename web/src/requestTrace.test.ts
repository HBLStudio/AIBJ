import assert from 'node:assert/strict'
import test from 'node:test'
import { errorRequestId, rememberResponseAttempt, responseRequestId } from './requestTrace'
import { RequestConnectionError, RequestTimeoutError, ResponseBodyTooLargeError } from './apiClient'

test('response errors retain the sent ID when the returned identifiers contain invalid text', () => {
  const sent = '18ce6aad-f969-4e3f-9203-6cbc30e0111f'
  for (const value of ['invalid header', '<script>request</script>', 'x'.repeat(129)]) {
    const response = new Response('{}', { headers: { 'x-request-id': value } })
    rememberResponseAttempt(response, sent)
    assert.equal(responseRequestId(response), sent)
  }
})

test('response payload IDs use the same safety checks and preserve safe historical identifiers', () => {
  const response = new Response('{}', { headers: { 'x-request-id': 'body-limit-1' } })
  for (const value of ['invalid\nrequest', '<script>', 'x'.repeat(129), {}, null]) {
    assert.equal(responseRequestId(response, value), 'body-limit-1')
  }
  assert.equal(responseRequestId(response, 'saved-request-1'), 'saved-request-1')
})

test('operation errors extract IDs from all transport error types and legacy wrapped errors', () => {
  for (const error of [new RequestConnectionError('connection-1'), new RequestTimeoutError('timeout-1'), new ResponseBodyTooLargeError(1024, 'body-limit-1')]) {
    assert.equal(errorRequestId(error), error.requestId)
  }
  assert.equal(errorRequestId(new Error('部分保存失败。 请求 ID：wrapped-request-1')), 'wrapped-request-1')
  assert.equal(errorRequestId(new Error('纯本地校验失败')), null)
  assert.equal(errorRequestId({ requestId: 'invalid\nrequest' }), null)
  assert.equal(errorRequestId({ requestId: '<script>' }), null)
})
