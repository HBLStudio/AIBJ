import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError, RequestConnectionError, RequestTimeoutError } from './apiClient'
import { productionPersonalViewErrorText } from './productionPersonalViewErrors'

test('personal view validation rejection is identified as invalid settings, not a network outage', () => {
  const message = productionPersonalViewErrorText(new ApiError('production_personal_view_invalid', 400, 'production_personal_view_invalid', 'view-400'))
  assert.match(message, /视图.*校验/)
  assert.doesNotMatch(message, /网络|连接中断/)
  assert.match(message, /请求 ID：view-400$/)
})

test('personal view permission and server errors are distinct from validation and transport failures', () => {
  assert.match(productionPersonalViewErrorText(new ApiError('production_workspace_forbidden', 403, 'production_workspace_forbidden', 'view-403')), /权限/)
  assert.match(productionPersonalViewErrorText(new ApiError('production_personal_views_unavailable', 500, 'production_personal_views_unavailable', 'view-500')), /服务端/)
  assert.doesNotMatch(productionPersonalViewErrorText(new ApiError('production_personal_views_unavailable', 500, 'production_personal_views_unavailable', 'view-500')), /网络|连接中断/)
})

test('personal view timeouts disclose that writes are unconfirmed while real connection failures name the network', () => {
  const timeout = productionPersonalViewErrorText(new RequestTimeoutError('view-timeout'), 'write')
  assert.match(timeout, /结果尚未确认/)
  assert.doesNotMatch(timeout, /同步失败|保存失败|保存成功/)
  assert.match(timeout, /请求 ID：view-timeout$/)
  assert.match(productionPersonalViewErrorText(new RequestTimeoutError('read-timeout'), 'read'), /读取.*超时/)
  assert.match(productionPersonalViewErrorText(new RequestConnectionError('view-network')), /网络连接中断/)
})

test('personal view login, duplicate, and limit messages stay specific', () => {
  assert.match(productionPersonalViewErrorText(new ApiError('unauthenticated', 401, 'unauthenticated', null)), /登录状态已失效/)
  assert.match(productionPersonalViewErrorText(new ApiError('production_personal_view_duplicate_name', 409, 'production_personal_view_duplicate_name', null)), /名称已存在/)
  assert.match(productionPersonalViewErrorText(new ApiError('production_personal_view_limit', 409, 'production_personal_view_limit', null)), /最多 20 个/)
})
