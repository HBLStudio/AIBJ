import assert from 'node:assert/strict'
import test from 'node:test'
import { notificationImageExtra } from './notification-image-context.js'
import { loadLaborReviewImage } from './labor-review-image.js'

test('preserves explicit context then saved Feishu temporary/download context without fetching source URLs', () => {
  assert.equal(notificationImageExtra({ extra: ' explicit ', tmp_url: 'https://open.feishu.cn/download?extra=other' }), 'explicit')
  assert.equal(notificationImageExtra({ tmp_url: 'https://open.feishu.cn/open-apis/drive/v1/medias/batch_get_tmp_download_url?extra=read%2Bcontext' }), 'read+context')
  assert.equal(notificationImageExtra({ tmp_url: 'broken', url: 'https://open.feishu.cn/download?extra=valid' }), 'valid')
  for (const url of ['https://evil.invalid/?extra=secret', 'http://open.feishu.cn/?extra=x', 'https://user:pass@open.feishu.cn/?extra=x', 'not-url']) assert.equal(notificationImageExtra({ tmp_url: url }), undefined)
})
test('review preview failure degrades explicitly while business/configuration failures remain retryable', async () => {
  assert.deepEqual(await loadLaborReviewImage(async () => 'image', 'test'), { image: 'image', unavailable: false })
  assert.deepEqual(await loadLaborReviewImage(async () => null, 'test'), { image: null, unavailable: false })
  for (const code of ['feishu_attachment_download_failed', 'external_request_timeout', 'response_body_too_large:100']) {
    assert.deepEqual(await loadLaborReviewImage(async () => { throw new Error(code) }, 'test'), { image: null, unavailable: true })
  }
  for (const code of ['database_unavailable', 'feishu_app_not_configured', 'feishu_message_send_failed_403']) {
    await assert.rejects(loadLaborReviewImage(async () => { throw new Error(code) }, 'test'), new RegExp(code))
  }
})
