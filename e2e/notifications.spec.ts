import { expect, test } from '@playwright/test'
import { openHeaderInbox } from './headerInbox'

test('shows a retryable error when marking a notification read fails', async ({ page }) => {
  let markReadAttempts = 0
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname === '/api/auth/me') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: {
        unionId: 'e2e-notification-user', name: '通知测试用户', enName: null, email: 'notification@example.com', avatarUrl: null,
        roles: [{ code: 'sales', name: '业务员' }],
      } }) })
      return
    }
    if (url.pathname === '/api/notifications' && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        notifications: [{ id: 'notification-001', type: 'quote', title: '报价需要确认', body: '请检查最新报价', actionUrl: null, readAt: null, createdAt: '2026-09-02T08:00:00.000Z' }],
        unreadCount: 1,
      }) })
      return
    }
    if (url.pathname === '/api/notifications/notification-001/read' && request.method() === 'POST') {
      markReadAttempts += 1
      if (markReadAttempts === 1) {
        await new Promise((resolve) => setTimeout(resolve, 500))
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'notification_not_found', requestId: 'e2e-notification-read-1' }) })
      } else {
        await route.fulfill({ status: 204, body: '' })
      }
      return
    }
    if (url.pathname === '/api/quotes/events') {
      await route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })

  await page.goto('/')
  const dialog = await openHeaderInbox(page)
  const notification = dialog.getByRole('button', { name: /报价需要确认/ })
  await expect(notification).toBeVisible()
  await notification.click()
  await expect(notification).toBeDisabled()
  await expect(dialog.getByRole('alert')).toContainText('通知不存在或已处理。')
  await notification.click()
  await expect(dialog.getByText('1 条未读')).toHaveCount(0)
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  expect(markReadAttempts).toBe(2)
})

test('humanizes sync job types and hides local uuids in the notification drawer', async ({ page }) => {
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/auth/me') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: {
        unionId: 'e2e-notification-user', name: '通知测试用户', enName: null, email: 'notification@example.com', avatarUrl: null,
        roles: [{ code: 'sales', name: '业务员' }],
      } }) })
      return
    }
    if (url.pathname === '/api/notifications' && route.request().method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        notifications: [
          { id: 'notification-sync', type: 'sync.retrying', title: '自动重试中', body: 'feishu.quote.sync 执行失败，正在进行第 1/5 次自动重试。原因：external_request_timeout', actionUrl: '/quotes/rec-public', readAt: null, createdAt: '2026-09-10T09:01:00.000Z' },
          { id: 'notification-card', type: 'sync.retrying', title: '自动重试中', body: '提交审核通知未完成，正在进行第 2/5 次自动重试。原因：Failed to create card content, ext=ErrCode: 100290; ErrMsg: there is an invalid user resource (at/person) in your card; ErrorValue: on_example;', actionUrl: '/quotes/rec-public', readAt: null, createdAt: '2026-09-11T02:59:00.000Z' },
          { id: 'notification-comment', type: 'quote.comment', title: '有人评论了报价', body: '报价 a1973436-4bfe-4868-8243-2c34f8689afe 有新评论。', actionUrl: '/quotes/rec-public', readAt: null, createdAt: '2026-09-10T08:57:00.000Z' },
        ],
        unreadCount: 3,
      }) })
      return
    }
    if (url.pathname === '/api/quotes/events') {
      await route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })

  await page.goto('/')
  const dialog = await openHeaderInbox(page)
  await expect(dialog.getByRole('heading', { name: '3 条未读' })).toBeVisible()
  await expect(dialog.getByText('报价同步')).toBeVisible()
  await expect(dialog.getByText('飞书请求超时')).toBeVisible()
  await expect(dialog.getByText('飞书卡片无法识别人员')).toBeVisible()
  await expect(dialog.getByText('有人评论了报价')).toBeVisible()
  await expect(dialog.getByText('feishu.quote.sync')).toHaveCount(0)
  await expect(dialog.getByText('100290')).toHaveCount(0)
  await expect(dialog.getByText(/on_example/)).toHaveCount(0)
  await expect(dialog.getByText(/a1973436-4bfe-4868-8243-2c34f8689afe/)).toHaveCount(0)
  await expect(dialog.getByRole('tab', { name: '全部' })).toBeVisible()
  await expect(dialog.getByRole('tab', { name: '未读' })).toBeVisible()
})

