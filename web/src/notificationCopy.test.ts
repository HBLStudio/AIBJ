import assert from 'node:assert/strict'
import test from 'node:test'
import { humanizeNotificationBody, humanizeNotificationTitle, notificationInAppPath, notificationTone, safeNotificationExternalUrl } from './notificationCopy'

test('notification copy humanizes job types and maps in-app paths', () => {
  assert.equal(notificationTone('sync.retrying').label, '重试中')
  assert.equal(humanizeNotificationTitle('自动重试中'), '自动重试中')
  assert.equal(
    humanizeNotificationBody('feishu.quote.sync 执行失败，正在进行第 1/5 次自动重试。原因：external_request_timeout'),
    '报价同步 执行失败，正在进行第 1/5 次自动重试。原因：飞书请求超时',
  )
  assert.equal(notificationInAppPath('/quotes/rec-1'), '/quotes/rec-1')
  assert.equal(notificationInAppPath('/labor-fee/rec-2?tab=1'), '/labor-fee/rec-2?tab=1')
  assert.equal(notificationInAppPath('/supplier-contracts/rec-3'), '/supplier-contracts/rec-3')
  assert.equal(notificationInAppPath('https://aibj.local/quotes/rec-1'), '/quotes/rec-1')
  assert.equal(notificationInAppPath('https://example.com/other'), null)
  assert.equal(notificationInAppPath('javascript:/quotes/rec-1'), null)
  assert.equal(safeNotificationExternalUrl('https://open.feishu.cn/x'), 'https://open.feishu.cn/x')
  assert.equal(safeNotificationExternalUrl('javascript:alert(1)'), null)
  assert.equal(safeNotificationExternalUrl('data:text/html,xss'), null)
  assert.equal(notificationInAppPath('/production-orders?query=SC202611100015&status=all'), '/production-orders?query=SC202611100015&status=all')
  assert.equal(humanizeNotificationBody('CAD已退回。\n下一步：请重画。\n原因：尺寸不对\n第二行0'), 'CAD已退回。\n下一步：请重画。\n原因：尺寸不对\n第二行0')
})
