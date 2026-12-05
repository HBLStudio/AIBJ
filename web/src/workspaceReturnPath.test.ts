import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from './apiClient'
import {
  DETAIL_UNAVAILABLE_MESSAGE,
  isDetailUnavailableError,
  workspaceListReturnPath,
} from './workspaceReturnPath'

test('returns a same-origin path or the workspace fallback', () => {
  assert.equal(workspaceListReturnPath(undefined, '/quotes'), '/quotes')
  assert.equal(workspaceListReturnPath({ returnTo: '/labor-fee?status=报价处理' }, '/labor-fee'), '/labor-fee?status=报价处理')
  assert.equal(workspaceListReturnPath({ returnTo: '//evil.example' }, '/quotes'), '/quotes')
  assert.equal(workspaceListReturnPath({ returnTo: '/\\evil.example' }, '/quotes'), '/quotes')
  assert.equal(workspaceListReturnPath({ returnTo: '/quotes\r\nfoo' }, '/quotes'), '/quotes')
  assert.equal(workspaceListReturnPath({ returnTo: 'https://evil.example/' }, '/supplier-contracts'), '/supplier-contracts')
})

test('treats missing and forbidden details as unavailable', () => {
  assert.equal(isDetailUnavailableError(new ApiError('quote_not_found', 404, 'quote_not_found', 'req-1')), true)
  assert.equal(isDetailUnavailableError(new ApiError('forbidden', 403, 'forbidden', 'req-2')), true)
  assert.equal(isDetailUnavailableError(new ApiError('unavailable', 503, 'database_not_configured', 'req-3')), false)
  assert.equal(isDetailUnavailableError(new Error('network')), false)
  assert.equal(DETAIL_UNAVAILABLE_MESSAGE.includes('已返回列表'), true)
})
