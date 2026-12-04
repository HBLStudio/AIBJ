import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError, RequestConnectionError, RequestTimeoutError, ResponseBodyTimeoutError } from './apiClient'
import { productionColumnsErrorText } from './productionPublicColumnsFeedback'

test('column read timeout copy names the layout read and preserves the request number', () => {
  for (const error of [new RequestTimeoutError('read-1'), new ResponseBodyTimeoutError('read-1')]) {
    const text = productionColumnsErrorText(error, 'load')
    assert.match(text, /读取字段配置超时/)
    assert.match(text, /暂时沿用当前布局/)
    assert.match(text, /请求 ID：read-1$/)
    assert.doesNotMatch(text, /未保存内容|保存失败/)
  }
})

test('column read connection failure keeps the layout and points to reload', () => {
  const text = productionColumnsErrorText(new RequestConnectionError('read-network'), 'load')
  assert.match(text, /连接中断，暂时沿用当前布局。请点击「重新加载」/)
  assert.match(text, /请求 ID：read-network$/)
  assert.doesNotMatch(text, /未保存内容|重试保存/)
})

test('column save transport failure copy does not claim the write failed or succeeded', () => {
  for (const error of [new RequestTimeoutError('save-1'), new RequestConnectionError('save-1')]) {
    const text = productionColumnsErrorText(error, 'save')
    assert.match(text, /未收到保存结果/)
    assert.match(text, /当前布局仍保留在此页面/)
    assert.match(text, /请求 ID：save-1$/)
    assert.doesNotMatch(text, /业务数据|保存成功|保存失败/)
  }
})

test('column failures retain login guidance and backend request numbers without duplication', () => {
  assert.equal(productionColumnsErrorText(new ApiError('unauthenticated', 401, 'unauthenticated', 'login-1'), 'load'), '登录已失效，请重新登录后重试。 请求 ID：login-1')
  assert.equal(productionColumnsErrorText(new ApiError('unavailable', 500, 'production_public_columns_unavailable', 'failure-1'), 'save'), '字段配置未能保存，请稍后重试。 请求 ID：failure-1')
})
